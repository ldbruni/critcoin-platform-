// Recategorize manual adjustments as investments, and undo it.
//
// During a critique some students could not send CritCoin, so the admin moved
// the amounts with Manual adjustment. Those rows are balance-only. This turns
// them into real investments (`project_tip`, credited to the recipient's
// submission) recorded off-chain: `offChain: true`, `txHash: null`.
//
//   - Pair (-X from the investor, +X to the recipient): merged into one
//     investment. Balances do not change.
//   - Single +X to the recipient: one investment from the chosen investor,
//     whose balance goes down by X.
//
// The new row keeps the original adjustment's timestamp and stores the
// replaced documents in `recategorized`, so Undo restores them exactly. Every
// write runs in a MongoDB transaction. The chain sync only inserts rows keyed
// by a real txHash, so it never sees, overwrites or duplicates these.
//
// Plan functions are read-only and return the preview the admin confirms.

const mongoose = require("mongoose");
const Transaction = require("../models/Transaction");
const Profile = require("../models/Profiles");
const Project = require("../models/Project");
const { getBalances } = require("./balances");
const { getSyncSettings } = require("./chainSync");

class RecategorizeError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const fail = (message, status) => { throw new RecategorizeError(message, status); };

// A manualAdjustment is system -> wallet (+) or wallet -> system (-).
const signedAmount = (row) => (row.toWallet === "system" ? -row.amount : row.amount);
const walletOf = (row) => (row.toWallet === "system" ? row.fromWallet : row.toWallet);
const noteOf = (row) => (row.description || "").replace(/^Manual adjustment:\s*/, "");

// Net ledger effect of some rows, per wallet ('system' is not a balance).
function effects(rows) {
  const net = new Map();
  const add = (wallet, value) => {
    if (wallet === "system") return;
    net.set(wallet, (net.get(wallet) || 0) + value);
  };
  for (const r of rows) {
    add(r.toWallet, r.amount);
    add(r.fromWallet, -r.amount);
  }
  return net;
}

async function namesFor(wallets) {
  const profiles = await Profile.find({ wallet: { $in: wallets } }).select("wallet name").lean();
  const names = new Map(profiles.map((p) => [p.wallet.toLowerCase(), p.name]));
  return (w) => names.get(w) || `${w.slice(0, 6)}...${w.slice(-4)}`;
}

// Every balance the change touches: before, change, after. `removed` rows
// leave the ledger and `added` rows enter it.
async function balanceChanges(removed, added) {
  const before = effects(removed);
  const after = effects(added);
  const wallets = [...new Set([...before.keys(), ...after.keys()])];
  const current = await getBalances(wallets);
  const name = await namesFor(wallets);
  return wallets.map((wallet) => {
    const change = (after.get(wallet) || 0) - (before.get(wallet) || 0);
    const balance = current.get(wallet).balance;
    return { wallet, name: name(wallet), before: balance, change, after: balance + change };
  });
}

const display = async (rows) => {
  const name = await namesFor(rows.flatMap((r) => [r.fromWallet, r.toWallet]));
  return rows.map((r) => ({
    _id: String(r._id),
    wallet: walletOf(r),
    name: name(walletOf(r)),
    amount: signedAmount(r),
    note: noteOf(r),
    timestamp: r.timestamp
  }));
};

const normalizeWallet = (value, label) => {
  const wallet = String(value || "").toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(wallet)) fail(`Choose the ${label}`);
  return wallet;
};

// Read-only. Validates the request and returns what would be written.
async function planRecategorize({ ids, investor, recipient, project, amount }) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 2 || new Set(ids).size !== ids.length) {
    fail("Select one manual adjustment, or a matching -X and +X pair");
  }
  if (!ids.every((id) => mongoose.isValidObjectId(id))) fail("Invalid adjustment id");

  const rows = await Transaction.find({ _id: { $in: ids }, type: "manualAdjustment" }).lean();
  if (rows.length !== ids.length) {
    fail("Adjustment not found. It may already have been recategorized.", 404);
  }

  const plus = rows.find((r) => signedAmount(r) > 0);
  const minus = rows.find((r) => signedAmount(r) < 0);
  if (rows.length === 1 && !plus) {
    fail("A single -X adjustment can't become an investment. Select it together with the matching +X.");
  }
  if (rows.length === 2) {
    if (!plus || !minus) fail("A pair must be one -X and one +X adjustment");
    if (plus.amount !== minus.amount) fail("The two adjustments in a pair must be for the same amount");
  }

  const to = normalizeWallet(recipient || walletOf(plus), "recipient");
  const from = normalizeWallet(investor || (minus && walletOf(minus)), "investor");
  if (from === to) fail("Investor and recipient must be different students");

  const value = amount === undefined || amount === null || amount === "" ? plus.amount : Number(amount);
  if (!Number.isSafeInteger(value) || value <= 0) fail("Amount must be a positive whole number");

  let projectNumber = Number(project);
  if (!project) {
    projectNumber = Number((await getSyncSettings()).activeProject);
    if (!projectNumber) fail("No active critique project is set. Choose a project.");
  }
  if (!(projectNumber >= 1 && projectNumber <= 5)) fail("Project must be 1 to 5");

  const profiles = await Profile.find({ wallet: { $in: [from, to] }, archived: { $ne: true } }).select("wallet").lean();
  const has = new Set(profiles.map((p) => p.wallet.toLowerCase()));
  if (!has.has(from)) fail("The investor has no active profile");
  if (!has.has(to)) fail("The recipient has no active profile");

  const submissions = await Project.find({ projectNumber, archived: { $ne: true } })
    .select("authorWallet title totalReceived").lean();
  const submission = submissions.find((p) => p.authorWallet.toLowerCase() === to);
  if (!submission) fail(`The recipient has no Project ${projectNumber} submission`);

  const investment = {
    fromWallet: from,
    toWallet: to,
    amount: value,
    type: "project_tip",
    txHash: null,
    offChain: true,
    description: `Tip for project: ${submission.title} (recorded by admin)`,
    relatedId: String(submission._id),
    timestamp: plus.timestamp,
    recategorized: {
      fromType: "manualAdjustment",
      originalIds: rows.map((r) => r._id),
      originalNotes: rows.map((r) => r.description || ""),
      originals: rows
    }
  };

  const changes = await balanceChanges(rows, [investment]);
  const name = await namesFor([from, to]);
  const warnings = changes
    .filter((c) => c.after < 0)
    .map((c) => `${c.name}'s balance would go negative (${c.after.toLocaleString()} CritCoin)`);

  return {
    investment: {
      fromWallet: from, fromName: name(from),
      toWallet: to, toName: name(to),
      amount: value, timestamp: plus.timestamp,
      projectNumber, projectTitle: submission.title
    },
    removed: await display(rows),
    balanceChanges: changes,
    project: {
      _id: String(submission._id), projectNumber, title: submission.title,
      before: submission.totalReceived || 0, after: (submission.totalReceived || 0) + value
    },
    warnings,
    _write: { rows, investment, projectId: submission._id }
  };
}

async function commitRecategorize(input) {
  const plan = await planRecategorize(input);
  const { rows, investment, projectId } = plan._write;
  let created;

  await mongoose.connection.transaction(async (session) => {
    const removed = await Transaction.deleteMany(
      { _id: { $in: rows.map((r) => r._id) }, type: "manualAdjustment" },
      { session }
    );
    if (removed.deletedCount !== rows.length) {
      fail("The adjustment changed while you were confirming. Reload and try again.", 409);
    }
    [created] = await Transaction.create(
      [{ ...investment, recategorized: { ...investment.recategorized, at: new Date() } }],
      { session }
    );
    await Project.updateOne({ _id: projectId }, { $inc: { totalReceived: investment.amount } }, { session });
  });

  return { ...strip(plan), transactionId: String(created._id) };
}

// Read-only. What undoing a recategorized investment would restore.
async function planUndo({ transactionId }) {
  if (!mongoose.isValidObjectId(transactionId)) fail("Invalid transaction id");
  const tx = await Transaction.findOne({
    _id: transactionId, type: "project_tip", offChain: true, "recategorized.fromType": "manualAdjustment"
  }).lean();
  if (!tx) fail("Recategorized investment not found. It may already have been undone.", 404);

  const originals = tx.recategorized.originals;
  const project = mongoose.isValidObjectId(tx.relatedId)
    ? await Project.findById(tx.relatedId).select("projectNumber title totalReceived").lean()
    : null;
  const name = await namesFor([tx.fromWallet, tx.toWallet]);

  return {
    investment: {
      _id: String(tx._id),
      fromWallet: tx.fromWallet, fromName: name(tx.fromWallet),
      toWallet: tx.toWallet, toName: name(tx.toWallet),
      amount: tx.amount, timestamp: tx.timestamp,
      projectNumber: project?.projectNumber, projectTitle: project?.title
    },
    restored: await display(originals),
    balanceChanges: await balanceChanges([tx], originals),
    project: project && {
      _id: String(project._id), projectNumber: project.projectNumber, title: project.title,
      before: project.totalReceived || 0, after: (project.totalReceived || 0) - tx.amount
    },
    warnings: [],
    _write: { tx, originals, projectId: project?._id }
  };
}

async function commitUndo(input) {
  const plan = await planUndo(input);
  const { tx, originals, projectId } = plan._write;

  await mongoose.connection.transaction(async (session) => {
    const removed = await Transaction.deleteOne({ _id: tx._id, offChain: true }, { session });
    if (removed.deletedCount !== 1) fail("The investment changed while you were confirming. Reload and try again.", 409);
    // Same _ids, notes and timestamps as before the recategorization.
    await Transaction.insertMany(originals, { session });
    if (projectId) {
      await Project.updateOne({ _id: projectId }, { $inc: { totalReceived: -tx.amount } }, { session });
    }
  });

  return { ...strip(plan), restoredIds: originals.map((o) => String(o._id)) };
}

function strip(plan) {
  const { _write, ...rest } = plan;
  return rest;
}

module.exports = {
  RecategorizeError,
  planRecategorize: async (input) => strip(await planRecategorize(input)),
  commitRecategorize,
  planUndo: async (input) => strip(await planUndo(input)),
  commitUndo
};
