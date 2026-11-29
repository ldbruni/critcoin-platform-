// One-off: move investments credited to a stale "Active critique" project.
//
// The setting stayed on Project 1 from the Oct 6 critique onward, so investments
// the sync imported, and the manual adjustments recategorized, on later
// critique days were credited to Project 1. The day -> project mapping below was
// confirmed by the admin on 2026-11-29.
//
//   node migrations/move-investments-to-critique-project.js           # preview only
//   node migrations/move-investments-to-critique-project.js --commit  # back up, then move
//
// --commit writes every affected Transaction and Project to
// migrations/backups/<timestamp>-move-investments.json before writing, then
// moves everything in one MongoDB transaction (lib/moveInvestment.js).

require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const Transaction = require("../models/Transaction");
const Project = require("../models/Project");
const { planMove, commitMove } = require("../lib/moveInvestment");

// Critique day (America/New_York) -> project. Days not listed are left alone.
const MAPPING = { "2026-11-03": 2, "2026-11-24": 3 };
const ZONE = "America/New_York";
const BY = "migration:move-investments-to-critique-project";

const dayOf = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const fmt = (d) => new Date(d).toLocaleString("en-US", { timeZone: ZONE, month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

async function projectTotals() {
  const [projects, sums] = await Promise.all([
    Project.find({ archived: { $ne: true } }).lean(),
    Transaction.aggregate([{ $match: { type: "project_tip" } }, { $group: { _id: "$relatedId", sum: { $sum: "$amount" } } }])
  ]);
  const sumBy = new Map(sums.map((s) => [String(s._id), s.sum]));
  const byNumber = {};
  const mismatches = [];
  for (const p of projects) {
    const sum = sumBy.get(String(p._id)) || 0;
    byNumber[p.projectNumber] = (byNumber[p.projectNumber] || 0) + (p.totalReceived || 0);
    if ((p.totalReceived || 0) !== sum) mismatches.push(`P${p.projectNumber} "${p.title}": stored ${p.totalReceived}, investments ${sum}`);
  }
  return { byNumber, mismatches };
}

(async () => {
  const commit = process.argv.includes("--commit");
  await mongoose.connect(process.env.MONGO_URI);
  console.log(`Database: ${mongoose.connection.name}   Mode: ${commit ? "COMMIT" : "preview (no writes)"}\n`);

  const tips = await Transaction.find({ type: "project_tip" }).select("_id timestamp").sort({ timestamp: 1 }).lean();
  const moves = tips
    .filter((t) => MAPPING[dayOf(t.timestamp)])
    .map((t) => ({ transactionId: String(t._id), projectNumber: MAPPING[dayOf(t.timestamp)] }));

  const plan = await planMove({ moves });
  const already = plan.skipped.filter((s) => s.reason.startsWith("already"));
  const unmatched = plan.skipped.filter((s) => !s.reason.startsWith("already"));

  console.log(`Investments on mapped days: ${moves.length}  (already correct: ${already.length}, to move: ${plan.moves.length}, no submission: ${unmatched.length})\n`);
  console.log("Moves:");
  for (const m of plan.moves) {
    console.log(`  ${fmt(m.timestamp).padEnd(18)} ${m.offChain ? "off" : "on "} ${String(m.amount).padStart(5)} CC  ${m.fromName} -> ${m.toName}   P${m.from.projectNumber} "${m.from.title}" -> P${m.to.projectNumber} "${m.to.title}"`);
  }
  console.log("\nNot moved (no submission for the target project):");
  if (!unmatched.length) console.log("  none");
  for (const s of unmatched) console.log(`  ${fmt(s.timestamp)} ${s.amount} CC ${s.fromName} -> ${s.toName}: ${s.reason}`);

  const before = await projectTotals();
  console.log("\nProject totals (all active submissions):");
  for (const n of Object.keys(before.byNumber).sort()) {
    const change = plan.byNumber[n]?.change || 0;
    console.log(`  Project ${n}: ${before.byNumber[n].toLocaleString()} -> ${(before.byNumber[n] + change).toLocaleString()}  (${change >= 0 ? "+" : ""}${change.toLocaleString()})`);
  }
  console.log("\nPer submission:");
  for (const p of plan.projects) {
    console.log(`  P${p.projectNumber} ${p.author.padEnd(18)} "${p.title}": ${p.before} -> ${p.after} (${p.change >= 0 ? "+" : ""}${p.change})`);
  }
  if (before.mismatches.length) console.log("\nPre-existing mismatches:\n  " + before.mismatches.join("\n  "));

  if (!commit) {
    console.log("\nPreview only. Nothing was written. Re-run with --commit to apply.");
    return mongoose.disconnect();
  }
  if (!plan.moves.length) {
    console.log("\nNothing to move.");
    return mongoose.disconnect();
  }

  // Backup first.
  const dir = path.join(__dirname, "backups");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(dir, `${stamp}-move-investments.json`);
  const projectIds = [...new Set(plan.moves.flatMap((m) => [m.from._id, m.to._id]))];
  const backup = {
    createdAt: new Date().toISOString(),
    database: mongoose.connection.name,
    mapping: MAPPING,
    transactions: await Transaction.find({ _id: { $in: plan.moves.map((m) => m.transactionId) } }).lean(),
    projects: await Project.find({ _id: { $in: projectIds } }).lean()
  };
  fs.writeFileSync(file, JSON.stringify(backup, null, 2));
  console.log(`\nBackup written: ${file}  (${backup.transactions.length} transactions, ${backup.projects.length} projects)`);

  const result = await commitMove({ moves: plan.moves.map((m) => ({ transactionId: m.transactionId, projectNumber: m.to.projectNumber })) }, BY);
  console.log(`Moved ${result.moves.length} investments at ${result.movedAt.toISOString()}.`);

  const after = await projectTotals();
  console.log("\nAfter:");
  for (const n of Object.keys(after.byNumber).sort()) console.log(`  Project ${n}: ${after.byNumber[n].toLocaleString()}`);
  console.log(after.mismatches.length ? "MISMATCHES:\n  " + after.mismatches.join("\n  ") : "Every totalReceived matches the sum of its investments.");
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
