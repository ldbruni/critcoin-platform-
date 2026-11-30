// Move investments to a different project.
//
// An investment (`project_tip`) is credited to the recipient's submission via
// `relatedId`. When the "Active critique" setting is stale, the sync and
// recategorize credit the wrong project. This re-points `relatedId` at the
// recipient's submission for the right project and moves the amount between the
// two `Project.totalReceived` counters. Balances never change: from, to, amount
// and timestamp are untouched.
//
// Each moved row keeps an audit trail in `projectMoves` (old project, new
// project, when, by whom). Used by the one-off
// migrations/move-investments-to-critique-project.js and by the Explorer's
// admin "Change project" control.
//
// planMove is read-only and returns the preview; commitMove writes exactly
// that, all-or-nothing, in one MongoDB transaction.

const mongoose = require("mongoose");
const Transaction = require("../models/Transaction");
const Project = require("../models/Project");
const Profile = require("../models/Profiles");

class MoveError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const fail = (message, status) => { throw new MoveError(message, status); };

const TIP_PREFIX = "Tip for project: ";

// "Tip for project: Old (recorded by admin)" -> "Tip for project: New (recorded by admin)".
// Any other description is left as it was.
function retitle(description, oldTitle, newTitle) {
  const d = description || "";
  return d.startsWith(TIP_PREFIX + oldTitle) ? TIP_PREFIX + newTitle + d.slice((TIP_PREFIX + oldTitle).length) : d;
}

// moves: [{ transactionId, projectNumber }]
async function planMove({ moves }) {
  if (!Array.isArray(moves) || moves.length === 0) fail("Nothing to move");
  for (const m of moves) {
    if (!mongoose.isValidObjectId(m.transactionId)) fail("Invalid transaction id");
    const n = Number(m.projectNumber);
    if (!(Number.isInteger(n) && n >= 1 && n <= 5)) fail("Project must be 1 to 5");
  }
  if (new Set(moves.map((m) => String(m.transactionId))).size !== moves.length) fail("A transaction is listed twice");

  const txs = await Transaction.find({ _id: { $in: moves.map((m) => m.transactionId) } }).lean();
  const txById = new Map(txs.map((t) => [String(t._id), t]));

  const projectIds = txs.map((t) => t.relatedId).filter((id) => mongoose.isValidObjectId(id));
  const wallets = [...new Set(txs.flatMap((t) => [t.fromWallet, t.toWallet]))];
  const [current, candidates, profiles] = await Promise.all([
    Project.find({ _id: { $in: projectIds } }).lean(),
    Project.find({ archived: { $ne: true } }).lean(),
    Profile.find({ wallet: { $in: wallets } }).select("wallet name").lean()
  ]);
  const projectById = new Map([...current, ...candidates].map((p) => [String(p._id), p]));
  const names = new Map(profiles.map((p) => [p.wallet.toLowerCase(), p.name]));
  const name = (w) => names.get(w) || `${w.slice(0, 6)}...${w.slice(-4)}`;
  const submissionOf = (wallet, n) =>
    candidates.find((p) => p.projectNumber === n && p.authorWallet.toLowerCase() === wallet.toLowerCase());

  const planned = [];
  const skipped = [];
  const totals = new Map(); // projectId -> { project, change }
  const bump = (project, change) => {
    const key = String(project._id);
    if (!totals.has(key)) totals.set(key, { project, change: 0 });
    totals.get(key).change += change;
  };

  for (const m of moves) {
    const n = Number(m.projectNumber);
    const tx = txById.get(String(m.transactionId));
    if (!tx) fail("Transaction not found", 404);
    if (tx.type !== "project_tip") fail("Only investments can change project");
    if (tx.duplicate) fail("This investment is marked as a duplicate. Undo that first.");

    const from = projectById.get(String(tx.relatedId));
    if (!from) fail(`Investment ${tx._id} is not credited to a known project`);
    const row = {
      transactionId: String(tx._id),
      timestamp: tx.timestamp,
      fromWallet: tx.fromWallet, fromName: name(tx.fromWallet),
      toWallet: tx.toWallet, toName: name(tx.toWallet),
      amount: tx.amount,
      offChain: Boolean(tx.offChain),
      from: { _id: String(from._id), projectNumber: from.projectNumber, title: from.title }
    };

    if (from.projectNumber === n) {
      skipped.push({ ...row, reason: `already on Project ${n}` });
      continue;
    }
    const to = submissionOf(tx.toWallet, n);
    if (!to) {
      skipped.push({ ...row, reason: `${row.toName} has no Project ${n} submission` });
      continue;
    }

    planned.push({ ...row, to: { _id: String(to._id), projectNumber: to.projectNumber, title: to.title } });
    bump(from, -tx.amount);
    bump(to, tx.amount);
  }

  const projects = [...totals.values()]
    .map(({ project, change }) => ({
      _id: String(project._id),
      projectNumber: project.projectNumber,
      title: project.title,
      author: name(project.authorWallet.toLowerCase()),
      before: project.totalReceived || 0,
      change,
      after: (project.totalReceived || 0) + change
    }))
    .sort((a, b) => a.projectNumber - b.projectNumber || a.author.localeCompare(b.author));

  // Per project number (1-5), summed over the submissions touched.
  const byNumber = {};
  for (const p of projects) {
    byNumber[p.projectNumber] = byNumber[p.projectNumber] || { change: 0 };
    byNumber[p.projectNumber].change += p.change;
  }

  return {
    moves: planned,
    skipped,
    projects,
    byNumber,
    _write: { txById, projectById }
  };
}

async function commitMove(input, adminWallet) {
  const plan = await planMove(input);
  const { txById, projectById } = plan._write;
  if (plan.moves.length === 0) fail("Nothing to move");
  const at = new Date();

  await mongoose.connection.transaction(async (session) => {
    for (const m of plan.moves) {
      const tx = txById.get(m.transactionId);
      const from = projectById.get(m.from._id);
      const to = projectById.get(m.to._id);
      const res = await Transaction.updateOne(
        // Guard: still credited where the preview saw it.
        { _id: tx._id, type: "project_tip", relatedId: tx.relatedId },
        {
          $set: { relatedId: m.to._id, description: retitle(tx.description, from.title, to.title) },
          $push: {
            projectMoves: {
              fromProjectId: from._id, fromProjectNumber: from.projectNumber, fromTitle: from.title,
              toProjectId: to._id, toProjectNumber: to.projectNumber, toTitle: to.title,
              fromDescription: tx.description || "",
              at,
              by: adminWallet ? String(adminWallet).toLowerCase() : undefined
            }
          }
        },
        { session }
      );
      if (res.modifiedCount !== 1) {
        fail("An investment changed while you were confirming. Reload and try again.", 409);
      }
    }
    for (const p of plan.projects) {
      if (p.change) await Project.updateOne({ _id: p._id }, { $inc: { totalReceived: p.change } }, { session });
    }
  });

  return { ...strip(plan), movedAt: at };
}

function strip(plan) {
  const { _write, ...rest } = plan;
  return rest;
}

module.exports = {
  MoveError,
  planMove: async (input) => strip(await planMove(input)),
  commitMove
};
