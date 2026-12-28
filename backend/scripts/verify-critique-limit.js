// End-to-end check of sending CritCoin, the critique investment limit, and who
// may do what (parts `access` and `phone`, in verify-sign-in.parts.js):
//   node scripts/verify-critique-limit.js [--out <dir for screenshots>]
//     --part api|home|projects|admin|class|access|phone   run one part only
//     --site-build <dir>               reuse the build in <dir>, or put it there
//     --build-only                     just make that build
//     --port <n>                       use ports n and n+1
// The parts share nothing, so with a build in place they can run side by side.
//
// Runs the real server against an in-memory MongoDB, the real Token contract on
// a local chain posing as Sepolia, a stand-in for Etherscan that reads that
// chain, and the built site in Chrome at phone width with a scripted MetaMask.
// Touches no real database, network or wallet.
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { execSync } = require("child_process");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

const PARTS = ["api", "home", "projects", "admin", "class", "access", "phone"];
const partArg = process.argv.indexOf("--part");
const PART = partArg > 0 ? process.argv[partArg + 1] : null;
if (PART && !PARTS.includes(PART)) throw new Error(`--part must be one of ${PARTS.join(", ")}`);
const runs = (part) => !PART || PART === part;
const API_ONLY = ["api", "class", "access"].includes(PART);
const buildArg = process.argv.indexOf("--site-build");
const outArg = process.argv.indexOf("--out");
const OUT = outArg > 0 ? process.argv[outArg + 1] : fs.mkdtempSync(path.join(os.tmpdir(), "critique-limit-"));
const FRONTEND = path.resolve(__dirname, "../../frontend");
const portArg = process.argv.indexOf("--port");
const API_PORT = portArg > 0 ? Number(process.argv[portArg + 1]) : 3921 + 2 * (PARTS.indexOf(PART) + 1);
const SITE_PORT = API_PORT + 1;
// The address baked into the build. Pages' calls to it are passed to API_PORT.
const BUILT_API = "http://localhost:3900";
const API = `http://localhost:${API_PORT}`;
const SITE = `http://localhost:${SITE_PORT}`;
const DB = "critique_limit_check";

process.env.HARDHAT_CONFIG = path.join(__dirname, "verify-critique-limit.hardhat.config.js");
const { ethers } = require("ethers");
const TokenArtifact = require("../../frontend/src/contracts/Token.json");
const TOKEN = require("../sepolia.json").address;
const iface = new ethers.utils.Interface(TokenArtifact.abi);

const person = (name) => {
  const w = new ethers.Wallet(ethers.utils.id(`critique-limit:${name}`));
  return { name, signer: w, checksum: w.address, wallet: w.address.toLowerCase() };
};
const admin = person("Admin");
const P = Object.fromEntries(["Ana", "Ben", "Cal", "Dee", "Eli", "Fay", "Gus", "Hal", "Ivy", "Jo"].map((n) => [n, person(n)]));
// 30 more students for the class simulation.
const CLASS = runs("class") ? Array.from({ length: 30 }, (_, i) => person(`Student ${i + 1}`)) : [];
const everyone = [admin, ...Object.values(P), ...CLASS];

let passed = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  ok    ${name}`); }
  catch (err) { failures.push(name); console.log(`  FAIL  ${name}\n        ${String(err.stack || err).split("\n").slice(0, 6).join("\n        ")}`); }
}

// Etherscan, answered from the local chain.
let etherscanUp = false;
let etherscanUses = 0; // helpers that need it up right now
const withEtherscan = async (fn) => { etherscanUses++; try { return await fn(); } finally { etherscanUses--; } };
let chain;
const realFetch = global.fetch;
global.fetch = async (url, init) => {
  if (new URL(url).hostname !== "api.etherscan.io") return realFetch(url, init);
  if (!etherscanUp && !etherscanUses) throw new Error("Etherscan is down (test)");
  const logs = await chain.request({ method: "eth_getLogs", params: [{ fromBlock: "0x0", toBlock: "latest", address: TOKEN }] });
  const result = [];
  for (const l of logs) {
    const { args } = iface.parseLog(l);
    const block = await chain.request({ method: "eth_getBlockByNumber", params: [l.blockNumber, false] });
    result.push({ hash: l.transactionHash, from: args[0], to: args[1], value: args[2].toString(), tokenDecimal: "0", timeStamp: String(Number(block.timestamp)), blockNumber: String(Number(l.blockNumber)) });
  }
  return { ok: true, json: async () => ({ status: result.length ? "1" : "0", message: result.length ? "OK" : "No transactions found", result }) };
};

async function startChain() {
  chain = require("hardhat").network.provider;
  const [deployer] = await chain.request({ method: "eth_accounts" });
  const hash = await chain.request({ method: "eth_sendTransaction", params: [{ from: deployer, data: TokenArtifact.bytecode, gas: "0x300000" }] });
  const { contractAddress } = await chain.request({ method: "eth_getTransactionReceipt", params: [hash] });
  const code = await chain.request({ method: "eth_getCode", params: [contractAddress, "latest"] });
  await chain.request({ method: "hardhat_setCode", params: [TOKEN, code] });
  for (const slot of ["0x0", "0x1"]) { // name, symbol
    const value = await chain.request({ method: "eth_getStorageAt", params: [contractAddress, slot, "latest"] });
    await chain.request({ method: "hardhat_setStorageAt", params: [TOKEN, slot, value] });
  }
  for (const p of everyone) { // balances: mapping at slot 4
    const slot = ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(["address", "uint256"], [p.wallet, 4]));
    await chain.request({ method: "hardhat_setStorageAt", params: [TOKEN, ethers.utils.hexStripZeros(slot), ethers.utils.hexZeroPad(ethers.utils.hexlify(1000000), 32)] });
    await chain.request({ method: "hardhat_impersonateAccount", params: [p.wallet] });
    await chain.request({ method: "hardhat_setBalance", params: [p.wallet, "0x56bc75e2d63100000"] });
  }
}
// A transfer sent straight from the wallet, with no site involved. Stamped with
// the real time: the local chain's own clock can run a second or two behind.
// One at a time, so two can't ask for the same block time.
const sendTransfer = async (from, to, amount) => {
  const latest = await chain.request({ method: "eth_getBlockByNumber", params: ["latest", false] });
  const now = Math.max(Math.floor(Date.now() / 1000), Number(latest.timestamp));
  await chain.request({ method: "evm_setNextBlockTimestamp", params: [now] });
  return chain.request({
    method: "eth_sendTransaction",
    params: [{ from: from.wallet, to: TOKEN, data: iface.encodeFunctionData("transfer", [to.wallet, amount]) }]
  });
};
let lastTransfer = Promise.resolve();
const transfer = (...args) => (lastTransfer = lastTransfer.catch(() => {}).then(() => sendTransfer(...args)));

// Calls the server as many different visitors: the site-wide limiter counts
// requests per address, and one address couldn't make this many.
let visitor = 0;
const call = (url, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
  visitor = (visitor % 200) + 1;
  const { host, connection, "content-length": _, ...rest } = headers;
  if (body) rest["Content-Length"] = Buffer.byteLength(body);
  const req = http.request(url.replace("localhost", "127.0.0.1"), { method, headers: rest, localAddress: `127.0.0.${visitor + 1}` }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c)).on("end", () => {
      const text = Buffer.concat(chunks).toString();
      resolve({ status: res.statusCode, headers: res.headers, text: async () => text, json: async () => JSON.parse(text) });
    });
  });
  req.on("error", reject);
  req.end(body);
});

// A real sign-in, once per person: ask for the message, sign it, get a token.
const ORIGIN = SITE;
const signInAs = async (p) => {
  const ask = (route, body) => call(`${API}/api/auth/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: JSON.stringify(body) });
  const { nonce, message } = await (await ask("nonce", { wallet: p.checksum })).json();
  const res = await (await ask("verify", { nonce, signature: await p.signer.signMessage(message) })).json();
  assert.ok(res.token, JSON.stringify(res));
  return res.token;
};
const tokens = new Map();
const tokenOf = (p) => {
  if (!tokens.has(p.wallet)) tokens.set(p.wallet, signInAs(p));
  return tokens.get(p.wallet);
};
const auth = async (p) => (p ? { Authorization: `Bearer ${await tokenOf(p)}` } : {});

// `p`: who is signed in, if anyone.
const post = async (route, body, p) => {
  const res = await call(API + route, { method: "POST", headers: { "Content-Type": "application/json", ...await auth(p) }, body: JSON.stringify(body) });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { text }; }
  return { code: res.status, ...json };
};
const asAdmin = (route, body = {}, p = admin) => post(route, body, p);
const dashboard = async () => (await call(`${API}/api/admin/dashboard/${admin.wallet}`, { headers: await auth(admin) })).json();
const fullStatus = async (p) => (await call(`${API}/api/critique/status`, { headers: await auth(p) })).json();
const status = async (p) => { const { signedIn, sends, ...rest } = await fullStatus(p); return rest; };
const newId = () => ethers.utils.hexlify(ethers.utils.randomBytes(16)).slice(2);
const reserve = async (from, to, amount, extra = {}) => {
  const holdId = newId();
  return { ...await post("/api/critique/reserve", { holdId, toWallet: to.checksum, amount, ...extra }, from), id: holdId };
};
// What the browser says once MetaMask has sent it.
const submitted = (from, to, amount, txHash, { id, project, ...rest } = {}) =>
  post("/api/critique/submitted", { holdId: id, txHash, toWallet: to.checksum, amount, projectId: project && String(project._id), ...rest }, from);
const release = (from, id) => post("/api/critique/release", { holdId: id }, from);
const fakeHash = () => ethers.utils.hexlify(ethers.utils.randomBytes(32));
const sync = async () => {
  const r = await withEtherscan(() => asAdmin("/api/admin/chain-sync/run"));
  assert.strictEqual(r.code, 200, JSON.stringify(r));
  return r;
};
const openCritique = async (project) => { const r = await asAdmin("/api/admin/critique/open", { project }); assert.strictEqual(r.code, 200, JSON.stringify(r)); return r; };
const endCritique = () => asAdmin("/api/admin/critique/end");
// The next critique, always a different project so it is a new one.
let lastProject = 1;
const freshCritique = async () => { lastProject = (lastProject % 5) + 1; await endCritique(); return openCritique(lastProject); };

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  let siteDir;
  if (!API_ONLY) {
    siteDir = buildArg > 0 ? path.resolve(process.argv[buildArg + 1]) : path.join(fs.mkdtempSync(path.join(os.tmpdir(), "critique-limit-site-")), "build");
  }
  if (siteDir && !fs.existsSync(path.join(siteDir, "index.html"))) {
    console.log("Building the site…");
    const { NODE_ENV, ...env } = process.env;
    const log = execSync("npx react-scripts build", { cwd: FRONTEND, env: { ...env, CI: "false", REACT_APP_API_URL: BUILT_API, REACT_APP_ADMIN_WALLET: admin.wallet, PUBLIC_URL: "/", GENERATE_SOURCEMAP: "false", BUILD_PATH: siteDir } }).toString();
    const mine = log.split("\n\n").filter((b) => /critiqueSend|CritiqueLimit|Transfer\.js|Dapp\.js/.test(b));
    if (mine.length) console.log(`  lint: ${mine.join("\n")}`);
  }
  if (process.argv.includes("--build-only")) return process.exit(0);

  await startChain();
  const mongod = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  // Set before server.js loads .env, which never overrides an existing value.
  Object.assign(process.env, {
    MONGO_URI: mongod.getUri(DB), ADMIN_WALLET: admin.checksum, ETHERSCAN_API_KEY: "test", PORT: String(API_PORT),
    NODE_ENV: "production", FRONTEND_URL: SITE, ALCHEMY_API_KEY: "", SEPOLIA_RPC_URL: "", SEPOLIA_PRIVATE_KEY: ""
  });
  const log = console.log;
  const quiet = fs.createWriteStream(path.join(OUT, "server.log"));
  const isOurs = (s) => /^\s{2}(ok|FAIL|lint)|^\n?[A-Z#1-9].*…$|^\n?(API|SITE|Critique)/.test(String(s));
  console.log = (...a) => (isOurs(a[0]) ? log(...a) : quiet.write(`${a.join(" ")}\n`));
  console.warn = (...a) => quiet.write(`${a.join(" ")}\n`);
  console.error = (...a) => quiet.write(`${a.map((x) => x?.stack || x).join(" ")}\n`);
  require("../server.js");
  const mongoose = require("mongoose");
  await mongoose.connection.asPromise();
  assert.ok(mongoose.connection.name === DB && mongoose.connection.host === "127.0.0.1", "not the throwaway database");

  const Profile = require("../models/Profiles");
  const Project = require("../models/Project");
  const Whitelist = require("../models/Whitelist");
  const Transaction = require("../models/Transaction");
  const Hold = require("../models/InvestmentHold");
  const Critique = require("../models/Critique");
  const lib = require("../lib/critique");
  const sends = require("../lib/sends");
  sends.start(864e5); // the checks run it themselves
  // The server looking for reported sends on the chain, now.
  const confirmSends = () => withEtherscan(() => sends.confirmOnce());
  await Promise.all([Critique.init(), Hold.init(), Transaction.init()]);

  const image = "data:image/gif;base64,R0lGODlhAQABAIAAAMLCwgAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==";
  await Profile.create(everyone.map((p) => ({ wallet: p.wallet, name: p.name, birthday: "2000-01-01", starSign: "Capricorn" })));
  await Whitelist.create(everyone.map((p) => ({ wallet: p.wallet, addedBy: "test" })));
  for (const p of [...Object.values(P), ...CLASS]) for (let n = 1; n <= 5; n++) await Project.create({ authorWallet: p.wallet, projectNumber: n, title: `${p.name} P${n}`, description: "Oil on canvas", image });
  // Site balances to match the chain, dated before any critique.
  await Transaction.create(everyone.map((p) => ({ fromWallet: "system", toWallet: p.wallet, amount: 1000000, type: "manualAdjustment", description: "Manual adjustment: test start", timestamp: new Date(Date.now() - 864e5) })));
  await Critique.syncIndexes();
  const started = Date.now();
  etherscanUp = true;
  assert.strictEqual((await asAdmin("/api/admin/chain-sync/commit", { since: new Date(started - 36e5).toISOString(), project: 1 })).code, 200);
  etherscanUp = false;

  const { Ana, Ben, Cal, Dee, Eli, Fay, Gus, Hal, Ivy, Jo } = P;
  // Uses up part of a student's limit with a submitted send.
  const spend = async (from, to, amount) => {
    const r = await reserve(from, to, amount, { confirmRepeat: true });
    assert.strictEqual(r.status, "ok", JSON.stringify(r));
    const txHash = await transfer(from, to, amount);
    assert.ok((await submitted(from, to, amount, txHash, { id: r.id })).ok);
    return { ...r, txHash };
  };

  if (runs("api")) {
  console.log("\nAPI: opening and ending");
  await check("outside a critique there is no limit", async () => {
    assert.deepStrictEqual(await status(Ana), { open: false });
    assert.strictEqual((await reserve(Ana, Ben, 500000)).status, "exempt");
    assert.strictEqual(await Hold.countDocuments(), 0);
  });
  await check("only the admin opens or ends a critique", async () => {
    assert.strictEqual((await asAdmin("/api/admin/critique/open", { project: 1 }, Ana)).code, 403);
    assert.strictEqual((await asAdmin("/api/admin/critique/end", {}, Ana)).code, 403);
    assert.strictEqual(await Critique.countDocuments(), 0);
  });
  await check("opening shows in the dashboard and credits that project", async () => {
    await freshCritique();
    const d = await dashboard();
    assert.strictEqual(d.critique.open, true);
    assert.strictEqual(d.critique.project, lastProject);
    assert.strictEqual(d.activeCritique.project, lastProject);
  });
  await check("a top-up (same project) resets nobody; two at once open one critique", async () => {
    await spend(Ana, Ben, 9000);
    const before = (await dashboard()).critique.openedAt;
    const again = await Promise.all([openCritique(lastProject), openCritique(lastProject)]);
    assert.ok(again.every((r) => r.opened === false));
    assert.strictEqual((await dashboard()).critique.openedAt, before);
    assert.strictEqual((await status(Ana)).remaining, 1000);
    assert.strictEqual(await Critique.countDocuments({ open: true }), 1);
  });

  console.log("\nAPI: the limit");
  await check("#1 after 9,000: 1,001 is refused, 1,000 is allowed, then nothing is left", async () => {
    const over = await reserve(Ana, Cal, 1001);
    assert.strictEqual(over.status, "over");
    assert.strictEqual(over.remaining, 1000);
    assert.strictEqual((await reserve(Ana, Cal, 1000)).status, "ok");
    assert.strictEqual((await reserve(Ana, Cal, 1)).status, "over");
  });
  await check("ten sends at the same moment can't pass the limit together", async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => reserve(Dee, Ben, 2000, { confirmRepeat: true })));
    assert.strictEqual(all.filter((r) => r.status === "ok").length, 5);
    assert.strictEqual((await status(Dee)).invested, 10000);
  });
  await check("#3 a submitted send counts at once, and once after the sync", async () => {
    const s = await spend(Eli, Ben, 2500);
    assert.strictEqual((await status(Eli)).invested, 2500);
    assert.strictEqual(await Transaction.countDocuments({ txHash: s.txHash }), 0, "not in the ledger yet");
    await sync();
    assert.strictEqual(await Transaction.countDocuments({ txHash: s.txHash }), 1);
    assert.strictEqual((await status(Eli)).invested, 2500);
    await sync();
    assert.strictEqual((await status(Eli)).invested, 2500);
  });
  await check("#3 project-page recording and the sync together still count once", async () => {
    const s = await spend(Eli, Cal, 500);
    const project = await Project.findOne({ authorWallet: Cal.wallet, projectNumber: lastProject });
    await submitted(Eli, Cal, 500, s.txHash, { id: s.id, project });
    await confirmSends();
    assert.strictEqual(await Transaction.countDocuments({ txHash: s.txHash }), 1);
    assert.strictEqual((await status(Eli)).invested, 3000);
    await sync();
    assert.strictEqual((await status(Eli)).invested, 3000);
  });
  await check("#3 a hash the browser never reported is matched to its imported transfer", async () => {
    const r = await reserve(Eli, Gus, 700);
    assert.strictEqual(r.status, "ok");
    await transfer(Eli, Gus, 700);
    await sync();
    assert.strictEqual((await status(Eli)).invested, 3700);
  });
  await check("#4 a cancelled send frees its amount", async () => {
    const r = await reserve(Fay, Ben, 6000);
    assert.strictEqual((await status(Fay)).remaining, 4000);
    await release(Fay, r.id);
    assert.strictEqual((await status(Fay)).remaining, 10000);
  });
  await check("an abandoned MetaMask prompt frees up after 10 minutes, and counts again if confirmed late", async () => {
    const r = await reserve(Fay, Ben, 6000, { confirmRepeat: true });
    await Hold.updateOne({ holdId: r.id }, { createdAt: new Date(Date.now() - lib.PENDING_MS - 1000) });
    assert.strictEqual((await status(Fay)).remaining, 10000);
    await submitted(Fay, Ben, 6000, await transfer(Fay, Ben, 6000), { id: r.id });
    assert.strictEqual((await status(Fay)).remaining, 4000);
  });
  await check("a sped-up transaction (new hash) still counts once with the page closed", async () => {
    const r = await reserve(Fay, Cal, 1000);
    await submitted(Fay, Cal, 1000, fakeHash(), { id: r.id }); // the replaced one
    await transfer(Fay, Cal, 1000);
    await sync();
    assert.strictEqual((await status(Fay)).invested, 7000);
  });
  await check("a transaction that never lands is freed after 30 minutes, but not during an Etherscan outage", async () => {
    const r = await reserve(Fay, Gus, 1000);
    await submitted(Fay, Gus, 1000, fakeHash(), { id: r.id });
    await sync();
    assert.strictEqual((await status(Fay)).invested, 8000);
    await Hold.updateOne({ holdId: r.id }, { submittedAt: new Date(Date.now() - lib.DROPPED_MS - 1000) });
    assert.strictEqual((await asAdmin("/api/admin/chain-sync/run")).code, 502);
    assert.strictEqual((await status(Fay)).invested, 8000);
    await sync();
    assert.strictEqual((await status(Fay)).invested, 7000);
  });
  await check("a send from another project's card is refused and holds nothing; the critique's own project and Home are fine", async () => {
    const cards = Object.fromEntries((await Project.find({ authorWallet: Ben.wallet })).map((p) => [p.projectNumber, String(p._id)]));
    const before = await Hold.countDocuments();
    const other = await reserve(Jo, Ben, 100, { projectId: cards[(lastProject % 5) + 1] });
    assert.deepStrictEqual([other.status, other.project], ["elsewhere", lastProject]);
    assert.strictEqual((await reserve(Jo, Ben, 100, { projectId: newId().slice(0, 24) })).status, "elsewhere", "no such project");
    assert.strictEqual((await reserve(Jo, Ben, 100, { projectId: { $ne: 1 } })).code, 400);
    assert.strictEqual(await Hold.countDocuments(), before);
    for (const projectId of [cards[lastProject], undefined]) {
      const r = await reserve(Jo, Ben, 100, { projectId });
      assert.strictEqual(r.status, "ok");
      await release(Jo, r.id);
    }
  });
  await check("#5 the same amount to the same person asks first, for 5 minutes", async () => {
    await spend(Hal, Ben, 300);
    assert.strictEqual((await reserve(Hal, Ben, 300)).status, "repeat");
    const others = [await reserve(Hal, Ben, 301), await reserve(Hal, Cal, 300)];
    assert.ok(others.every((r) => r.status === "ok"));
    const yes = await reserve(Hal, Ben, 300, { confirmRepeat: true });
    assert.strictEqual(yes.status, "ok");
    await release(Hal, yes.id);
    await Hold.updateMany({ fromWallet: Hal.wallet }, { createdAt: new Date(Date.now() - lib.REPEAT_MS - 1000), submittedAt: new Date(Date.now() - lib.REPEAT_MS - 1000) });
    assert.strictEqual((await reserve(Hal, Ben, 300)).status, "ok");
  });
  await check("#6 the admin wallet has no limit", async () => {
    assert.strictEqual((await reserve(admin, Ben, 250000)).status, "exempt");
    assert.strictEqual((await status(admin)).exempt, true);
  });
  await check("#7 a new critique gives a fresh 10,000, including to someone with a send in progress", async () => {
    await reserve(Hal, Gus, 900);
    await new Promise((r) => setTimeout(r, 1100)); // block times are whole seconds
    await freshCritique();
    for (const p of Object.values(P)) assert.strictEqual((await status(p)).remaining, 10000, p.name);
  });
  await check("malformed requests are refused", async () => {
    for (const amount of [0, -5, 1.5, "100", null, 1e20]) assert.strictEqual((await reserve(Ana, Ben, amount)).code, 400, String(amount));
    assert.strictEqual((await post("/api/critique/reserve", { holdId: { $ne: 1 }, toWallet: Ben.wallet, amount: 5 }, Ana)).code, 400);
    assert.strictEqual((await submitted(Ana, Ben, 5, "0x12", { id: newId() })).code, 400);
  });

  console.log("\nAPI: what counts");
  await check("grants, bounty payouts and manual adjustments don't count", async () => {
    await transfer(admin, Ana, 5000);
    await transfer(admin, Ana, 4000);
    await sync();
    const grant = await Transaction.findOne({ type: "adminGrant", amount: 4000 });
    assert.strictEqual((await asAdmin("/api/admin/grants/category", { transactionId: grant._id, category: "bountyPayout" })).code, 200);
    await asAdmin("/api/admin/ledger/adjust", { wallet: Ana.wallet, amount: -3000, note: "test" });
    assert.strictEqual((await status(Ana)).invested, 0);
  });
  await check("an investment the admin recorded counts", async () => {
    await asAdmin("/api/admin/ledger/adjust", { wallet: Ben.wallet, amount: 1200, note: "Ana" });
    const adj = await Transaction.findOne({ type: "manualAdjustment", toWallet: Ben.wallet, amount: 1200 });
    const r = await asAdmin("/api/admin/recategorize/commit", { ids: [String(adj._id)], investor: Ana.wallet });
    assert.strictEqual(r.code, 200, JSON.stringify(r));
    assert.strictEqual((await status(Ana)).invested, 1200);
  });
  let outside;
  await check("a transfer sent outside the site is imported, counts, and is flagged when it goes over", async () => {
    await new Promise((r) => setTimeout(r, 1100)); // block times are whole seconds; don't share one with the opening
    await transfer(Ivy, Ben, 8000);
    outside = await transfer(Ivy, Cal, 3500);
    const r = await sync();
    const row = await Transaction.findOne({ txHash: outside });
    assert.strictEqual(row.amount, 3500, "imported in full");
    assert.strictEqual((await status(Ivy)).remaining, 0, `sent ${row.timestamp.toISOString()}, critique opened ${(await dashboard()).critique.openedAt}`);
    const flags = (await dashboard()).overLimit;
    assert.deepStrictEqual(r.overLimit, flags);
    assert.strictEqual(flags.length, 1);
    assert.deepStrictEqual([flags[0].name, flags[0].over, flags[0].project], ["Ivy", 1500, lastProject]);
    assert.deepStrictEqual(flags[0].transactions.map((t) => t.txHash), [outside]);
    assert.strictEqual((await Project.findOne({ authorWallet: Cal.wallet, projectNumber: lastProject })).totalReceived, 3500);
  });
  await check("the live view shows who invested and what's left, to the admin only, and changes nothing", async () => {
    const live = async (as) => call(`${API}/api/admin/critique/live`, { headers: await auth(as) });
    assert.strictEqual((await live(Ana)).status, 403);
    const before = [await Transaction.countDocuments(), await Hold.countDocuments()];
    const r = await live(admin);
    assert.strictEqual(r.status, 200);
    const body = await r.json();
    const ivy = body.students.find((s) => s.name === "Ivy");
    assert.deepStrictEqual([body.critique.open, ivy.invested, ivy.remaining], [true, 11500, 0]);
    assert.ok(body.investments.some((t) => t.txHash === outside && t.amount === 3500));
    assert.deepStrictEqual([await Transaction.countDocuments(), await Hold.countDocuments()], before);
  });
  await check("the flag stays after the critique ends; sends after the end aren't counted", async () => {
    await new Promise((r) => setTimeout(r, 1100));
    await endCritique();
    await new Promise((r) => setTimeout(r, 1100));
    await transfer(Ivy, Dee, 9999);
    await sync();
    const d = await dashboard();
    assert.strictEqual(d.critique.open, false);
    assert.strictEqual(d.overLimit[0].over, 1500);
  });
  await check("marking a send as a duplicate gives the amount back and clears the flag", async () => {
    const row = await Transaction.findOne({ txHash: outside });
    assert.strictEqual((await asAdmin("/api/admin/duplicates/commit", { transactionId: row._id })).code, 200);
    assert.deepStrictEqual((await dashboard()).overLimit, []);
    await freshCritique();
    const s = await spend(Jo, Ben, 4000);
    await sync();
    await asAdmin("/api/admin/duplicates/commit", { transactionId: (await Transaction.findOne({ txHash: s.txHash }))._id });
    assert.strictEqual((await status(Jo)).remaining, 10000, "its hold doesn't bring it back");
  });
  await check("holds never touch balances", async () => {
    const before = await (await call(`${API}/api/explorer/balance/${Gus.wallet}`)).json();
    await reserve(Gus, Ben, 5000);
    const after = await (await call(`${API}/api/explorer/balance/${Gus.wallet}`)).json();
    assert.deepStrictEqual(after, before);
  });
  await check("a class behind one address isn't cut off by the site-wide request limit", async () => {
    for (let i = 0; i < 15; i++) for (const p of Object.values(P)) assert.strictEqual((await realFetch(`${API}/api/critique/status`)).status, 200);
  });

  }

  if (runs("class")) await classroom({ Project, Transaction, sends, confirmSends });

  if (runs("access")) await require("./verify-sign-in.parts").access({
    API, SITE, P, admin, check, call, post, asAdmin, auth, signInAs, person, submitted, reserve, release, transfer, sync, confirmSends, fullStatus,
    status, fakeHash, newId, freshCritique, dashboard, chain, iface, TokenArtifact, project: () => lastProject
  });

  if (!API_ONLY) {
    etherscanUp = true;
    sends.start(500);
    await site({ siteDir, Transaction, Project, freshCritique, spend, sends });
  }

  if (runs("api")) {
  console.log("\nAPI: archive and clear");
  await check("no archive can be made until the live design is frozen", async () => {
    const r = await asAdmin("/api/archive/create", { name: "Too early" });
    assert.strictEqual(r.code, 409);
    assert.match(r.error, /no frozen archive version/);
    await assert.rejects(require("../lib/archiveSnapshot").createArchive({ name: "Too early", archivedBy: admin.wallet }), /no frozen archive version/);
    assert.strictEqual(await require("../models/SemesterArchive").countDocuments(), 0);
    // From here on, as if it were.
    const { FROZEN_DESIGNS, LIVE_DESIGN } = require("../lib/designs");
    FROZEN_DESIGNS.push(LIVE_DESIGN);
  });
  await check("the archive's coverage check accepts the new collections", async () => {
    const { createArchive } = require("../lib/archiveSnapshot");
    const { verifyData } = require("../lib/archiveVerify");
    const SemesterArchive = require("../models/SemesterArchive");
    const a = await createArchive({ name: "Check", description: "t", archivedBy: admin.wallet });
    const saved = await SemesterArchive.findById(a._id).lean();
    const r = await verifyData(saved, { manifestText: fs.readFileSync(path.resolve(__dirname, "../../ARCHIVE-MANIFEST.md"), "utf8") });
    assert.deepStrictEqual(r.checks[0].failures, []);
  });
  await check("clearing the semester's critiques leaves none open", async () => {
    await lib.clearAll();
    assert.strictEqual(await Critique.countDocuments() + await Hold.countDocuments(), 0);
    assert.deepStrictEqual(await status(Ana), { open: false });
  });
  }

  console.log(`\nCritique limit: ${passed} passed, ${failures.length} failed.   Screenshots and server log: ${OUT}`);
  await mongoose.disconnect();
  await mongod.stop();
  process.exit(failures.length ? 1 : 0);
}

// One request from a given visitor, as Railway passes it on.
const visit = async (address, route, { method = "GET", body, headers = {} } = {}) => {
  const res = await call(API + route, {
    method, body: body && JSON.stringify(body),
    headers: { ...headers, "X-Real-IP": address, ...(body && { "Content-Type": "application/json" }) }
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { text }; }
  return { code: res.status, headers: res.headers, json };
};

async function classroom({ Project, Transaction, sends, confirmSends }) {
  // Stored total vs the investments behind it, for every project.
  const totalsMatch = async () => {
    for (const p of await Project.find().lean()) {
      const [s] = await Transaction.aggregate([{ $match: { type: "project_tip", relatedId: String(p._id) } }, { $group: { _id: null, total: { $sum: "$amount" } } }]);
      assert.strictEqual(p.totalReceived, s?.total || 0, `${p.title}: stored total vs its investments`);
    }
  };
  // The project page's way: reported, then found on the chain.
  const record = async (from, to, amount, project, txHash) => {
    const r = await submitted(from, to, amount, txHash, { project });
    await confirmSends();
    return r;
  };
  const total = async (project) => (await Project.findById(project._id)).totalReceived;
  // Runs `between` once, right after the next Transaction[method] call has read.
  const pauseAfter = (method, between) => {
    const original = Transaction[method];
    Transaction[method] = function (...args) {
      Transaction[method] = original;
      return (async () => { const r = await original.apply(this, args); await between(); return r; })();
    };
    return () => { Transaction[method] = original; };
  };

  console.log("\nAPI: the sync and the project page recording the same send");
  await freshCritique();
  const { Ana, Ben, Cal, Dee } = P;
  const benProject = await Project.findOne({ authorWallet: Ben.wallet, projectNumber: lastProject });
  await check("the sync records it while the project page is recording it: raised once", async () => {
    const before = await total(benProject);
    const txHash = await transfer(Ana, Ben, 100);
    let ran = false;
    // Right after the project page has looked for the send in the ledger.
    const restore = pauseAfter("distinct", async () => { ran = true; assert.strictEqual((await sync()).imported, 1); });
    const r = await record(Ana, Ben, 100, benProject, txHash);
    restore();
    assert.ok(ran, "the sync didn't run in between");
    assert.strictEqual(r.code, 200, JSON.stringify(r));
    assert.strictEqual(await total(benProject), before + 100);
    assert.strictEqual(await Transaction.countDocuments({ txHash }), 1);
  });
  await check("the project page records it while the sync is importing it: raised once", async () => {
    const before = await total(benProject);
    const txHash = await transfer(Ana, Ben, 200);
    let ran = false;
    const restore = pauseAfter("distinct", async () => { ran = true; assert.strictEqual((await record(Ana, Ben, 200, benProject, txHash)).code, 200); });
    await sync();
    restore();
    assert.ok(ran, "the project page didn't run in between");
    assert.strictEqual(await total(benProject), before + 200);
    assert.strictEqual(await Transaction.countDocuments({ txHash }), 1);
  });
  await check("25 rounds of both at once, with a second send to the same project: every send counts once", async () => {
    const before = await total(benProject);
    for (let i = 0; i < 25; i++) {
      const [a, b] = [await transfer(Cal, Ben, 10), await transfer(Dee, Ben, 1)];
      const results = await Promise.all([record(Cal, Ben, 10, benProject, a), record(Dee, Ben, 1, benProject, b), sync(), record(Cal, Ben, 10, benProject, a)]);
      assert.ok(results.every((r) => r.code === 200), JSON.stringify(results.map((r) => r.code)));
    }
    assert.strictEqual(await total(benProject), before + 25 * 11);
    await totalsMatch();
  });
  await check("a send recorded while its student's limit is being read counts once, with or without its hash reported", async () => {
    const Hold = require("../models/InvestmentHold");
    const { Eli } = P;
    let expected = 0;
    for (const [amount, reported] of [[6000, true], [3000, false]]) {
      const r = await reserve(Eli, Ben, amount, { confirmRepeat: true });
      assert.strictEqual(r.status, "ok", JSON.stringify(r));
      const txHash = await transfer(Eli, Ben, amount);
      const report = () => submitted(Eli, Ben, amount, txHash, { id: r.id, project: benProject });
      if (reported) await report();
      // Between the read of the holds and the read of the ledger.
      const find = Hold.find;
      let ran = false;
      Hold.find = function (...args) {
        Hold.find = find;
        const query = find.apply(this, args);
        return { lean: async () => {
          const holds = await query.lean();
          if (!reported) await report();
          ran = (await record(Eli, Ben, amount, benProject, txHash)).code === 200;
          return holds;
        } };
      };
      expected += amount;
      const during = await status(Eli);
      Hold.find = find;
      assert.ok(ran, "nothing was recorded in between");
      assert.strictEqual(during.invested, expected, reported ? "hash reported" : "hash not reported yet");
      assert.strictEqual((await status(Eli)).invested, expected);
    }
  });

  console.log("\nAPI: 30 students behind one address");
  await freshCritique();
  const campus = "203.0.113.7";
  let requests = 0;
  const refused = [];
  let siteRemaining;
  await check("30 students each invest their full 10,000 in ten sends, browsing throughout, and nobody is blocked", async () => {
    const projects = Object.fromEntries((await Project.find({ projectNumber: lastProject }).lean()).map((p) => [p.authorWallet, p]));
    const student = async (me, index) => {
      const go = async (route, options) => {
        requests++;
        const r = await visit(campus, route, { ...options, headers: options || route.startsWith("/api/critique") ? await auth(me) : {} });
        if (r.code !== 200) refused.push(`${options?.method || "GET"} ${route}: ${r.code} ${JSON.stringify(r.json)}`);
        if (r.headers["ratelimit-remaining"] && !route.startsWith("/api/critique")) siteRemaining = Math.min(siteRemaining ?? Infinity, Number(r.headers["ratelimit-remaining"]));
        return r.json;
      };
      const send = (route, body) => go(route, { method: "POST", body });
      const opens = async (...routes) => { for (const route of routes) await go(route); };
      const w = me.checksum;
      const pageLoad = ["/api/admin/public/page-visibility", `/api/explorer/balance/${w}`, `/api/profiles/${w}`];
      const status = "/api/critique/status";
      const projectsPage = [...pageLoad, `/api/projects/${lastProject}`, `/api/projects/${lastProject}/${w}`, `/api/explorer/invested-24h/${w}`, status];

      await opens("/api/admin/public/page-visibility", status); // homepage
      await opens(...pageLoad, "/api/profiles", ...pageLoad, "/api/posts", "/api/profiles"); // profiles, forum
      await opens("/api/admin/public/page-visibility", "/api/admin/public/bounties", "/api/projects/leaderboard/top");
      for (let visitNo = 0; visitNo < 5; visitNo++) { // reopens the project page and looks through the tabs
        await opens(...projectsPage);
        for (const n of [1, 2, 3, 4, 5]) await opens(`/api/projects/${n}`, `/api/projects/${n}/${w}`);
        for (let i = 0; i < 2; i++) {
          const to = CLASS[(index + 1 + visitNo * 2 + i) % CLASS.length];
          const holdId = newId();
          const r = await send("/api/critique/reserve", { holdId, toWallet: to.checksum, amount: 1000 });
          assert.strictEqual(r.status, "ok", JSON.stringify(r));
          const txHash = await transfer(me, to, 1000);
          await send("/api/critique/submitted", { holdId, txHash, toWallet: to.checksum, amount: 1000, projectId: String(projects[to.wallet]._id) });
          await opens(status, status, status); // while it is confirming
          await opens(`/api/explorer/balance/${w}`, `/api/projects/${lastProject}`, `/api/explorer/invested-24h/${w}`, status);
        }
        await opens("/api/admin/public/page-visibility", "/api/explorer/transactions?limit=50", "/api/explorer/stats");
      }
      for (let minute = 0; minute < 15; minute++) await opens(status); // the forms refresh every minute
    };
    let running = true;
    etherscanUp = true;
    sends.start(500);
    const syncs = (async () => { while (running) { await sync(); await new Promise((r) => setTimeout(r, 1000)); } })();
    try { await Promise.all(CLASS.map(student)); } finally { running = false; await syncs; }
    await sends.confirmOnce();
    for (const p of CLASS) assert.ok((await fullStatus(p)).sends.every((x) => x.status === "confirmed"), `${p.name}: a send isn't confirmed`);
    assert.deepStrictEqual(refused.slice(0, 5), [], `${refused.length} requests failed`);
    for (const p of CLASS) assert.strictEqual((await status(p)).invested, 10000, p.name);
    await sync();
    for (const p of CLASS) assert.strictEqual((await status(p)).invested, 10000, `${p.name} after the sync`);
    await totalsMatch();
  });
  await check(`the site limit still has room to spare (${requests} requests made)`, async () => {
    const { SITE_MAX } = require("../lib/rateLimits");
    assert.ok(siteRemaining > SITE_MAX / 2, `${siteRemaining} of ${SITE_MAX} left`);
  });
  await check("the server tells visitors apart by Railway's X-Real-IP, and ignores what a visitor can send", async () => {
    const left = async (address, headers) => Number((await visit(address, "/api/profiles", { headers })).headers["ratelimit-remaining"]);
    const a = await left("198.51.100.1");
    assert.strictEqual(await left("198.51.100.1"), a - 1, "a second request from the same address");
    assert.strictEqual(await left("198.51.100.1", { "X-Forwarded-For": "192.0.2.9" }), a - 2, "a forged X-Forwarded-For");
    assert.strictEqual(await left("198.51.100.2"), a, "another address has its own count");
    assert.strictEqual(await left("2001:db8:1:2::5"), a);
    assert.strictEqual(await left("2001:db8:1:2:9:8:7:6"), a - 1, "the same IPv6 network");
  });

  console.log("\nAPI: the stricter limit on private routes");
  const dash = `/api/admin/dashboard/${admin.wallet}`;
  await check("the admin's own accepted requests aren't cut off", async () => {
    for (let i = 0; i < 120; i++) assert.strictEqual((await visit("198.51.100.10", `/api/admin/whitelist/${admin.wallet}`, { headers: await auth(admin) })).code, 200);
  });
  await check("after 100 refused requests an address is shut out of every private route, and only those", async () => {
    const address = "198.51.100.20";
    for (let i = 0; i < 100; i++) assert.strictEqual((await visit(address, dash)).code, 401, `request ${i + 1}`);
    assert.strictEqual((await visit(address, dash)).code, 429);
    for (const route of ["/api/admin/settings", "/API/Admin/critique/open", "/api/archive/create", `/api/projects/${benProject._id}/rotation`]) {
      assert.strictEqual((await visit(address, route, { method: "POST", body: {} })).code, 429, route);
    }
    for (const route of ["/api/feed/mine", `/api/archive/admin/${admin.wallet}/clear-status`]) assert.strictEqual((await visit(address, route)).code, 429, route);
    for (const route of ["/api/profiles", "/api/admin/public/page-visibility", "/api/archive", "/api/critique/status"]) {
      assert.strictEqual((await visit(address, route)).code, 200, route);
    }
    assert.strictEqual((await visit(address, dash, { headers: await auth(admin) })).code, 200, "the admin, signed in, at that same address");
  });
  await check("after 100 wrong signatures an address can't try more; students there who are signed in aren't affected", async () => {
    const address = "198.51.100.30";
    const guess = () => visit(address, "/api/auth/verify", { method: "POST", body: { nonce: newId(), signature: "0x00" }, headers: { Origin: ORIGIN } });
    for (let i = 0; i < 100; i++) assert.strictEqual((await guess()).code, 401);
    assert.strictEqual((await guess()).code, 429);
    assert.strictEqual((await visit(address, "/api/critique/status", { headers: await auth(Ana) })).json.signedIn, true);
  });
}

async function site({ siteDir, Transaction, Project, freshCritique, spend, sends }) {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
  http.createServer((req, res) => {
    let file = path.join(siteDir, decodeURIComponent(req.url.split("?")[0]));
    if (!file.startsWith(siteDir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(siteDir, "index.html");
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  }).listen(SITE_PORT);

  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", headless: true });

  // A page with a scripted MetaMask. `mm.mode`: approve | reject | fail.
  // mm.sign, for the sign-in message: approve | reject | ignore. mm.asked: every
  // request that opens MetaMask, in order. Starts signed in unless told not to.
  const openAs = async (p, url, viewport = { width: 390, height: 844 }, { signedIn = true, connected = true } = {}) => {
    const context = await browser.newContext({ viewport, isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    const mm = { account: p, mode: "approve", prompts: 0, dialogs: [], errors: [], blockCritique: false, blockAuth: null, sign: "approve", asked: [], messages: [], connected };
    await context.exposeFunction("__wallet", async (method, params) => {
      try {
        if (method === "eth_requestAccounts") mm.connected = true;
        if (method === "eth_requestAccounts" || method === "eth_accounts") return { result: mm.connected ? [mm.account.wallet] : [] };
        if (method === "personal_sign") {
          mm.asked.push(method);
          mm.messages.push(ethers.utils.toUtf8String(params[0]));
          if (mm.sign === "ignore") return new Promise(() => {});
          await new Promise((r) => setTimeout(r, 300));
          if (mm.sign === "reject") return { error: { code: 4001, message: "User rejected the request." } };
          return { result: await mm.account.signer.signMessage(ethers.utils.arrayify(params[0])) };
        }
        if (method === "eth_sendTransaction") {
          mm.asked.push(method);
          mm.prompts++;
          await new Promise((r) => setTimeout(r, 300));
          if (mm.mode === "reject") return { error: { code: 4001, message: "User rejected the request." } };
          if (mm.mode === "fail") return { error: { code: -32603, message: "insufficient funds for gas" } };
        }
        if (mm.chainDown && method === "eth_call") return { error: { code: -32603, message: "network down (test)" } };
        return { result: await chain.request({ method, params }) };
      } catch (err) { return { error: { code: err.code || -32603, message: err.message } }; }
    });
    if (signedIn) {
      const session = { token: await tokenOf(p), wallet: p.wallet, until: Date.now() + 11 * 36e5 };
      await context.addInitScript((value) => { if (!localStorage.getItem("critcoin.session")) localStorage.setItem("critcoin.session", value); }, JSON.stringify(session));
    }
    await context.addInitScript(() => {
      const handlers = new Set();
      window.__switchAccount = (wallet) => handlers.forEach((h) => h(wallet ? [wallet] : []));
      window.ethereum = {
        on(event, h) { if (event === "accountsChanged") handlers.add(h); }, removeListener(event, h) { handlers.delete(h); },
        request: async ({ method, params = [] }) => {
          const r = await window.__wallet(method, params);
          if (r.error) throw Object.assign(new Error(r.error.message), r.error);
          return r.result;
        }
      };
    });
    const page = await context.newPage();
    page.on("dialog", (d) => { mm.dialogs.push(d.message()); d.accept().catch(() => {}); });
    page.on("pageerror", (e) => mm.errors.push(e.message));
    await page.route(`${BUILT_API}/**`, async (r) => {
      const req = r.request();
      if (mm.blockCritique && req.url().includes("/api/critique/")) return r.abort();
      if (mm.blockAuth && req.url().includes("/api/auth/")) return mm.blockAuth(r);
      const res = await call(req.url().replace(BUILT_API, API), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
      return r.fulfill({ status: res.status, headers: res.headers, body: await res.text() }).catch(() => {});
    });
    await page.goto(SITE + url);
    return { page, mm, context };
  };
  const expectText = (page, text) => page.getByText(text).first().waitFor({ timeout: 15000 });
  const homeSend = async (page, to, amount) => {
    await page.fill('input[name="amount"]', String(amount));
    await page.fill('input[name="to"]', to.checksum);
    await page.click('input[type="submit"]');
  };
  const card = (page, p) => page.locator("div", { has: page.locator(`h4:text-is("${p.name} P${lastProject}")`) }).filter({ has: page.locator('input[placeholder="Amount"]') }).last();
  const projectSend = async (page, to, amount) => {
    await card(page, to).locator('input[placeholder="Amount"]').fill(String(amount));
    await card(page, to).getByRole("button", { name: "Send CritCoin" }).click();
  };
  const noSidewaysScroll = async (page) => {
    const [doc, inner] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(doc <= inner, `page is ${doc}px wide in a ${inner}px window`);
  };
  const onChain = async (from) => (await chain.request({ method: "eth_getLogs", params: [{ fromBlock: "0x0", address: TOKEN, topics: [iface.getEventTopic("Transfer"), ethers.utils.hexZeroPad(from.wallet, 32)] }] })).length;
  const { Ana, Ben, Cal, Dee, Eli, Fay, Gus, Hal } = P;
  const until = async (fn, what) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`timed out: ${what}`); };

  console.log("\nSITE: send forms at phone width (390px)");
  await freshCritique();

  if (runs("phone")) await require("./verify-sign-in.parts").phone({
    P, admin, check, openAs, expectText, until, card, projectSend, homeSend, noSidewaysScroll, status, OUT, Transaction, Project, sends, tokenOf,
    project: () => lastProject, setEtherscan: (up) => { etherscanUp = up; }
  });

  if (runs("home")) await check("#1 homepage: 9,000 sends, 1,001 is refused without MetaMask, 1,000 sends", async () => {
    const { page, mm, context } = await openAs(Ana, "/");
    await expectText(page, /0 invested this critique,\s*10,000 left/);
    await homeSend(page, Ben, 9000);
    await expectText(page, /9,000 invested this critique,\s*1,000 left/);
    await homeSend(page, Cal, 1001);
    await expectText(page, "That's more than you have left. You can invest up to 1,000 more CritCoin this critique.");
    assert.strictEqual(mm.prompts, 1, "MetaMask opened for a refused send");
    await noSidewaysScroll(page);
    await page.locator("form").scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, "homepage-over.png") });
    await homeSend(page, Cal, 1000);
    await expectText(page, /10,000 invested this critique,\s*0 left/);
    assert.strictEqual(mm.prompts, 2);
    assert.deepStrictEqual(mm.errors, []);
    await context.close();
  });
  if (runs("projects")) await check("#2 6,000 on the homepage leaves 4,000 on the project page", async () => {
    const home = await openAs(Dee, "/");
    await home.page.fill('input[name="amount"]', "1");
    await homeSend(home.page, Ben, 6000);
    await expectText(home.page, /6,000 invested this critique,\s*4,000 left/);
    await home.context.close();

    const { page, mm, context } = await openAs(Dee, "/projects");
    await card(page, Cal).getByText(/6,000 invested this critique,\s*4,000 left/).waitFor({ timeout: 15000 });
    assert.strictEqual(await page.getByText("in the last 24 hours").count(), 0, "24-hour counter still showing");
    await projectSend(page, Cal, 4001);
    await card(page, Cal).getByText("You can invest up to 4,000 more CritCoin this critique.").waitFor({ timeout: 15000 });
    assert.strictEqual(mm.prompts, 0);
    await noSidewaysScroll(page);
    await card(page, Cal).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, "projects-over.png") });
    await projectSend(page, Cal, 4000);
    await card(page, Cal).getByText(/10,000 invested this critique,\s*0 left/).waitFor({ timeout: 15000 });
    await until(() => Transaction.exists({ fromWallet: Dee.wallet, toWallet: Cal.wallet, amount: 4000 }), "project send recorded");
    assert.deepStrictEqual(mm.errors, []);
    await context.close();
  });
  for (const [where, p] of [["homepage", Eli], ["project page", Fay]]) {
    if (!runs(where === "homepage" ? "home" : "projects")) continue;
    await check(`#4 ${where}: a double click sends once; cancelled and failed sends use nothing`, async () => {
      const isHome = where === "homepage";
      const { page, mm, context } = await openAs(p, isHome ? "/" : "/projects");
      await expectText(page, /10,000 left/);
      const send = (to, amount) => (isHome ? homeSend(page, to, amount) : projectSend(page, to, amount));
      for (const mode of ["reject", "fail"]) {
        mm.mode = mode;
        await send(Ben, mode === "reject" ? 2000 : 2100);
        await until(() => mm.prompts === (mode === "reject" ? 1 : 2), "MetaMask to open");
        await until(async () => (await status(p)).remaining === 10000, "amount to be freed");
        await expectText(page, /0 invested this critique,\s*10,000 left/);
      }
      mm.mode = "approve";
      const before = await onChain(p);
      if (isHome) { await page.fill('input[name="amount"]', "1500"); await page.fill('input[name="to"]', Cal.checksum); }
      else await card(page, Cal).locator('input[placeholder="Amount"]').fill("1500");
      const button = isHome ? page.locator('input[type="submit"]') : card(page, Cal).getByRole("button", { name: "Send CritCoin" });
      // Two clicks in the same tick: faster than any re-render could disable it.
      await button.evaluate((b) => { b.click(); b.click(); });
      await expectText(page, /1,500 invested this critique/);
      await page.waitForTimeout(1500);
      assert.strictEqual(mm.prompts, 3);
      assert.strictEqual(await onChain(p), before + 1);
      await context.close();
    });
    await check(`#5 ${where}: repeating a send asks first`, async () => {
      const isHome = where === "homepage";
      const { page, mm, context } = await openAs(p, isHome ? "/" : "/projects");
      await expectText(page, /1,500 invested/);
      const send = () => (isHome ? homeSend(page, Cal, 1500) : projectSend(page, Cal, 1500));
      await send();
      await expectText(page, /You already sent 1,500 CritCoin to .* in the last 5 minutes/);
      await page.getByRole("alertdialog").scrollIntoViewIfNeeded();
      await noSidewaysScroll(page);
      await page.screenshot({ path: path.join(OUT, `${isHome ? "homepage" : "projects"}-repeat.png`) });
      await page.getByRole("button", { name: "Don't send" }).click();
      await page.getByRole("alertdialog").waitFor({ state: "detached" });
      assert.strictEqual(mm.prompts, 0);
      await send();
      await page.getByRole("button", { name: "Send again" }).click();
      await expectText(page, /3,000 invested/);
      assert.strictEqual(mm.prompts, 1);
      await context.close();
    });
    await check(`${where}: if the limit can't be checked MetaMask stays shut, and Retry works`, async () => {
      const isHome = where === "homepage";
      const { page, mm, context } = await openAs(p, isHome ? "/" : "/projects");
      await expectText(page, /3,000 invested/);
      mm.blockCritique = true;
      await (isHome ? homeSend(page, Gus, 200) : projectSend(page, Gus, 200));
      await expectText(page, "Couldn't check your critique limit, so nothing was sent.");
      assert.strictEqual(mm.prompts, 0);
      await page.getByRole("alert").first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(OUT, `${isHome ? "homepage" : "projects"}-unavailable.png`) });
      mm.blockCritique = false;
      await page.getByRole("alert").getByRole("button", { name: "Retry" }).click();
      await expectText(page, /3,200 invested/);
      assert.strictEqual(mm.prompts, 1);
      await context.close();
    });
  }
  if (runs("home")) await check("nobody signed in is asked to connect, and a failed read never shows as 0 CritCoin or no profile", async () => {
    const { page, mm, context } = await openAs(Gus, "/");
    const asks = async () => await page.getByText("Connect Wallet").count();
    await expectText(page, "in your wallet");
    assert.strictEqual(await asks(), 0);
    for (const url of ["/forum", "/prediction", "/projects", "/bounties", "/profiles"]) {
      await page.goto(SITE + url);
      await expectText(page, /Gus — [1-9][\d,]+ CritCoin/);
      assert.strictEqual(await asks(), 0, url);
      assert.strictEqual(await page.getByText("Create a profile").count(), 0, url);
    }

    const down = (route) => route.abort();
    const reads = [`${BUILT_API}/api/explorer/balance/**`, `${BUILT_API}/api/profiles/0x*`, `${BUILT_API}/api/projects/*/0x*`];
    for (const url of ["/forum", "/prediction", "/projects", "/bounties", "/profiles"]) {
      for (const r of reads) await page.route(r, down);
      await page.goto(SITE + url);
      await expectText(page, /couldn't read your balance/);
      await expectText(page, "Couldn't load your profile");
      const text = await page.evaluate(() => document.querySelector("main").innerText);
      assert.ok(!/(^|[^\d,])0 CritCoin/.test(text.split("Your submission")[0]) && !/create (a|your) profile/i.test(text), `${url}: ${text.slice(0, 300)}`);
      await noSidewaysScroll(page);
      await page.screenshot({ path: path.join(OUT, `down-${url.slice(1)}.png`) });
      for (const r of reads) await page.unroute(r, down);
      while (await page.getByRole("button", { name: "Retry" }).count()) {
        await page.getByRole("button", { name: "Retry" }).first().click();
        await page.waitForTimeout(400);
      }
      await expectText(page, /Gus — [1-9][\d,]+ CritCoin/);
    }

    // Home reads the blockchain itself.
    mm.chainDown = true;
    await page.goto(SITE + "/");
    await expectText(page, "Couldn't read your balance from the blockchain");
    await page.screenshot({ path: path.join(OUT, "down-home.png") });
    mm.chainDown = false;
    await page.getByRole("button", { name: "Retry" }).click({ timeout: 1000 }).catch(() => {}); // it also retries by itself
    await expectText(page, "in your wallet");
    mm.chainDown = true;
    await expectText(page, "this balance may be out of date");
    assert.strictEqual(mm.prompts, 0);
    await context.close();
  });
  if (runs("home")) await check("without MetaMask, a phone is offered the same page in the MetaMask app, and a computer is told what's needed", async () => {
    const iPhone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: iPhone });
    const computer = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const pass = async (r) => {
      const res = await call(r.request().url().replace(BUILT_API, API), { headers: r.request().headers() });
      return r.fulfill({ status: res.status, headers: res.headers, body: await res.text() }).catch(() => {});
    };
    for (const context of [phone, computer]) await context.route(`${BUILT_API}/**`, pass);
    const host = new URL(SITE).host;
    for (const url of ["/", "/profiles", "/projects?a=1#b", "/forum", "/feed", "/bounties", "/prediction", "/admin"]) {
      const [p, c] = await Promise.all([phone.newPage(), computer.newPage()]);
      await Promise.all([p.goto(SITE + url), c.goto(SITE + url)]);
      const open = p.getByRole("link", { name: "Open in MetaMask" });
      const get = c.getByRole("link", { name: "Get MetaMask" });
      await Promise.all([open.waitFor({ timeout: 15000 }), get.waitFor({ timeout: 15000 })]);
      assert.strictEqual(await open.getAttribute("href"), `https://link.metamask.io/dapp/${host}${url}`);
      assert.strictEqual(await get.getAttribute("href"), "https://metamask.io/download");
      for (const page of [p, c]) {
        assert.strictEqual(await page.getByRole("button", { name: /Connect Wallet/ }).count(), 0, url);
        await noSidewaysScroll(page);
      }
      if (url === "/projects?a=1#b" || url === "/feed") {
        await p.screenshot({ path: path.join(OUT, `no-metamask-phone-${url.slice(1, 5)}.png`) });
        await c.screenshot({ path: path.join(OUT, `no-metamask-computer-${url.slice(1, 5)}.png`) });
      }
      await Promise.all([p.close(), c.close()]);
    }
    // MetaMask's own phone browser can add the wallet after the page has loaded.
    const late = await phone.newPage();
    await late.goto(SITE + "/forum");
    await late.getByRole("link", { name: "Open in MetaMask" }).waitFor({ timeout: 15000 });
    await late.evaluate(() => {
      window.ethereum = { on() {}, removeListener() {}, request: async () => [] };
      window.dispatchEvent(new Event("ethereum#initialized"));
    });
    await late.getByRole("button", { name: "Connect Wallet" }).waitFor({ timeout: 15000 });
    assert.strictEqual(await late.getByText("Open in MetaMask").count(), 0);
    await phone.close(); await computer.close();
  });
  if (runs("home")) await check("the Feed says when it couldn't load, whether refused or never answered, and Retry loads it", async () => {
    const { page, mm, context } = await openAs(Gus, "/leaderboard");
    const feed = (url) => url.pathname.startsWith("/api/feed");
    const down = (r) => r.abort();
    const silent = () => {};
    for (const how of [down, silent]) {
      await page.route(feed, how);
      await page.goto(SITE + "/feed");
      await page.getByText("Couldn't load the Feed").waitFor({ timeout: 25000 });
      await page.getByText("Couldn't load your posts and today's count").waitFor({ timeout: 25000 });
      assert.strictEqual(await page.getByText("Loading…").count(), 0);
      await page.getByRole("button", { name: /My posts/ }).click();
      await expectText(page, "Your posts couldn't be loaded");
      await page.getByRole("button", { name: "Everyone" }).click();
      await noSidewaysScroll(page);
      await page.screenshot({ path: path.join(OUT, "down-feed.png"), fullPage: true });
      await page.unroute(feed, how);
      await page.getByRole("button", { name: "Retry" }).last().click();
      await expectText(page, "No posts yet");
      await page.getByRole("button", { name: "Retry" }).click();
      await expectText(page, /posts? (this run|in total)/);
      assert.strictEqual(await page.getByRole("button", { name: "Retry" }).count(), 0);
    }
    assert.deepStrictEqual(mm.asked, [], "a signed-in student was asked to sign again");
    await context.close();
  });
  if (runs("home")) await check("a hash that couldn't be reported is delivered when the student comes back", async () => {
    const { page, mm, context } = await openAs(Hal, "/");
    await expectText(page, /10,000 left/);
    await page.route(`${BUILT_API}/api/critique/submitted`, (r) => r.abort());
    await homeSend(page, Ben, 2500);
    await until(() => mm.prompts === 1, "MetaMask");
    await page.waitForTimeout(1000);
    await page.unroute(`${BUILT_API}/api/critique/submitted`);
    await page.reload();
    await until(async () => { const s = await status(Hal); return s.invested === 2500 && s.unconfirmed === 0; }, "report");
    await context.close();
  });
  if (runs("projects")) await check("Projects opens on the critique's project, and the others say why they take no sends", async () => {
    await freshCritique();
    const n = lastProject;
    const other = (n % 5) + 1;
    const { page, mm, context } = await openAs(Hal, "/projects");
    await card(page, Cal).waitFor({ timeout: 15000 });
    assert.strictEqual(await page.locator('.picker [aria-pressed="true"]').getAttribute("aria-label"), `Project ${n}`);
    assert.strictEqual(await page.getByText("right now").count(), 0);
    await page.getByRole("button", { name: `Project ${other}`, exact: true }).click();
    await expectText(page, `You can't send CritCoin to Project ${other} right now.`);
    await page.getByText(`Closed to sends: this critique is for Project ${n}.`).first().waitFor();
    assert.strictEqual(await page.locator('input[placeholder="Amount"]').count(), 0);
    await noSidewaysScroll(page);
    await page.screenshot({ path: path.join(OUT, "projects-closed.png"), fullPage: true });
    await page.getByRole("button", { name: `Go to Project ${n}` }).click();
    await card(page, Cal).waitFor({ timeout: 15000 });

    // A page that doesn't know yet that the critique moved on: the server stops it.
    await page.locator('input[placeholder="Amount"]').first().waitFor();
    await freshCritique();
    lastProject = n;
    await projectSend(page, Cal, 100);
    lastProject = (n % 5) + 1;
    await expectText(page, `this critique is for Project ${lastProject}`);
    assert.strictEqual(mm.prompts, 0, "MetaMask opened for the wrong project");
    assert.deepStrictEqual(mm.errors, []);
    await context.close();
  });
  if (runs("projects")) await check("editing the words of a submission keeps its picture and rotation", async () => {
    await Project.updateOne({ authorWallet: Hal.wallet, projectNumber: lastProject }, { rotation: 90 });
    const before = await Project.findOne({ authorWallet: Hal.wallet, projectNumber: lastProject }).lean();
    const { page, mm, context } = await openAs(Hal, "/projects");
    await page.getByRole("button", { name: "Edit Submission" }).click();
    await page.fill('textarea[name="description"]', "Ink on paper");
    await page.getByRole("button", { name: "Update Project" }).click();
    await page.getByRole("button", { name: "Edit Submission" }).waitFor({ timeout: 15000 });
    const after = await Project.findOne({ _id: before._id }).lean();
    assert.deepStrictEqual([after.image, after.rotation, after.title, after.description], [before.image, 90, before.title, "Ink on paper"]);
    assert.deepStrictEqual(mm.dialogs, []);
    await Project.deleteOne({ _id: before._id });
    const none = await call(`${API}/api/projects`, { method: "POST", headers: { ...await auth(Hal), "Content-Type": "application/x-www-form-urlencoded" }, body: `projectNumber=${lastProject}&title=No+picture` });
    assert.strictEqual(none.status, 400, "a new submission still needs one");
    await Project.create(before);
    await context.close();
  });
  if (runs("projects")) await check("switching MetaMask to another account stops the send", async () => {
    const { page, mm, context } = await openAs(Hal, "/projects");
    await expectText(page, /invested this critique/);
    mm.account = Gus;
    await projectSend(page, Cal, 100);
    await expectText(page, "MetaMask has switched to a different account.");
    assert.strictEqual(mm.prompts, 0);
    await context.close();
  });
  if (runs("admin")) await check("#6 the admin wallet sends 50,000 during a critique, even with the limit check down", async () => {
    const { page, mm, context } = await openAs(admin, "/");
    mm.blockCritique = true;
    await page.locator('input[name="amount"]').waitFor();
    const before = await onChain(admin);
    await homeSend(page, Ben, 50000);
    await until(async () => await onChain(admin) === before + 1, "admin transfer");
    await context.close();
  });

  if (runs("admin")) {
  console.log("\nSITE: Admin");
  await check("End critique, open one from the deploy screen, top up, and see the flag", async () => {
    await spend(Ana, Ben, 9000);
    await spend(Ana, Cal, 1000);
    await transfer(Ana, Gus, 2500); // straight from MetaMask, already at 10,000
    await sync();
    const { page, mm, context } = await openAs(admin, "/admin", { width: 1366, height: 900 });
    await expectText(page, /Critique open: Project \d/);
    await expectText(page, /is 2,500 over in the Project/);
    await page.screenshot({ path: path.join(OUT, "admin-open.png") });
    await page.getByRole("button", { name: "End critique" }).click();
    await expectText(page, "No critique open");

    await page.getByRole("button", { name: "Open a critique" }).click();
    const deploy = page.getByRole("button", { name: "🚀 Deploy", exact: true });
    await expectText(page, "Choose which critique it's for.");
    await page.getByRole("button", { name: "Select none" }).click();
    const tick = () => page.locator("tr", { hasText: "Jo" }).locator('input[type="checkbox"]').first().check();
    await tick();
    assert.ok(await deploy.isDisabled(), "deploy allowed before a critique was chosen");
    const select = page.locator("select").first();
    await select.selectOption("1");
    await select.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, "admin-deploy.png") });
    await deploy.click();
    await expectText(page, "Critique open: Project 1");
    lastProject = 1;
    await expectText(page, /Synced: \d+ transfer/);
    assert.ok(mm.dialogs.some((d) => d.includes("This opens the Project 1 critique")));
    const openedAt = (await dashboard()).critique.openedAt;

    assert.strictEqual(await select.inputValue(), "1");
    await page.getByRole("button", { name: "Select none" }).click();
    await tick();
    await deploy.click();
    await until(() => mm.dialogs.some((d) => d.includes("Nobody's limit is reset")), "top-up confirmation");
    await until(() => mm.prompts === 2, "top-up transfer");
    await expectText(page, /Synced: 1 transfer/);
    assert.strictEqual((await dashboard()).critique.openedAt, openedAt);
    assert.deepStrictEqual(mm.errors, []);
    await context.close();
  });
  await check("outside a critique the project page is as before: 24-hour counter, no limit", async () => {
    await endCritique();
    const { page, mm, context } = await openAs(Ana, "/projects");
    await expectText(page, "in the last 24 hours");
    await page.getByRole("button", { name: "Project 2", exact: true }).click();
    await page.locator('input[placeholder="Amount"]').first().waitFor({ timeout: 15000 });
    await page.getByRole("button", { name: "Project 1", exact: true }).click();
    assert.strictEqual(await page.getByText("this critique").count(), 0);
    await projectSend(page, Ben, 20000);
    await until(() => Transaction.exists({ fromWallet: Ana.wallet, toWallet: Ben.wallet, amount: 20000 }), "send recorded");
    assert.strictEqual(mm.prompts, 1);
    await context.close();
  });
  }
  await browser.close();
}

main().catch((err) => { process.stdout.write(`${err.stack}\n`); process.exit(2); });
