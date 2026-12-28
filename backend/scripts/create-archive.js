// Archive the current semester from the command line: the same snapshot as
// Admin -> Semester (POST /api/archive/create). Only adds an archive; changes no
// live data.
//
//   node scripts/create-archive.js --name "Fall 2026" --description "..." \
//     [--duplicates-note "..."]   the suspected double sends were reviewed and left unchanged
//     [--uri <mongoUri> --db <name>]   database (default: MONGO_URI from .env)
//     [--commit]                  without it: preview only, nothing is written

require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const mongoose = require("mongoose");
const SemesterArchive = require("../models/SemesterArchive");
const { liveCounts, createArchive } = require("../lib/archiveSnapshot");
const { archiveBlocked } = require("../lib/designs");

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };

(async () => {
  const name = arg("--name", "").trim();
  const description = arg("--description", "").trim();
  const note = arg("--duplicates-note");
  if (!name || !description) throw new Error('Usage: node scripts/create-archive.js --name "<name>" --description "<text>" [--duplicates-note "<text>"] [--commit]');
  if (!process.env.ADMIN_WALLET) throw new Error("ADMIN_WALLET is not set");
  await mongoose.connect(arg("--uri", process.env.MONGO_URI), arg("--db") ? { dbName: arg("--db") } : {});
  const commit = process.argv.includes("--commit");
  console.log(`Database: ${mongoose.connection.name}   Mode: ${commit ? "COMMIT" : "preview (no writes)"}\n"${name}" - ${description}`);
  for (const [k, v] of Object.entries(await liveCounts())) console.log(`  ${k.padEnd(14)} ${v.inScope} of ${v.total}`);
  if (await SemesterArchive.exists({ name })) throw new Error(`An archive named "${name}" already exists`);
  if (archiveBlocked()) throw new Error(archiveBlocked());
  if (commit) {
    const a = await createArchive({ name, description, archivedBy: process.env.ADMIN_WALLET, duplicatesReviewed: note !== undefined, duplicatesNote: note });
    const rec = a.adminRecord || {};
    console.log(`\nCreated ${a._id}  design ${a.designVersion}  balances ${a.balances.length}`, JSON.stringify(a.stats));
    console.log(`Suspected double sends: ${rec.suspectedDuplicates?.items?.length} (${rec.suspectedDuplicates?.review?.status})   Unimported transfers: ${rec.unimportedTransfers?.length}`);
  }
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
