// Mark an imported investment as an accidental double send, and undo it.
//
// A student sometimes sends the same investment twice on-chain. The sync
// imports both copies as `project_tip`, and the admin may already have
// corrected balances with manual adjustments: -X from the recipient (clawback)
// and/or +X to the sender (refund).
//
// Marking sets `duplicate: true`. The row stays - the transfer really happened,
// and its txHash keeps the sync from importing it again - but every sum skips
// it (Transaction.NOT_DUPLICATE): balances, the project total, the leaderboard,
// Explorer stats and 24-hour stats. Matching correction adjustments are removed
// in the same step so balances aren't corrected twice. With a full pair the net
// balance change is zero.
//
// The removed adjustments are kept whole in `duplicateAudit`, so Undo restores
// them exactly. Every write runs in one MongoDB transaction. Plan functions are
// read-only and return the preview the admin confirms.

const mongoose = require("mongoose");
const Transaction = require("../models/Transaction");
const Project = require("../models/Project");
const Profile = require("../models/Profiles");
const { getBalances } = require("./balances");
const { REAL_TX_HASH } = Transaction;

class DuplicateError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const fail = (message, status) => { throw new DuplicateError(message, status); };

// Two identical sends this close together are suspected duplicates.
const PAIR_WINDOW_MS = 10 * 60 * 1000;
// A correction adjustment is looked for from shortly before the send to this long after.
const CORRECTION_BEFORE_MS = 10 * 60 * 1000;
const CORRECTION_AFTER_MS = 3 * 60 * 60 * 1000;

const isImported = (tx) =>
  tx.type === "project_tip" && !tx.offChain && REAL_TX_HASH.test(tx.txHash || "");

async function namesFor(wallets) {
  const profiles = await Profile.find({ wallet: { $in: wallets } }).select("wallet name").lean();
  const names = new Map(profiles.map((p) => [p.wallet.toLowerCase(), p.name]));
  return (w) => (w === "system" ? "System" : names.get(w) || `${w.slice(0, 6)}...${w.slice(-4)}`);
}

// The correction adjustments that could belong to this duplicate, nearest in
// time first. `kind` is "refund" (+X to the sender) or "clawback" (-X from the
// recipient). `suggested` picks the nearest of each kind.
async function correctionsFor(tx) {
  const t = new Date(tx.timestamp).getTime();
  const rows = await Transaction.find({
    type: "manualAdjustment",
    amount: tx.amount,
    timestamp: { $gte: new Date(t - CORRECTION_BEFORE_MS), $lte: new Date(t + CORRECTION_AFTER_MS) },
    $or: [
      { fromWallet: "system", toWallet: tx.fromWallet },
      { fromWallet: tx.toWallet, toWallet: "system" }
    ]
  }).lean();
  const candidates = rows
    .map((r) => ({ row: r, kind: r.fromWallet === "system" ? "refund" : "clawback", gap: Math.abs(new Date(r.timestamp) - t) }))
    .sort((a, b) => a.gap - b.gap);
  const suggested = new Set();
  for (const kind of ["refund", "clawback"]) {
    const first = candidates.find((c) => c.kind === kind);
    if (first) suggested.add(String(first.row._id));
  }
  return { candidates, suggested };
}

const adjustmentView = (r, name) => ({
  _id: String(r._id),
  kind: r.fromWallet === "system" ? "refund" : "clawback",
  wallet: r.fromWallet === "system" ? r.toWallet : r.fromWallet,
  name: name(r.fromWallet === "system" ? r.toWallet : r.fromWallet),
  amount: r.fromWallet === "system" ? r.amount : -r.amount,
  note: (r.description || "").replace(/^Manual adjustment:\s*/, ""),
  timestamp: r.timestamp
});

// Balance before/change/after for every wallet touched. `removed` rows stop
// counting; `added` rows start counting.
async function balanceChanges(removed, added, name) {
  const net = new Map();
  const add = (w, v) => { if (w !== "system") net.set(w, (net.get(w) || 0) + v); };
  for (const r of removed) { add(r.toWallet, -r.amount); add(r.fromWallet, r.amount); }
  for (const r of added) { add(r.toWallet, r.amount); add(r.fromWallet, -r.amount); }
  const wallets = [...net.keys()];
  const current = await getBalances(wallets);
  return wallets.map((w) => {
    const before = current.get(w).balance;
    const change = net.get(w);
    return { wallet: w, name: name(w), before, change, after: before + change };
  });
}

const projectOf = async (tx) =>
  mongoose.isValidObjectId(tx.relatedId)
    ? Project.findById(tx.relatedId).select("projectNumber title totalReceived").lean()
    : null;

const txView = (tx, name, project) => ({
  _id: String(tx._id),
  txHash: tx.txHash,
  fromWallet: tx.fromWallet, fromName: name(tx.fromWallet),
  toWallet: tx.toWallet, toName: name(tx.toWallet),
  amount: tx.amount,
  timestamp: tx.timestamp,
  projectNumber: project?.projectNumber,
  projectTitle: project?.title
});

// Read-only. `adjustmentIds` omitted -> the suggested corrections.
async function planMark({ transactionId, adjustmentIds }) {
  if (!mongoose.isValidObjectId(transactionId)) fail("Invalid transaction id");
  const tx = await Transaction.findById(transactionId).lean();
  if (!tx) fail("Transaction not found", 404);
  if (tx.duplicate) fail("Already marked as a duplicate");
  if (!isImported(tx)) fail("Only an investment with an on-chain transaction can be marked as a duplicate");

  const { candidates, suggested } = await correctionsFor(tx);
  let chosenIds;
  if (adjustmentIds === undefined || adjustmentIds === null) {
    chosenIds = suggested;
  } else {
    if (!Array.isArray(adjustmentIds)) fail("adjustmentIds must be a list");
    chosenIds = new Set(adjustmentIds.map(String));
    if (chosenIds.size !== adjustmentIds.length) fail("An adjustment is listed twice");
  }
  const byId = new Map(candidates.map((c) => [String(c.row._id), c]));
  for (const id of chosenIds) if (!byId.has(id)) fail("That adjustment doesn't match this duplicate");
  const chosen = [...chosenIds].map((id) => byId.get(id));
  for (const kind of ["refund", "clawback"]) {
    if (chosen.filter((c) => c.kind === kind).length > 1) fail(`Choose at most one ${kind}`);
  }
  const removedAdjustments = chosen.map((c) => c.row);

  const name = await namesFor([tx.fromWallet, tx.toWallet]);
  const project = await projectOf(tx);
  const changes = await balanceChanges([tx, ...removedAdjustments], [], name);

  return {
    duplicate: txView(tx, name, project),
    candidates: candidates.map((c) => ({ ...adjustmentView(c.row, name), selected: chosenIds.has(String(c.row._id)), suggested: suggested.has(String(c.row._id)) })),
    removedAdjustments: removedAdjustments.map((r) => adjustmentView(r, name)),
    balanceChanges: changes,
    project: project && {
      _id: String(project._id), projectNumber: project.projectNumber, title: project.title,
      before: project.totalReceived || 0, after: (project.totalReceived || 0) - tx.amount
    },
    warnings: changes.filter((c) => c.after < 0).map((c) => `${c.name}'s balance would go negative (${c.after.toLocaleString()} CritCoin)`),
    _write: { tx, removedAdjustments, projectId: project?._id }
  };
}

async function commitMark(input, adminWallet) {
  const plan = await planMark(input);
  const { tx, removedAdjustments, projectId } = plan._write;

  await mongoose.connection.transaction(async (session) => {
    const res = await Transaction.updateOne(
      { _id: tx._id, type: "project_tip", relatedId: tx.relatedId, duplicate: { $ne: true } },
      {
        $set: {
          duplicate: true,
          duplicateAudit: {
            at: new Date(),
            by: adminWallet ? String(adminWallet).toLowerCase() : undefined,
            projectId: projectId ? String(projectId) : undefined,
            removedAdjustments
          }
        }
      },
      { session }
    );
    if (res.modifiedCount !== 1) fail("The investment changed while you were confirming. Reload and try again.", 409);
    if (removedAdjustments.length) {
      const removed = await Transaction.deleteMany(
        { _id: { $in: removedAdjustments.map((r) => r._id) }, type: "manualAdjustment" },
        { session }
      );
      if (removed.deletedCount !== removedAdjustments.length) {
        fail("An adjustment changed while you were confirming. Reload and try again.", 409);
      }
    }
    if (projectId) await Project.updateOne({ _id: projectId }, { $inc: { totalReceived: -tx.amount } }, { session });
  });

  return strip(plan);
}

// Read-only. What unmarking would restore.
async function planUnmark({ transactionId }) {
  if (!mongoose.isValidObjectId(transactionId)) fail("Invalid transaction id");
  const tx = await Transaction.findOne({ _id: transactionId, duplicate: true }).lean();
  if (!tx) fail("Not marked as a duplicate. It may already have been undone.", 404);

  const restored = tx.duplicateAudit?.removedAdjustments || [];
  const name = await namesFor([tx.fromWallet, tx.toWallet]);
  const project = await projectOf(tx);
  return {
    duplicate: txView(tx, name, project),
    restoredAdjustments: restored.map((r) => adjustmentView(r, name)),
    balanceChanges: await balanceChanges([], [tx, ...restored], name),
    project: project && {
      _id: String(project._id), projectNumber: project.projectNumber, title: project.title,
      before: project.totalReceived || 0, after: (project.totalReceived || 0) + tx.amount
    },
    warnings: [],
    _write: { tx, restored, projectId: project?._id }
  };
}

async function commitUnmark(input) {
  const plan = await planUnmark(input);
  const { tx, restored, projectId } = plan._write;

  await mongoose.connection.transaction(async (session) => {
    const res = await Transaction.updateOne(
      { _id: tx._id, duplicate: true },
      { $unset: { duplicate: "", duplicateAudit: "" } },
      { session }
    );
    if (res.modifiedCount !== 1) fail("The investment changed while you were confirming. Reload and try again.", 409);
    // Same _ids, notes and timestamps as before.
    if (restored.length) await Transaction.insertMany(restored, { session });
    if (projectId) await Project.updateOne({ _id: projectId }, { $inc: { totalReceived: tx.amount } }, { session });
  });

  return strip(plan);
}

// Read-only. Suspected duplicates: identical imported sends (same sender,
// recipient, amount) within PAIR_WINDOW_MS - the later copy is suggested - plus
// any imported investment with a full correction pair (refund + clawback), which
// catches a double send of different amounts that the admin already corrected.
// Also lists what is already marked, for Undo.
async function listSuspected() {
  const tips = await Transaction.find({ type: "project_tip" }).sort({ timestamp: 1 }).lean();
  const imported = tips.filter((t) => isImported(t) && !t.duplicate);

  const found = new Map(); // txId -> { tx, twin, reasons }
  const flag = (tx, twin, reason) => {
    const key = String(tx._id);
    if (!found.has(key)) found.set(key, { tx, twin, reasons: [] });
    found.get(key).reasons.push(reason);
  };

  for (let i = 0; i < imported.length; i++) {
    for (let j = i + 1; j < imported.length; j++) {
      const a = imported[i], b = imported[j];
      if (b.timestamp - a.timestamp > PAIR_WINDOW_MS) break;
      if (a.fromWallet === b.fromWallet && a.toWallet === b.toWallet && a.amount === b.amount) {
        flag(b, a, "identical send minutes apart");
      }
    }
  }

  // A full correction pair (refund to this sender AND clawback from this
  // recipient, same amount) names the send even when the two copies differed in
  // amount. A one-sided match is too common to mean anything. Both copies of an
  // identical pair are already covered above.
  const inPair = new Set([...found.values()].flatMap(({ tx, twin }) => [String(tx._id), String(twin._id)]));
  const adjustments = await Transaction.find({ type: "manualAdjustment" }).lean();
  const near = (a, ts) => new Date(a.timestamp) - ts >= -CORRECTION_BEFORE_MS && new Date(a.timestamp) - ts <= CORRECTION_AFTER_MS;
  for (const t of imported) {
    if (inPair.has(String(t._id))) continue;
    const ts = new Date(t.timestamp).getTime();
    const refund = adjustments.some((a) => a.fromWallet === "system" && a.toWallet === t.fromWallet && a.amount === t.amount && near(a, ts));
    const clawback = adjustments.some((a) => a.toWallet === "system" && a.fromWallet === t.toWallet && a.amount === t.amount && near(a, ts));
    if (refund && clawback) flag(t, null, "matching correction pair");
  }

  const marked = tips.filter((t) => t.duplicate);
  const name = await namesFor([...new Set([...found.values()].flatMap(({ tx }) => [tx.fromWallet, tx.toWallet]).concat(marked.flatMap((t) => [t.fromWallet, t.toWallet])))]);
  const projects = new Map((await Project.find({}).select("projectNumber title").lean()).map((p) => [String(p._id), p]));

  const suspected = [];
  for (const { tx, twin, reasons } of [...found.values()].sort((a, b) => a.tx.timestamp - b.tx.timestamp)) {
    const { candidates, suggested } = await correctionsFor(tx);
    suspected.push({
      ...txView(tx, name, projects.get(tx.relatedId)),
      reasons,
      twin: twin && { _id: String(twin._id), txHash: twin.txHash, timestamp: twin.timestamp },
      corrections: candidates.filter((c) => suggested.has(String(c.row._id))).map((c) => adjustmentView(c.row, name))
    });
  }
  return {
    suspected,
    marked: marked.map((t) => ({
      ...txView(t, name, projects.get(t.relatedId)),
      markedAt: t.duplicateAudit?.at,
      removedAdjustments: (t.duplicateAudit?.removedAdjustments || []).map((r) => adjustmentView(r, name))
    }))
  };
}

function strip(plan) {
  const { _write, ...rest } = plan;
  return rest;
}

module.exports = {
  DuplicateError,
  listSuspected,
  planMark: async (input) => strip(await planMark(input)),
  commitMark,
  planUnmark: async (input) => strip(await planUnmark(input)),
  commitUnmark
};
