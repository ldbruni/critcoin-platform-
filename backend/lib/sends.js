// Proving that a reported send is real.
//
// The browser reports a transaction hash the moment MetaMask returns it. A
// report changes no balance and no project total. It waits here until the
// transfer shows up on the blockchain with the same sender, recipient, amount
// and token contract, and only then is it recorded, through the same import as
// the chain sync (lib/chainSync.js). The unique txHash means that whichever of
// the two gets there first is the only one that counts it.
//
// Checked every few seconds, by this server, so a closed page, a slow block or
// an Etherscan outage only delays a send; it never loses one.
const PendingSend = require("../models/PendingSend");
const Profile = require("../models/Profiles");
const Project = require("../models/Project");
const SemesterArchive = require("../models/SemesterArchive");
const Transaction = require("../models/Transaction");
const chainSync = require("./chainSync");
const { DROPPED_MS } = require("./critique");
const { isWhitelisted } = require("./whitelist");

const CHECK_MS = 10 * 1000;
// A send still unconfirmed after this long is checked less often.
const EAGER_MS = 15 * 60 * 1000;
const PATIENT_MS = 2 * 60 * 1000;
const RECENT_MS = 24 * 60 * 60 * 1000;

const unlessDone = { status: { $ne: "confirmed" } };

// Forget a report whose transaction was cancelled, failed or replaced.
const drop = (wallet, txHash) => PendingSend.deleteOne({ txHash, fromWallet: wallet, ...unlessDone });

// `wallet` is the signed-in sender. `replaces`: the hash this one took over from
// ("Speed up" in MetaMask).
async function track({ wallet, txHash, toWallet, amount, projectId, replaces }) {
  if (replaces && replaces !== txHash) await drop(wallet, replaces);
  // A stranger's sends aren't ours to follow.
  if (!(await Profile.exists({ wallet })) && !(await isWhitelisted(wallet))) return;
  try {
    await PendingSend.updateOne(
      { txHash, fromWallet: wallet },
      { $setOnInsert: { toWallet, amount, projectId: projectId || null } },
      { upsert: true }
    );
  } catch (err) {
    if (err.code !== 11000) throw err; // the same report, twice at once
  }
}

// Transfers from before this can't be claimed: they belong to an earlier semester.
async function earliest() {
  const { since } = await chainSync.getSyncSettings();
  if (since) return new Date(since);
  const newest = await SemesterArchive.findOne().sort({ archivedAt: -1 }).select("archivedAt").lean();
  return newest?.archivedAt || new Date(0);
}

// How the transfer on chain differs from what was reported, or null.
function difference(send, transfer, project, from) {
  if (transfer.from !== send.fromWallet) return "it was sent by a different wallet";
  if (transfer.to !== send.toWallet) return "it went to a different wallet";
  if (transfer.amount !== send.amount) return "the amount is different";
  if (send.projectId && project?.authorWallet.toLowerCase() !== transfer.to) return "it didn't go to this project's author";
  if (transfer.timestamp < from) return "it was sent before this semester's records begin";
  return null;
}

async function check() {
  if (!chainSync.isConfigured()) return;
  const now = Date.now();
  const waiting = (await PendingSend.find({ status: "confirming" }).lean()).filter((s) =>
    now - s.createdAt < EAGER_MS || !s.checkedAt || now - s.checkedAt >= PATIENT_MS);
  if (!waiting.length) return;

  const transfers = await chainSync.fetchAllTransfers(); // this contract's only
  const byHash = new Map();
  for (const t of transfers) if (!byHash.has(t.txHash)) byHash.set(t.txHash, t);
  const projects = await Project.find({ _id: { $in: waiting.map((s) => s.projectId).filter(Boolean) } }).select("authorWallet").lean();
  const from = await earliest();
  const settle = (s, status, reason = null) =>
    PendingSend.updateOne({ _id: s._id }, { status, reason, checkedAt: new Date() });

  const matched = [];
  for (const s of waiting) {
    const transfer = byHash.get(s.txHash);
    if (!transfer) {
      await settle(s, now - s.createdAt > DROPPED_MS ? "missing" : "confirming");
      continue;
    }
    const problem = difference(s, transfer, projects.find((p) => String(p._id) === String(s.projectId)), from);
    if (problem) await settle(s, "refused", problem);
    else matched.push(s);
  }
  if (!matched.length) return;

  const { activeProject } = await chainSync.getSyncSettings();
  const plan = await chainSync.planSync({ since: from, activeProject }, matched.map((s) => byHash.get(s.txHash)));
  await chainSync.importRows(plan.toImport, activeProject);
  for (const s of matched) {
    const skipped = plan.skipped.find((r) => r.txHash === s.txHash);
    await settle(s, skipped ? "uncounted" : "confirmed", skipped?.reason);
  }
}

// One check at a time; a call during one waits for that one.
let running = null;
function confirmOnce() {
  if (!running) {
    running = check()
      .catch((err) => console.error("⚠️ Checking sends failed, will retry:", err.message))
      .finally(() => { running = null; });
  }
  return running;
}

let timer = null;
function start(everyMs = CHECK_MS) {
  clearInterval(timer);
  timer = setInterval(confirmOnce, everyMs);
  timer.unref();
}

// A student's own sends from the last day, for their send forms.
async function recentFor(wallet) {
  const sends = await PendingSend.find({ fromWallet: wallet, createdAt: { $gte: new Date(Date.now() - RECENT_MS) } })
    .sort({ createdAt: -1 }).limit(20).lean();
  if (!sends.length) return [];
  // The chain sync may have recorded one before its check here ran.
  const recorded = new Set(await Transaction.distinct("txHash", { fromWallet: wallet, txHash: { $in: sends.map((s) => s.txHash) } }));
  const profiles = await Profile.find({ wallet: { $in: sends.map((s) => s.toWallet) } }).select("wallet name").lean();
  return sends.map((s) => {
    const done = s.status !== "refused" && recorded.has(s.txHash);
    return {
      txHash: s.txHash,
      toWallet: s.toWallet,
      toName: profiles.find((p) => p.wallet.toLowerCase() === s.toWallet)?.name || `${s.toWallet.slice(0, 6)}...${s.toWallet.slice(-4)}`,
      amount: s.amount,
      projectId: s.projectId ? String(s.projectId) : null,
      status: done ? "confirmed" : s.status,
      reason: done ? null : s.reason,
      createdAt: s.createdAt
    };
  });
}

module.exports = { track, drop, confirmOnce, recentFor, start };
