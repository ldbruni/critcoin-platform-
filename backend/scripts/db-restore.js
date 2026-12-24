// Restore a db-backup.js backup into a database, then check it: every
// collection's count and a per-document hash must equal the backup's.
//
//   node scripts/db-restore.js <backupDir> --uri <mongoUri> --db <name>
//
// --uri and --db are required: this never defaults to MONGO_URI, and it
// refuses a target database that already holds data, so it cannot overwrite
// production by accident.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const readline = require("readline");
const { MongoClient, BSON } = require("mongodb");
const { EJSON } = BSON;

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const hash = (doc) => crypto.createHash("sha256").update(EJSON.stringify(doc, { relaxed: false })).digest("hex");

(async () => {
  const dir = process.argv[2];
  const uri = arg("--uri");
  const dbName = arg("--db");
  if (!dir || !uri || !dbName) throw new Error("Usage: node scripts/db-restore.js <backupDir> --uri <mongoUri> --db <name>");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));

  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db(dbName);
  const existing = await db.listCollections().toArray();
  if (existing.length) throw new Error(`Database "${dbName}" is not empty (${existing.length} collections); restore only into an empty database`);

  let ok = true;
  for (const [name, meta] of Object.entries(manifest.collections)) {
    const col = db.collection(name);
    await db.createCollection(name);
    const lines = readline.createInterface({ input: fs.createReadStream(path.join(dir, `${name}.ejson`)) });
    const expected = new Map();
    let batch = [];
    for await (const line of lines) {
      if (!line) continue;
      const doc = EJSON.parse(line, { relaxed: false });
      expected.set(String(doc._id), hash(doc));
      batch.push(doc);
      if (batch.length === 500) { await col.insertMany(batch, { ordered: true }); batch = []; }
    }
    if (batch.length) await col.insertMany(batch, { ordered: true });
    for (const idx of meta.indexes) {
      if (idx.name === "_id_") continue;
      const { key, v, ns, ...options } = idx;
      await col.createIndex(key, options);
    }
    // Check: same count, and every document identical to the backup.
    let count = 0, mismatched = 0;
    for await (const doc of col.find({})) {
      count++;
      if (expected.get(String(doc._id)) !== hash(doc)) mismatched++;
    }
    const indexCount = (await col.indexes()).length;
    const good = count === meta.count && expected.size === meta.count && mismatched === 0 && indexCount === meta.indexes.length;
    if (!good) ok = false;
    console.log(`${name.padEnd(22)} ${count}/${meta.count} docs, ${mismatched} differ, ${indexCount}/${meta.indexes.length} indexes  ${good ? "OK" : "MISMATCH"}`);
  }
  console.log(ok ? `\nRestored into "${dbName}" and verified against the backup.` : "\nRESTORE DID NOT MATCH THE BACKUP");
  await client.close();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e.message); process.exit(1); });
