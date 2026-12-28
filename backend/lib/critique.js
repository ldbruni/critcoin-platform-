// The critique investment limit.
//
// While a critique is open, a student can invest at most CRITIQUE_LIMIT through
// the site. Token.sol can't enforce this, so the site refuses to open MetaMask:
//
//   reserve()    before MetaMask opens. Checks the limit and sets the amount aside.
//   submitted()  MetaMask returned a hash. The hold now follows that transaction.
//   release()    cancelled or failed. The amount is available again.
//
// A hold covers the time before the Transaction row exists (up to ~5 minutes for
// a homepage send, which only the chain sync records). Once the row exists the
// hold stops counting, so each send counts once. See usage().
//
// A transfer sent straight from MetaMask skips all of this. It is imported as
// usual and, if it takes a student over the limit, reported by overLimit() for
// the admin to decide. Nothing here rejects, trims or writes a balance row.

const Critique = require("../models/Critique");
const InvestmentHold = require("../models/InvestmentHold");
const Transaction = require("../models/Transaction");
const PendingSend = require("../models/PendingSend");
const Profile = require("../models/Profiles");
const Project = require("../models/Project");
const { isWhitelisted } = require("./whitelist");
const { NOT_DUPLICATE, REAL_TX_HASH } = Transaction;

const CRITIQUE_LIMIT = 10000;
// A hold with no hash: the student closed the page with MetaMask open.
const PENDING_MS = 10 * 60 * 1000;
// A submitted transaction that still isn't on chain: replaced or dropped.
const DROPPED_MS = 30 * 60 * 1000;
// Same amount to the same person within this long asks for confirmation.
const REPEAT_MS = 5 * 60 * 1000;
// Block times and this server's clock can disagree slightly.
const CLOCK_SKEW_MS = 60 * 1000;

const adminWallet = () => process.env.ADMIN_WALLET.toLowerCase();

const getOpen = () => Critique.findOne({ open: true }).lean();

// Opens a critique for `projectNumber`. If that project's critique is already
// open this changes nothing, so a top-up deploy never resets a limit. A
// different project ends the open critique first.
async function open(projectNumber, by) {
  const current = await getOpen();
  if (current?.projectNumber === projectNumber) return { critique: current, opened: false };

  const now = new Date();
  if (current) await end(by, now);
  try {
    const created = await Critique.create({ projectNumber, open: true, openedAt: now, openedBy: by?.toLowerCase() });
    return { critique: created.toObject(), opened: true };
  } catch (err) {
    if (err.code !== 11000) throw err;
    // Another request opened one between the check and the write.
    const winner = await getOpen();
    if (winner?.projectNumber === projectNumber) return { critique: winner, opened: false };
    throw new Error("Another critique was opened at the same moment. Reload and check.");
  }
}

// Ends the open critique. Returns it, or null when none was open.
const end = (by, at = new Date()) =>
  Critique.findOneAndUpdate(
    { open: true },
    { $set: { closedAt: at, closedBy: by?.toLowerCase() }, $unset: { open: 1 } },
    { new: true }
  ).lean();

// Whether a ledger row is a student-to-student investment belonging to a
// critique. Grants, bounty payouts and manual adjustments have other types;
// investments the admin recorded are project_tip and so count.
//
// A send made through the site belongs to the critique its hold was made in
// (`here`: that critique's hold hashes, `elsewhere`: other critiques').
// Everything else goes by time. (Time alone would misplace a send made right as
// a critique opens: block times are whole seconds, and mining takes a while.)
const belongsTo = (critique, here, elsewhere) => (row) =>
  row.type === "project_tip" && !row.duplicate && row.toWallet !== adminWallet() &&
  (here.has(row.txHash) || (
    row.timestamp >= critique.openedAt && !(critique.closedAt && row.timestamp >= critique.closedAt) &&
    !elsewhere.has(row.txHash)));

// The transactions known from holds: this critique's, and every other's.
function hashesByCritique(critique, holds) {
  const here = new Set();
  const elsewhere = new Set();
  for (const h of holds) if (h.txHash) (String(h.critiqueId) === String(critique._id) ? here : elsewhere).add(h.txHash);
  return { here, elsewhere };
}

// Pairs each hold without a known hash to a transfer that must be the same send:
// same sender, recipient and amount, not before the hold, claimed by no other hold.
// Happens when the page closed before it could report the hash, or MetaMask
// replaced the transaction (Speed up). `transfers`: [{ txHash, amount, timestamp, to }].
function matchTransfers(holds, transfers, claimed) {
  const taken = new Set(claimed);
  const matches = new Map();
  for (const h of [...holds].sort((a, b) => a.createdAt - b.createdAt)) {
    const t = transfers.find((x) =>
      !taken.has(x.txHash) && x.to === h.toWallet && x.amount === h.amount &&
      x.timestamp >= h.createdAt.getTime() - CLOCK_SKEW_MS);
    if (t) { taken.add(t.txHash); matches.set(h.holdId, t.txHash); }
  }
  return matches;
}

const sum = (rows) => rows.reduce((total, r) => total + r.amount, 0);

// What a student has used of the limit, counting each send once: as its ledger
// row if there is one, otherwise as its hold.
//
// Holds are read first, then the ledger in a single read. A send recorded
// between the two is found in the ledger and its hold dropped; reading the
// ledger twice would let such a send count twice, or not at all.
async function usage(critique, wallet) {
  const holds = await InvestmentHold.find({ fromWallet: wallet }).lean();
  const { here, elsewhere } = hashesByCritique(critique, holds);
  const rows = await Transaction.find({
    fromWallet: wallet,
    $or: [
      { txHash: { $in: [...here] } },
      { type: "project_tip", timestamp: { $gte: new Date(critique.openedAt.getTime() - CLOCK_SKEW_MS) } }
    ]
  }).select("txHash toWallet amount type duplicate timestamp").lean();

  // Neither released, nor expired, nor already in the ledger. A row marked as a
  // duplicate is in the ledger too: the admin has said that send doesn't count,
  // so its hold mustn't either.
  const inLedger = new Set(rows.map((r) => r.txHash).filter(Boolean));
  const waiting = holds.filter((h) =>
    String(h.critiqueId) === String(critique._id) &&
    (h.status === "submitted" || (h.status === "pending" && h.createdAt.getTime() > Date.now() - PENDING_MS)) &&
    !inLedger.has(h.txHash));
  const matched = matchTransfers(
    waiting.filter((h) => !h.txHash),
    rows.filter((r) => r.txHash).map((r) => ({ txHash: r.txHash, to: r.toWallet, amount: r.amount, timestamp: r.timestamp.getTime() })),
    [...here, ...elsewhere]
  );
  for (const txHash of matched.values()) here.add(txHash);

  const active = waiting.filter((h) => !matched.has(h.holdId));
  const invested = sum(rows.filter(belongsTo(critique, here, elsewhere))) + sum(active);
  return {
    invested,
    remaining: Math.max(0, CRITIQUE_LIMIT - invested),
    // The part of `invested` still waiting for an answer in MetaMask.
    unconfirmed: sum(active.filter((h) => !h.txHash))
  };
}

// What anyone may know: whether a critique is open.
async function openStatus() {
  const critique = await getOpen();
  return critique ? { open: true, project: critique.projectNumber } : { open: false };
}

// What a student's own send forms show.
async function statusFor(wallet) {
  const critique = await getOpen();
  if (!critique) return { open: false };
  if (wallet === adminWallet()) return { open: true, project: critique.projectNumber, exempt: true };
  return { open: true, project: critique.projectNumber, limit: CRITIQUE_LIMIT, ...await usage(critique, wallet) };
}

// The latest identical send in the last REPEAT_MS, or null.
async function recentRepeat({ fromWallet, toWallet, amount }) {
  const since = new Date(Date.now() - REPEAT_MS);
  const same = { fromWallet, toWallet, amount };
  const [hold, row] = await Promise.all([
    InvestmentHold.findOne({
      ...same, status: { $ne: "released" }, $or: [{ createdAt: { $gte: since } }, { submittedAt: { $gte: since } }]
    }).sort({ createdAt: -1 }).lean(),
    Transaction.findOne({ ...same, type: "project_tip", timestamp: { $gte: since } }).sort({ timestamp: -1 }).lean()
  ]);
  if (!hold && !row) return null;
  return { inMetaMask: Boolean(hold && !hold.txHash && !row) };
}

// One reservation at a time per wallet, so two tabs can't both pass the check.
const queues = new Map();
function inTurn(wallet, work) {
  const run = (queues.get(wallet) || Promise.resolve()).then(work, work);
  const tail = run.catch(() => {}).finally(() => { if (queues.get(wallet) === tail) queues.delete(wallet); });
  queues.set(wallet, tail);
  return run;
}

// Decides whether MetaMask may open. Returns { status, ... }:
//   exempt  no limit applies: no open critique, the admin, or not a send to a student
//   ok      within the limit; the amount is now held under `holdId`
//   over    more than what's left; nothing held
//   elsewhere  from the card of a project this critique isn't for; nothing held
//   repeat  identical to a send minutes ago; ask, then call again with confirmRepeat
async function reserve({ holdId, fromWallet, toWallet, amount, projectId, confirmRepeat }) {
  const critique = await getOpen();
  if (!critique) return { status: "exempt", open: false };
  const admin = adminWallet();
  if (fromWallet === admin || toWallet === admin || fromWallet === toWallet) return { status: "exempt", open: true };
  // `projectId`: the card it was sent from. Home sends have none, and are credited
  // to the critique's project anyway.
  if (projectId) {
    const project = await Project.findById(projectId).select("projectNumber").lean();
    if (project?.projectNumber !== critique.projectNumber) return { status: "elsewhere", project: critique.projectNumber };
  }
  const isStudent = await Profile.exists({ wallet: toWallet, archived: { $ne: true } }) || await isWhitelisted(toWallet);
  if (!isStudent) return { status: "exempt", open: true };

  return inTurn(fromWallet, async () => {
    const before = await usage(critique, fromWallet);
    if (amount > before.remaining) return { status: "over", ...before };
    if (!confirmRepeat) {
      const repeat = await recentRepeat({ fromWallet, toWallet, amount });
      if (repeat) return { status: "repeat", ...repeat };
    }
    await InvestmentHold.create({ holdId, critiqueId: critique._id, fromWallet, toWallet, amount });
    // Checked again with the hold in place. During a redeploy two servers can
    // overlap, and inTurn() only orders requests within one of them.
    const after = await usage(critique, fromWallet);
    if (after.invested > CRITIQUE_LIMIT) {
      await InvestmentHold.updateOne({ holdId }, { status: "released" });
      return { status: "over", ...await usage(critique, fromWallet) };
    }
    return { status: "ok", holdId, ...after };
  });
}

// Accepted in any state: an expired hold whose MetaMask prompt was confirmed
// late is a real send and has to count again. Also called with a new hash after
// a "Speed up". Only the student who made a hold can change it.
const submitted = (holdId, txHash, fromWallet) =>
  InvestmentHold.findOneAndUpdate(
    { holdId, fromWallet },
    { status: "submitted", txHash: txHash.toLowerCase(), submittedAt: new Date() },
    { new: true }
  ).lean();

const release = (holdId, fromWallet) =>
  InvestmentHold.findOneAndUpdate({ holdId, fromWallet }, { status: "released" }, { new: true }).lean();

// Called by the chain sync with every transfer on chain. Follows up holds whose
// page was closed too early: one that never reported its hash, or whose
// transaction was sped up, is matched to its transfer, and a submitted one that
// never arrived is released. Runs only on a successful Etherscan read, so an
// outage frees nothing.
async function settleHolds(transfers) {
  const holds = await InvestmentHold.find({ status: { $in: ["pending", "submitted"] } }).lean();
  if (!holds.length) return;
  const onChain = new Set(transfers.map((t) => t.txHash));
  const missing = holds.filter((h) => !onChain.has(h.txHash));

  for (const wallet of new Set(missing.map((h) => h.fromWallet))) {
    const mine = missing.filter((h) => h.fromWallet === wallet);
    const claimed = await InvestmentHold.distinct("txHash", { fromWallet: wallet, txHash: { $ne: null } });
    const found = matchTransfers(
      mine,
      transfers.filter((t) => t.from === wallet).map((t) => ({ ...t, timestamp: t.timestamp.getTime() })),
      claimed
    );
    for (const h of mine) {
      if (found.has(h.holdId)) {
        await InvestmentHold.updateOne(
          { holdId: h.holdId, txHash: h.txHash },
          { status: "submitted", txHash: found.get(h.holdId), submittedAt: h.submittedAt || new Date() }
        );
      } else if (h.status === "submitted" && Date.now() - h.submittedAt > DROPPED_MS) {
        await InvestmentHold.updateOne({ holdId: h.holdId, txHash: h.txHash }, { status: "released" });
      }
    }
  }
}

// Read-only. Every student whose recorded investments in a critique add up to
// more than the limit, newest critique first, with the transactions from the
// one that crossed it onward. For the admin to look at; nothing is changed.
async function overLimit() {
  const critiques = await Critique.find().sort({ openedAt: -1 }).lean();
  if (!critiques.length) return [];
  const holds = await InvestmentHold.find({ txHash: { $ne: null } }).select("critiqueId txHash").lean();
  const investments = await Transaction.find({ ...NOT_DUPLICATE, type: "project_tip", fromWallet: { $ne: adminWallet() } })
    .sort({ timestamp: 1, _id: 1 }).lean();
  const flags = [];
  for (const critique of critiques) {
    const { here, elsewhere } = hashesByCritique(critique, holds);
    const rows = investments.filter(belongsTo(critique, here, elsewhere));
    const byStudent = new Map();
    for (const r of rows) {
      const s = byStudent.get(r.fromWallet) || { total: 0, transactions: [] };
      s.total += r.amount;
      if (s.total > CRITIQUE_LIMIT) s.transactions.push(r);
      byStudent.set(r.fromWallet, s);
    }
    for (const [wallet, s] of byStudent) {
      if (s.total > CRITIQUE_LIMIT) flags.push({ critique, wallet, ...s });
    }
  }
  if (!flags.length) return [];

  const profiles = await Profile.find().select("wallet name").lean();
  const names = new Map(profiles.map((p) => [p.wallet.toLowerCase(), p.name]));
  const name = (w) => names.get(w) || `${w.slice(0, 6)}...${w.slice(-4)}`;
  return flags.map(({ critique, wallet, total, transactions }) => ({
    critiqueId: String(critique._id),
    project: critique.projectNumber,
    openedAt: critique.openedAt,
    wallet,
    name: name(wallet),
    total,
    over: total - CRITIQUE_LIMIT,
    transactions: transactions.map((t) => ({
      _id: String(t._id), txHash: t.txHash, toName: name(t.toWallet), amount: t.amount, timestamp: t.timestamp
    }))
  }));
}

// The Admin banner.
async function adminSummary() {
  const critique = await getOpen();
  return {
    critique: critique ? { open: true, project: critique.projectNumber, openedAt: critique.openedAt } : { open: false },
    critiqueLimit: CRITIQUE_LIMIT,
    overLimit: await overLimit()
  };
}

// Read-only. The latest critique as the instructor watches it in class: every
// student's figures (the same usage() their own send form shows), the investments
// recorded so far, and sends that are waiting or went wrong.
async function live() {
  const critique = await Critique.findOne().sort({ openedAt: -1 }).lean();
  if (!critique) return { critique: null, limit: CRITIQUE_LIMIT, students: [], investments: [], sends: [], cancelled: 0 };

  const admin = adminWallet();
  const profiles = await Profile.find({ archived: { $ne: true } }).select("wallet name").lean();
  const names = new Map(profiles.map((p) => [p.wallet.toLowerCase(), p.name]));
  const name = (w) => names.get(w) || `${w.slice(0, 6)}...${w.slice(-4)}`;
  const students = await Promise.all([...names.keys()].filter((w) => w !== admin).map(async (wallet) =>
    ({ wallet, name: name(wallet), ...await usage(critique, wallet) })));

  const started = new Date(critique.openedAt.getTime() - CLOCK_SKEW_MS);
  const until = critique.closedAt ? { $lt: critique.closedAt } : {};
  const [holds, rows, reported] = await Promise.all([
    InvestmentHold.find().lean(),
    Transaction.find({ ...NOT_DUPLICATE, type: "project_tip", fromWallet: { $ne: admin } }).sort({ timestamp: -1 }).lean(),
    PendingSend.find({ fromWallet: { $ne: admin }, status: { $ne: "confirmed" }, createdAt: { $gte: started, ...until } }).lean()
  ]);
  const { here, elsewhere } = hashesByCritique(critique, holds);
  const recorded = new Set(rows.map((r) => r.txHash).filter(Boolean));
  const mine = holds.filter((h) => String(h.critiqueId) === String(critique._id));
  const known = new Set(reported.map((s) => s.txHash));
  const entry = (s, status, reason = null) => ({
    key: s.holdId || s.txHash, status, reason, txHash: s.txHash || null, amount: s.amount,
    fromName: name(s.fromWallet), toName: name(s.toWallet), at: s.createdAt
  });

  return {
    critique: { project: critique.projectNumber, open: Boolean(critique.open), openedAt: critique.openedAt, closedAt: critique.closedAt },
    limit: CRITIQUE_LIMIT,
    students,
    investments: rows.filter(belongsTo(critique, here, elsewhere)).map((r) => ({
      _id: String(r._id), txHash: r.txHash, amount: r.amount, timestamp: r.timestamp,
      fromWallet: r.fromWallet, fromName: name(r.fromWallet), toName: name(r.toWallet)
    })),
    sends: [
      // The sync may have recorded one before its own check ran.
      ...reported.filter((s) => s.status === "refused" || !recorded.has(s.txHash)).map((s) => entry(s, s.status, s.reason)),
      // Sent, then failed, cancelled or never seen on chain. (A missing one is above.)
      ...mine.filter((h) => h.status === "released" && h.txHash && !known.has(h.txHash) && !recorded.has(h.txHash)).map((h) => entry(h, "failed")),
      ...mine.filter((h) => h.status === "pending" && h.createdAt.getTime() > Date.now() - PENDING_MS).map((h) => entry(h, "wallet"))
    ].sort((a, b) => b.at - a.at),
    // Turned down in MetaMask, or stopped before it opened. Nothing was sent.
    cancelled: mine.filter((h) => h.status === "released" && !h.txHash).length
  };
}

// With the semester (POST /api/archive/clear-current).
async function clearAll() {
  await InvestmentHold.deleteMany({});
  await PendingSend.deleteMany({});
  await Critique.deleteMany({});
}

module.exports = {
  CRITIQUE_LIMIT, PENDING_MS, DROPPED_MS, REPEAT_MS, REAL_TX_HASH,
  open, end, openStatus, statusFor, reserve, submitted, release, settleHolds, overLimit, adminSummary, live, clearAll
};
