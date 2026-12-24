// One-off: record the design each pre-existing archive ran on.
//
// Archives created before designVersion existed (Fall 2025, Winter 2026) ran on
// the original design, v1, and so open in Classic Mode by default. The code
// already reads a missing value as v1 (SemesterArchive.designOf); this writes
// it down explicitly so the record doesn't depend on that default.
//
//   node migrations/tag-archive-designs.js           # preview only
//   node migrations/tag-archive-designs.js --commit  # write designVersion: "v1"

require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const mongoose = require("mongoose");

(async () => {
  const commit = process.argv.includes("--commit");
  await mongoose.connect(process.env.MONGO_URI);
  const col = mongoose.connection.db.collection("semesterarchives");
  console.log(`Database: ${mongoose.connection.name}   Mode: ${commit ? "COMMIT" : "preview (no writes)"}\n`);

  const all = await col.find({}, { projection: { name: 1, archivedAt: 1, designVersion: 1 } }).sort({ archivedAt: 1 }).toArray();
  for (const a of all) console.log(`  ${a.name.padEnd(14)} ${a.archivedAt.toISOString()}  designVersion: ${a.designVersion ?? "(none -> will set v1)"}`);

  const untagged = all.filter((a) => !a.designVersion);
  if (!commit || !untagged.length) {
    console.log(untagged.length ? "\nPreview only. Re-run with --commit." : "\nNothing to tag.");
    return mongoose.disconnect();
  }
  const r = await col.updateMany({ _id: { $in: untagged.map((a) => a._id) }, designVersion: { $exists: false } }, { $set: { designVersion: "v1" } });
  console.log(`\nTagged ${r.modifiedCount} archive(s) as v1.`);
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
