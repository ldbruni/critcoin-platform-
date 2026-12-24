// Full database backup without mongodump: every collection's documents as
// canonical Extended JSON (types preserved: ObjectId, Date, ...), plus its
// index definitions, and a manifest with counts and SHA-256 of each file.
// Read-only against the source.
//
//   node scripts/db-backup.js <outDir> [--uri <mongoUri>] [--db <name>]
//
// Defaults to MONGO_URI from backend/.env and its database (production: "test").
// <outDir> must be outside the repository - a backup holds student data.

require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { MongoClient, BSON } = require("mongodb");
const { EJSON } = BSON;

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };

(async () => {
  const out = process.argv[2];
  if (!out || out.startsWith("--")) throw new Error("Usage: node scripts/db-backup.js <outDir> [--uri <mongoUri>] [--db <name>]");
  const repo = path.resolve(__dirname, "..", "..");
  const outAbs = path.resolve(out);
  if (outAbs.toLowerCase().startsWith(repo.toLowerCase() + path.sep)) throw new Error("Write backups outside the repository");
  if (fs.existsSync(outAbs) && fs.readdirSync(outAbs).length) throw new Error(`${outAbs} is not empty`);
  fs.mkdirSync(outAbs, { recursive: true });

  const client = new MongoClient(arg("--uri") || process.env.MONGO_URI);
  await client.connect();
  const db = arg("--db") ? client.db(arg("--db")) : client.db();
  const manifest = { createdAt: new Date().toISOString(), database: db.databaseName, collections: {} };

  for (const { name, type } of await db.listCollections().toArray()) {
    if (type === "view" || name.startsWith("system.")) continue;
    const file = path.join(outAbs, `${name}.ejson`);
    const fd = fs.openSync(file, "w");
    let count = 0;
    for await (const doc of db.collection(name).find({}).sort({ _id: 1 })) {
      fs.writeSync(fd, EJSON.stringify(doc, { relaxed: false }) + "\n");
      count++;
    }
    fs.closeSync(fd);
    const indexes = await db.collection(name).indexes();
    manifest.collections[name] = {
      count,
      sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
      indexes
    };
    console.log(`${name.padEnd(22)} ${count}`);
  }
  fs.writeFileSync(path.join(outAbs, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`\nBackup of "${db.databaseName}" written to ${outAbs}`);
  await client.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
