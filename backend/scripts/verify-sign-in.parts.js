// Who may do what, and which sends are real. Two parts of
// verify-critique-limit.js, which starts the throwaway server, chain and site:
//   node scripts/verify-critique-limit.js --part access   the API
//   node scripts/verify-critique-limit.js --part phone    the site at phone width
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { ethers } = require("ethers");

// The only routes a request may write to without being signed in: signing in.
const OPEN_WRITES = ["POST /api/auth/nonce", "POST /api/auth/verify", "POST /api/auth/sign-out"];

// Every route the server has, from the routers themselves, so a new route is
// checked without anyone remembering to add it here.
function allRoutes() {
  const server = fs.readFileSync(path.join(__dirname, "../server.js"), "utf8");
  const files = Object.fromEntries([...server.matchAll(/const (\w+) = require\("(\.\/routes\/\w+)"\)/g)].map((m) => [m[1], m[2]]));
  const mounts = [...server.matchAll(/app\.use\("(\/api\/[\w-]+)", (\w+)\)/g)].map((m) => [m[1], files[m[2]]]);
  assert.strictEqual(mounts.length, Object.keys(files).length, "a router is mounted in a way this check doesn't understand");
  assert.ok(!/app\.(post|put|patch|delete)\(/.test(server), "server.js has a write route of its own");
  const routes = [];
  for (const [mount, file] of mounts) {
    for (const layer of require(path.join(__dirname, "..", file)).stack) {
      if (!layer.route) continue;
      for (const method of Object.keys(layer.route.methods)) routes.push({ method: method.toUpperCase(), path: `${mount}${layer.route.path === "/" ? "" : layer.route.path}` });
    }
  }
  return routes;
}

// Every document in the database, except who is signed in.
async function everything() {
  const out = {};
  for (const { name } of await mongoose.connection.db.listCollections().toArray()) {
    if (name === "sessions" || name === "nonces") continue;
    out[name] = await mongoose.connection.collection(name).find().sort({ _id: 1 }).toArray();
  }
  return JSON.stringify(out);
}

async function access(t) {
  const { API, SITE, P, admin, check, call, post, auth, signInAs, person, submitted, reserve, release, transfer, sync, confirmSends, fullStatus, status, fakeHash, newId, freshCritique, chain, iface, TokenArtifact } = t;
  const { Ana, Ben, Cal, Dee, Eli, Fay, Gus, Hal, Ivy, Jo } = P;
  const Project = require("../models/Project");
  const Profile = require("../models/Profiles");
  const Post = require("../models/Post");
  const Comment = require("../models/Comment");
  const FeedPost = require("../models/FeedPost");
  const Prediction = require("../models/Prediction");
  const Transaction = require("../models/Transaction");
  const Hold = require("../models/InvestmentHold");
  const PendingSend = require("../models/PendingSend");
  const Session = require("../models/Session");
  const SignInNonce = require("../models/SignInNonce");
  const SystemSettings = require("../models/SystemSettings");
  const session = require("../lib/session");

  await freshCritique();
  const n = t.project();
  const projectOf = (p) => Project.findOne({ authorWallet: p.wallet, projectNumber: n });
  const benPost = await Post.create({ authorWallet: Ben.wallet, content: "Ben's post", votes: { [Cal.wallet]: "up" }, upvotes: 1 });
  const benComment = await Comment.create({ postId: benPost._id, authorWallet: Ben.wallet, text: "Ben's comment", upvotes: [Cal.wallet], downvotes: [] });
  await FeedPost.create({ authorWallet: Ben.wallet, text: "feed-from-Ben" });
  await Prediction.create({ predictorWallet: Ben.wallet, predictedWallet: Cal.wallet, projectNumber: 3 });
  const benHold = await reserve(Ben, Cal, 700);
  assert.strictEqual(benHold.status, "ok");

  const go = async (method, route, { body, headers = {} } = {}) => {
    const res = await call(API + route, { method, headers: { ...(body && { "Content-Type": "application/json" }), ...headers }, body: body && JSON.stringify(body) });
    return { code: res.status, text: await res.text() };
  };
  // Real ids, so a route that let the request through would really do something.
  const benProject = await projectOf(Ben);
  const fill = (route) => route.replace(":commentId", benComment._id).replace(/projects\/:id/, `projects/${benProject._id}`).replace(":postId", benPost._id)
    .replace(":adminWallet", admin.wallet).replace(/:wallet|:address/, Ben.wallet).replace(":projectNumber", n).replace(":filename", "none.jpg").replace(":archiveId", newId().slice(0, 24)).replace(/:\w+/g, String(benProject._id));
  const timestamp = Date.now();
  const adminMessage = JSON.stringify({ timestamp, action: "admin", wallet: admin.wallet });
  // Every way a request used to be able to say who it was, plus enough of each
  // route's own fields to get past its other checks.
  const claims = (who) => ({
    wallet: who.checksum, authorWallet: who.checksum, voterWallet: who.checksum, predictorWallet: who.checksum, fromWallet: who.checksum,
    toWallet: Cal.checksum, predictedWallet: Dee.checksum, amount: 5, txHash: fakeHash(), holdId: benHold.id, projectId: String(benProject._id),
    projectNumber: 4, postId: String(benPost._id), type: "down", voteType: "downvote", content: "x", text: "x", title: "x", description: "x", name: "x",
    birthday: "2001-01-01", starSign: "Leo", rotation: 90, hide: true, archive: true, key: "predictionEnabled3", value: false, page: "feed", visible: false,
    project: 5, since: new Date(0).toISOString(), note: "x", label: "x", reward: 5, confirmed: true, nonce: newId(), signature: "0x00"
  });

  const routes = allRoutes();
  const writes = routes.filter((r) => r.method !== "GET" && !OPEN_WRITES.includes(`${r.method} ${r.path}`));
  const adminReads = routes.filter((r) => r.method === "GET" && r.path.includes(":adminWallet"));
  console.log(`\nAPI: who may write (${writes.length} write routes, ${adminReads.length} admin reads)`);

  await check("#1 every write route refuses a request that only claims a wallet, or shows a bad or expired token", async () => {
    assert.ok(writes.length >= 45, `only ${writes.length} write routes found`);
    const expired = await signInAs(Ben);
    await Session.updateOne({ wallet: Ben.wallet, tokenHash: require("crypto").createHash("sha256").update(expired).digest("hex") }, { expiresAt: new Date(Date.now() - 1000) });
    const ended = await signInAs(Ben);
    assert.strictEqual((await go("POST", "/api/auth/sign-out", { headers: { Authorization: `Bearer ${ended}` } })).code, 200);
    const before = await everything();
    for (const r of writes) {
      const attempts = [
        { body: claims(Ben) },
        { body: { ...claims(admin), adminWallet: admin.checksum }, headers: { "X-Wallet": admin.wallet } },
        { body: claims(Ben), headers: { Authorization: `Bearer ${"0".repeat(64)}` } },
        { body: claims(Ben), headers: { Authorization: `Bearer ${Ben.wallet}` } },
        { body: claims(Ben), headers: { Authorization: `Bearer ${expired}` } },
        { body: claims(Ben), headers: { Authorization: `Bearer ${ended}` } }
      ];
      for (const [i, a] of attempts.entries()) assert.strictEqual((await go(r.method, fill(r.path), a)).code, 401, `${r.method} ${r.path}, attempt ${i + 1}`);
    }
    for (const gone of ["/api/projects/send-coin", "/api/profiles/archive"]) assert.strictEqual((await go("POST", gone, { body: { ...claims(Ben), adminWallet: admin.wallet } })).code, 404, gone);
    assert.ok(before === await everything(), "something in the database changed");
  });
  await check("#1 signed in as Ana, nothing can be done as Ben", async () => {
    const before = await everything();
    const headers = await auth(Ana);
    const student = writes.filter((r) => !/^\/api\/(admin|archive|explorer)/.test(r.path));
    assert.ok(student.length >= 14, `only ${student.length} student routes`);
    for (const r of student) {
      const res = await go(r.method, fill(r.path), { headers, body: claims(Ben) });
      assert.strictEqual(res.code, 403, `${r.method} ${r.path}: ${res.code} ${res.text.slice(0, 100)}`);
    }
    // The same without naming Ben: his things are still his.
    const { wallet, authorWallet, voterWallet, predictorWallet, fromWallet, ...unnamed } = claims(Ben);
    for (const [method, route, code] of [["DELETE", `/api/comments/${benComment._id}`, 403], ["POST", `/api/projects/${benProject._id}/rotation`, 403], ["POST", "/api/critique/release", 404], ["POST", "/api/critique/submitted", 404]]) {
      assert.strictEqual((await go(method, route, { headers, body: unnamed })).code, code, route);
    }
    assert.ok(before === await everything(), "something in the database changed");
  });
  await check("signed in as herself, Ana's own actions work and are stored under her wallet", async () => {
    const ok = async (r) => { assert.ok(r.code < 300, JSON.stringify(r)); return r; };
    const made = await ok(await post("/api/posts", { content: "Ana's post" }, Ana));
    assert.strictEqual((await Post.findById(made._id)).authorWallet, Ana.wallet);
    assert.strictEqual((await ok(await post("/api/posts/vote", { postId: benPost._id, type: "up" }, Ana))).myVote, "up");
    const comment = await ok(await post("/api/comments", { postId: benPost._id, text: "hi" }, Ana));
    assert.strictEqual((await Comment.findById(comment._id)).authorWallet, Ana.wallet);
    assert.strictEqual((await ok(await post(`/api/comments/${benComment._id}/vote`, { voteType: "upvote" }, Ana))).upvotes, 2);
    assert.strictEqual((await ok(await post(`/api/comments/${benComment._id}/unvote`, {}, Ana))).upvotes, 1);
    assert.strictEqual((await go("DELETE", `/api/comments/${comment._id}`, { headers: await auth(Ana), body: {} })).code, 200);
    await ok(await post("/api/predictions", { predictedWallet: Ben.wallet, projectNumber: 3 }, Ana));
    assert.strictEqual((await post("/api/predictions", { predictedWallet: Ben.wallet, projectNumber: 4 }, admin)).code, 403, "the instructor predicts");
    assert.strictEqual((await post("/api/predictions", { predictedWallet: admin.wallet, projectNumber: 4 }, Ana)).code, 400, "the instructor is picked");
    await ok(await post("/api/profiles/update", { name: "Ana", starSign: "Leo" }, Ana));
    await ok(await post(`/api/projects/${(await projectOf(Ana))._id}/rotation`, { rotation: 90 }, Ana));
    await ok(await post(`/api/projects/${benProject._id}/rotation`, { rotation: 0 }, admin));
    await ok(await post("/api/feed", { text: "feed-from-Ana" }, Ana));
    assert.strictEqual((await FeedPost.findOne({ text: "feed-from-Ana" })).authorWallet, Ana.wallet);
  });

  const { requireAdmin } = session;
  await check("#2 every admin route refuses unsigned requests, old-style signatures and signed-in students", async () => {
    const before = await everything();
    const student = await auth(Ana);
    const signature = await admin.signer.signMessage(adminMessage); // what the site accepted until now
    const adminRoutes = [...writes.filter((r) => /^\/api\/(admin|archive|explorer)/.test(r.path)), ...adminReads, { method: "GET", path: "/api/archive/preview" }];
    assert.ok(adminRoutes.length >= 45, `only ${adminRoutes.length} admin routes`);
    for (const r of adminRoutes) {
      const old = r.method === "GET" ? { headers: {} } : { body: { ...claims(admin), adminWallet: admin.wallet, message: adminMessage, signature } };
      const query = r.method === "GET" ? `?message=${encodeURIComponent(adminMessage)}&signature=${signature}` : "";
      assert.strictEqual((await go(r.method, fill(r.path) + query, old)).code, 401, `unsigned: ${r.method} ${r.path}`);
      assert.strictEqual((await go(r.method, fill(r.path) + query, { ...old, headers: student })).code, 403, `as a student: ${r.method} ${r.path}`);
    }
    assert.ok(before === await everything(), "something in the database changed");
  });
  await check("#2 in development too: there is no unsigned way in", async () => {
    process.env.NODE_ENV = "development";
    try {
      const before = await everything();
      for (const r of [...writes, ...adminReads]) assert.strictEqual((await go(r.method, fill(r.path), r.method === "GET" ? {} : { body: { ...claims(admin), adminWallet: admin.wallet } })).code, 401, `${r.method} ${r.path}`);
      assert.ok(before === await everything(), "something in the database changed");
    } finally { process.env.NODE_ENV = "production"; }
  });
  await check("#2 if the check itself fails, access is refused", async () => {
    const before = await everything();
    const headers = await auth(admin);
    const find = Session.findOne;
    Session.findOne = () => { throw new Error("database down (test)"); };
    try {
      for (const r of [...writes, ...adminReads]) assert.strictEqual((await go(r.method, fill(r.path), { headers, ...(r.method !== "GET" && { body: claims(admin) }) })).code, 503, `${r.method} ${r.path}`);
    } finally { Session.findOne = find; }
    const was = process.env.ADMIN_WALLET;
    for (const bad of ["", "not a wallet"]) {
      process.env.ADMIN_WALLET = bad;
      try { assert.strictEqual((await go("POST", "/api/admin/profiles/archive", { headers, body: { wallet: Ben.wallet, archive: true } })).code, 403, `ADMIN_WALLET="${bad}"`); }
      finally { process.env.ADMIN_WALLET = was; }
    }
    assert.ok(before === await everything(), "something in the database changed");
    let answered; requireAdmin({}, { status: (code) => ({ json: () => { answered = code; } }) }, () => { answered = "let in"; });
    assert.strictEqual(answered, 401, "a request that skipped the sign-in check");
  });

  console.log("\nAPI: signing in");
  const ask = async (route, body, origin = SITE) => {
    const res = await call(`${API}/api/auth/${route}`, { method: "POST", headers: { "Content-Type": "application/json", ...(origin && { Origin: origin }) }, body: JSON.stringify(body) });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = {}; }
    return { code: res.status, ...json };
  };
  await check("the message is in plain words, names this site and this wallet, and moves nothing", async () => {
    const { message } = await ask("nonce", { wallet: Ana.wallet });
    const { host } = new URL(SITE);
    assert.ok(message.startsWith(`${host} wants you to sign in with your Ethereum account:\n${Ana.checksum}\n\nSign in to CritCoin. This is free. It costs no gas and moves no CritCoin or ETH. You stay signed in for about 12 hours.\n\nURI: ${SITE}\n`), message);
  });
  await check("a signature works once, for its own wallet, on this site, for 10 minutes", async () => {
    const sign = async (signer = Ana.signer) => { const { nonce, message } = await ask("nonce", { wallet: Ana.checksum }); return { nonce, signature: await signer.signMessage(message) }; };
    const good = await sign();
    const both = await Promise.all([ask("verify", good), ask("verify", good), ask("verify", good)]);
    assert.deepStrictEqual(both.map((r) => r.code).sort(), [200, 401, 401], "used three times at once");
    assert.strictEqual((await ask("verify", good)).code, 401, "used again");
    assert.strictEqual((await ask("verify", await sign(Ben.signer))).code, 401, "signed by someone else");
    assert.strictEqual((await ask("verify", await sign(), "https://critcoin.art")).code, 401, "asked for on another site");
    const old = await sign();
    await SignInNonce.updateOne({ nonce: old.nonce }, { expiresAt: new Date(Date.now() - 1000) });
    assert.strictEqual((await ask("verify", old)).code, 401, "too old");
    for (const origin of ["https://critcoin.example", null]) assert.notStrictEqual((await ask("nonce", { wallet: Ana.wallet }, origin)).code, 200, `asked from ${origin}`);
    const other = "critcoin.example wants you to sign in"; // any other message it has signed
    const { nonce } = await ask("nonce", { wallet: Ana.wallet });
    assert.strictEqual((await ask("verify", { nonce, signature: await Ana.signer.signMessage(other) })).code, 401);
  });
  await check("a sign-in lasts 12 hours, and the token itself isn't stored", async () => {
    const token = await signInAs(Jo);
    const row = await Session.findOne({ wallet: Jo.wallet }).sort({ createdAt: -1 }).lean();
    assert.ok(Math.abs(row.expiresAt - row.createdAt - 12 * 36e5) < 5000);
    assert.ok(!JSON.stringify(row).includes(token));
  });
  await check("removing a student from the roster stops their posts at once, even while signed in", async () => {
    const Whitelist = require("../models/Whitelist");
    assert.strictEqual((await post("/api/posts", { content: "before" }, Jo)).code, 201);
    await Whitelist.deleteOne({ wallet: Jo.wallet });
    for (const [route, body] of [["/api/posts", { content: "after" }], ["/api/comments", { postId: benPost._id, text: "x" }], ["/api/feed", { text: "x" }]]) assert.strictEqual((await post(route, body, Jo)).code, 403, route);
    await Whitelist.create({ wallet: Jo.wallet, addedBy: "test" });
  });

  console.log("\nAPI: investments must have happened");
  const ledger = async () => JSON.stringify([await Transaction.find().sort({ _id: 1 }).lean(), await Project.find().sort({ _id: 1 }).select("totalReceived").lean()]);
  const sendState = async (p, txHash) => (await fullStatus(p)).sends.find((s) => s.txHash === txHash);
  await check("#3 a made-up hash, or a real one with a wrong sender, recipient, amount, project or token, counts for nothing", async () => {
    await sync();
    const TOKEN = require("../sepolia.json").address;
    // The same contract somewhere else: a token anyone could make.
    const [deployer] = await chain.request({ method: "eth_accounts" });
    const deployed = await chain.request({ method: "eth_sendTransaction", params: [{ from: deployer, data: TokenArtifact.bytecode, gas: "0x300000" }] });
    const { contractAddress } = await chain.request({ method: "eth_getTransactionReceipt", params: [deployed] });
    assert.notStrictEqual(contractAddress.toLowerCase(), TOKEN.toLowerCase());
    await chain.request({ method: "hardhat_setCode", params: [contractAddress, await chain.request({ method: "eth_getCode", params: [TOKEN, "latest"] })] });
    await chain.request({ method: "hardhat_setStorageAt", params: [contractAddress, ethers.utils.keccak256(ethers.utils.defaultAbiCoder.encode(["address", "uint256"], [Eli.wallet, 4])), ethers.utils.hexZeroPad("0x0f4240", 32)] });
    const fakeToken = await chain.request({ method: "eth_sendTransaction", params: [{ from: Eli.wallet, to: contractAddress, data: iface.encodeFunctionData("transfer", [Ben.wallet, 50]) }] });

    const before = await ledger();
    const real = await transfer(Eli, Ben, 40); // on chain, not imported yet
    const cal = await projectOf(Cal);
    const lies = [
      ["made up", Eli, Ben, 40, fakeHash(), benProject, "confirming"],
      ["another token", Eli, Ben, 50, fakeToken, benProject, "confirming"],
      ["someone else's send", Gus, Ben, 40, real, benProject, "refused"],
      ["wrong recipient", Eli, Cal, 40, real, cal, "refused"],
      ["wrong amount", Eli, Ben, 4000, real, benProject, "refused"],
      ["wrong project", Eli, Ben, 40, real, cal, "refused"]
    ];
    for (const [what, from, to, amount, hash, project, expected] of lies) {
      await PendingSend.deleteMany({ fromWallet: from.wallet });
      assert.strictEqual((await submitted(from, to, amount, hash, { project })).code, 200, what);
      await confirmSends();
      assert.strictEqual((await sendState(from, hash)).status, expected, what);
      assert.ok(before === await ledger(), `${what}: a balance or total changed`);
    }
    for (const bad of [undefined, "", "0x1", 5, { $ne: 1 }]) assert.strictEqual((await submitted(Eli, Ben, 40, bad, { project: benProject })).code, 400, String(bad));
    assert.ok(before === await ledger());
    // The real one, told truthfully: once.
    await PendingSend.deleteMany({ fromWallet: Eli.wallet });
    await submitted(Eli, Ben, 40, real, { project: benProject });
    await confirmSends();
    assert.strictEqual((await sendState(Eli, real)).status, "confirmed");
    const row = await Transaction.findOne({ txHash: real }).lean();
    assert.deepStrictEqual([row.fromWallet, row.toWallet, row.amount, row.relatedId, row.type], [Eli.wallet, Ben.wallet, 40, String(benProject._id), "project_tip"]);
  });
  await check("#3 a real send from an earlier semester can't be used again", async () => {
    const saved = await SystemSettings.findOne({ key: "chainSyncSince" }).lean();
    const old = await transfer(Eli, Ben, 41);
    await new Promise((r) => setTimeout(r, 1100)); // block times are whole seconds
    await SystemSettings.updateOne({ key: "chainSyncSince" }, { value: new Date().toISOString() });
    const before = await ledger();
    await submitted(Eli, Ben, 41, old, { project: benProject });
    await confirmSends();
    assert.strictEqual((await sendState(Eli, old)).status, "refused");
    assert.ok(before === await ledger());
    await SystemSettings.updateOne({ key: "chainSyncSince" }, { value: saved.value });
  });
  await check("#4 a real send counts once: page first, sync first, both at once, reported twice", async () => {
    const total = async () => (await Project.findById(benProject._id)).totalReceived;
    for (const how of ["page first", "sync first", "both at once", "reported twice"]) {
      await sync();
      const before = await total();
      const hash = await transfer(Hal, Ben, 30);
      const report = () => submitted(Hal, Ben, 30, hash, { project: benProject });
      if (how === "page first") { await report(); await confirmSends(); await sync(); }
      if (how === "sync first") { await sync(); await report(); await confirmSends(); }
      if (how === "both at once") { await report(); await Promise.all([confirmSends(), sync(), sync()]); }
      if (how === "reported twice") { await Promise.all([report(), report()]); await confirmSends(); await report(); await confirmSends(); await sync(); }
      assert.strictEqual(await total(), before + 30, how);
      assert.strictEqual(await Transaction.countDocuments({ txHash: hash }), 1, how);
      assert.strictEqual((await sendState(Hal, hash)).status, "confirmed", how);
    }
  });
  await check("the total goes up only once confirmed, the limit right away, and the chosen project is credited whoever records it", async () => {
    const other = await Project.findOne({ authorWallet: Ben.wallet, projectNumber: (n % 5) + 1 }); // not the active critique
    const before = other.totalReceived;
    const r = await reserve(Fay, Ben, 900);
    const hash = await transfer(Fay, Ben, 900);
    await submitted(Fay, Ben, 900, hash, { id: r.id, project: other });
    assert.strictEqual((await status(Fay)).invested, 900);
    assert.strictEqual((await sendState(Fay, hash)).status, "confirming");
    assert.strictEqual((await Project.findById(other._id)).totalReceived, before);
    await sync();
    assert.strictEqual((await Project.findById(other._id)).totalReceived, before + 900);
    assert.strictEqual((await status(Fay)).invested, 900);
    assert.strictEqual((await sendState(Fay, hash)).status, "confirmed", "before its own check has run");
  });
  await check("while Etherscan is down a send stays confirming, and is confirmed when it's back", async () => {
    const hash = await transfer(Fay, Ben, 60);
    await submitted(Fay, Ben, 60, hash, { project: benProject });
    await PendingSend.updateOne({ txHash: hash }, { createdAt: new Date(Date.now() - 2 * 36e5) });
    await require("../lib/sends").confirmOnce(); // Etherscan is down between checks
    assert.strictEqual((await sendState(Fay, hash)).status, "confirming", "after two hours");
    await confirmSends();
    assert.strictEqual((await sendState(Fay, hash)).status, "confirmed");
  });
  await check("a hash that never reaches the chain is reported missing after 30 minutes, not before", async () => {
    const hash = fakeHash();
    await submitted(Fay, Ben, 60, hash, { project: benProject });
    await PendingSend.updateOne({ txHash: hash }, { createdAt: new Date(Date.now() - 29 * 6e4) });
    await confirmSends();
    assert.strictEqual((await sendState(Fay, hash)).status, "confirming");
    await PendingSend.updateOne({ txHash: hash }, { createdAt: new Date(Date.now() - 31 * 6e4), checkedAt: null });
    await confirmSends();
    assert.strictEqual((await sendState(Fay, hash)).status, "missing");
  });
  await check("the admin sending from the project page is a grant, never an investment", async () => {
    const before = (await projectOf(Ben)).totalReceived;
    const hash = await transfer(admin, Ben, 70);
    await submitted(admin, Ben, 70, hash, { project: benProject });
    await confirmSends();
    assert.strictEqual((await Transaction.findOne({ txHash: hash })).type, "adminGrant");
    assert.strictEqual((await projectOf(Ben)).totalReceived, before);
  });

  console.log("\nAPI: one student's limit is theirs");
  await check("#5 strangers, and signed-in students, can't hold, use up, free or block Ivy's limit", async () => {
    const stranger = person("Stranger"); // any wallet can sign in; this one is in nobody's class
    const mine = await reserve(Ivy, Ben, 4000);
    assert.strictEqual(mine.status, "ok");
    const holds = () => Hold.find({ fromWallet: Ivy.wallet }).lean().then(JSON.stringify);
    const before = await holds();
    const named = { fromWallet: Ivy.checksum, toWallet: Ben.checksum, amount: 6000, txHash: fakeHash() };
    const junk = [["reserve", {}], ["submitted", {}], ["release", {}]];
    const campus = "203.0.113.50";
    const from = async (body, route, headers) => (await call(`${API}/api/critique/${route}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Real-IP": campus, ...headers }, body: JSON.stringify(body)
    })).status;
    for (const headers of [{}, await auth(Ana), await auth(stranger)]) {
      const allowed = headers.Authorization ? [403, 404, 429] : [401];
      for (let i = 0; i < 400; i++) {
        const [route] = junk[i % 3];
        const code = await from({ ...named, holdId: i % 2 ? mine.id : newId(), ...(i % 5 === 0 && route !== "reserve" && { fromWallet: undefined, holdId: mine.id }) }, route, headers);
        assert.ok(allowed.includes(code), `${route}: ${code}`);
      }
    }
    assert.strictEqual(await holds(), before);
    assert.strictEqual((await status(Ivy)).remaining, 6000);
    // From the same address as all that junk.
    const res = await call(`${API}/api/critique/reserve`, { method: "POST", headers: { "Content-Type": "application/json", "X-Real-IP": campus, ...await auth(Ivy) }, body: JSON.stringify({ holdId: newId(), toWallet: Cal.checksum, amount: 6000 }) });
    assert.strictEqual((await res.json()).status, "ok");
    await release(Ivy, mine.id);
    assert.strictEqual((await status(Ivy)).remaining, 4000);
  });
  await check("#5 reporting Ivy's real hash as your own doesn't get in the way of hers", async () => {
    await sync();
    const before = (await projectOf(Ben)).totalReceived;
    const hash = await transfer(Ivy, Ben, 80);
    await submitted(Gus, Ben, 80, hash, { project: benProject });
    await submitted(Ivy, Ben, 80, hash, { project: benProject });
    await confirmSends();
    assert.strictEqual((await sendState(Ivy, hash)).status, "confirmed");
    assert.strictEqual((await sendState(Gus, hash)).status, "refused");
    assert.strictEqual((await projectOf(Ben)).totalReceived, before + 80);
  });

  console.log("\nAPI: private data");
  await check("#6 a claimed address gets nobody's Feed posts, limit, prediction or votes", async () => {
    const claim = { "X-Wallet": Ben.wallet };
    for (const headers of [claim, { ...claim, ...await auth(Ana) }]) {
      const mine = await go("GET", `/api/feed/mine?wallet=${Ben.wallet}`, { headers });
      assert.ok(!mine.text.includes("feed-from-Ben"), mine.text);
      const prediction = await go("GET", `/api/predictions/mine?project=3&wallet=${Ben.wallet}`, { headers });
      assert.ok(!prediction.text.includes(`"predictorWallet":"${Ben.wallet}"`), prediction.text);
      for (const route of [`/api/critique/status?wallet=${Ben.wallet}`, `/api/critique/status/${Ben.wallet}`]) {
        const s = await go("GET", route, { headers });
        assert.ok(s.code === 404 || !/"(invested|remaining)":(?!0|10000)/.test(s.text), s.text);
      }
    }
    assert.strictEqual((await go("GET", "/api/feed/mine", { headers: claim })).code, 401);
    assert.deepStrictEqual(JSON.parse((await go("GET", "/api/critique/status", { headers: claim })).text), { signedIn: false, open: true, project: n });
    for (const route of ["/api/posts", `/api/comments/post/${benPost._id}`]) {
      const { text } = await go("GET", route, { headers: claim });
      assert.ok(!text.includes(Cal.wallet), `${route} says how Cal voted`);
      assert.ok(JSON.parse(text).every((x) => x.myVote === null));
      assert.ok(JSON.parse((await go("GET", route, { headers: await auth(Cal) })).text).some((x) => x.myVote === "up"), "Cal sees their own vote");
    }
  });
  await check("#6 no public read carries a birthday, who wrote a Feed post, a sign-in or a vote", async () => {
    const reads = routes.filter((r) => r.method === "GET" && !r.path.includes(":adminWallet"));
    assert.ok(reads.length >= 25, `only ${reads.length} public reads`);
    for (const r of reads) {
      const { code, text } = await go("GET", fill(r.path));
      if (!r.path.includes(":filename")) assert.ok(code < 500, `${r.path}: ${code}`); // old uploaded files: a missing one is a 500
      for (const secret of [/2000-01-01|birthday/, /tokenHash/, /"votes"/]) assert.ok(!secret.test(text), `${r.path}: ${secret}`);
      if (text.includes("feed-from-")) assert.ok(!/author|0x[0-9a-f]{40}/i.test(text), `${r.path} says who wrote a Feed post`);
    }
  });
  await check("#6 a hidden page opens for the signed-in admin only", async () => {
    assert.strictEqual((await post("/api/admin/page-visibility", { page: "feed", visible: false }, admin)).code, 200);
    const read = async (headers) => (await go("GET", "/api/feed", { headers })).code;
    assert.deepStrictEqual([await read({}), await read({ "X-Wallet": admin.wallet }), await read(await auth(Ana)), await read(await auth(admin))], [403, 403, 403, 200]);
    assert.strictEqual((await post("/api/feed", { text: "x", wallet: admin.wallet }, Ana)).code, 403);
    await post("/api/admin/page-visibility", { page: "feed", visible: true }, admin);
  });
  await check("#6 a profile the admin archived is no longer public; its student and the admin still see it", async () => {
    assert.strictEqual((await post("/api/admin/profiles/archive", { wallet: Dee.wallet, archive: true }, admin)).code, 200);
    assert.strictEqual((await Profile.findOne({ wallet: Dee.wallet })).archived, true);
    const read = async (p) => (await go("GET", `/api/profiles/${Dee.wallet}`, { headers: await auth(p) })).code;
    assert.deepStrictEqual([await read(), await read(Ana), await read(Dee), await read(admin)], [404, 404, 200, 200]);
    await Profile.updateOne({ wallet: Dee.wallet }, { archived: false });
  });
}

async function phone(t) {
  const { P, admin, check, openAs, expectText, until, card, projectSend, homeSend, noSidewaysScroll, OUT, Transaction, Project, sends, project, setEtherscan } = t;
  const { Ana, Ben, Cal, Dee, Eli, Fay, Gus, Hal, Ivy } = P;
  const Session = require("../models/Session");
  const PendingSend = require("../models/PendingSend");
  const Post = require("../models/Post");
  const Whitelist = require("../models/Whitelist");
  const fresh = { signedIn: false };
  const size = { width: 390, height: 844 };
  const signatures = (mm) => mm.asked.filter((m) => m === "personal_sign").length;
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, `phone-${name}.png`) });
  const signInButton = (page) => page.getByRole("button", { name: "Sign in", exact: true }).first();
  const P1 = async (p) => Project.findOne({ authorWallet: p.wallet, projectNumber: project() });
  const total = async (p) => (await P1(p)).totalReceived;

  console.log("\nSITE: signing in and investing on a phone (390px, scripted MetaMask)");
  await check("#8 a student signs in once, invests, sees it confirming, then counted", async () => {
    const { page, mm, context } = await openAs(Ana, "/projects", size, fresh);
    await expectText(page, "Sign in to post, vote and invest.");
    await noSidewaysScroll(page);
    await shot(page, "1-sign-in");
    assert.strictEqual(signatures(mm), 0, "asked before the student pressed anything");
    await signInButton(page).click();
    await expectText(page, "Open MetaMask and sign");
    await shot(page, "2-waiting");
    await expectText(page, "Signed in as");
    assert.match(mm.messages[0], /This is free\. It costs no gas and moves no CritCoin or ETH/);
    await expectText(page, /0 invested this critique,\s*10,000 left/);

    const before = await total(Ben);
    setEtherscan(false);
    await projectSend(page, Ben, 500);
    await card(page, Ben).getByText("500 CritCoin to Ben: confirming. Your coins were sent, so don't send them again.").waitFor({ timeout: 15000 });
    await card(page, Ben).getByText(/500 invested this critique,\s*9,500 left/).waitFor({ timeout: 15000 });
    assert.strictEqual(await card(page, Ben).locator('input[placeholder="Amount"]').inputValue(), "", "the amount is still in the form");
    await card(page, Ben).scrollIntoViewIfNeeded();
    await shot(page, "3-confirming");
    await noSidewaysScroll(page);
    assert.strictEqual(await total(Ben), before, "counted before the chain was checked");
    // Etherscan stays down for a while.
    await PendingSend.updateMany({ fromWallet: Ana.wallet }, { createdAt: new Date(Date.now() - 10 * 6e4) });
    await card(page, Ben).getByText("still confirming. It's taking longer than usual, but your coins were sent").waitFor({ timeout: 15000 });
    await shot(page, "4-slow");
    setEtherscan(true);
    await card(page, Ben).getByText("500 CritCoin to Ben: confirmed.").waitFor({ timeout: 20000 });
    await card(page, Ben).getByText("500", { exact: true }).first().waitFor({ timeout: 15000 });
    assert.strictEqual(await total(Ben), before + 500);
    await shot(page, "5-confirmed");
    // The rest of class: other pages, a reload, no more signatures.
    for (const url of ["/forum", "/feed", "/projects"]) { await page.goto(new URL(url, page.url()).href); await expectText(page, "Signed in as"); }
    assert.deepStrictEqual(mm.asked, ["personal_sign", "eth_sendTransaction"]);
    assert.deepStrictEqual(mm.dialogs, []);
    assert.deepStrictEqual(mm.errors, []);
    await context.close();
  });
  await check("connecting from the homepage goes straight on to signing in, and the same sign-in sends", async () => {
    const { page, mm, context } = await openAs(Hal, "/", size, { signedIn: false, connected: false });
    await page.getByText("Connect Wallet").first().click();
    await expectText(page, "Signed in as");
    await homeSend(page, Ben, 250);
    await expectText(page, "250 CritCoin to Ben: confirmed.");
    await until(() => Transaction.exists({ fromWallet: Hal.wallet, amount: 250 }), "recorded");
    await noSidewaysScroll(page);
    assert.deepStrictEqual(mm.asked, ["personal_sign", "eth_sendTransaction"]);
    await context.close();
  });
  await check("every way signing in can fail is shown, with a way to try again (the August problem)", async () => {
    const { page, mm, context } = await openAs(Gus, "/forum", size, fresh);
    const failures = [
      ["no sign-in on the server, as in August", { blockAuth: (r) => r.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" }, body: "Cannot POST" }) }, "Sign-in isn't available right now."],
      ["no connection", { blockAuth: (r) => r.abort() }, "Couldn't reach CritCoin to start signing in."],
      ["declined", { blockAuth: null, sign: "reject" }, "You're not signed in, because the signature was declined."]
    ];
    await signInButton(page).waitFor();
    for (const [i, [what, setup, message]] of failures.entries()) {
      Object.assign(mm, setup);
      await (i ? page.getByRole("button", { name: "Try again" }) : signInButton(page)).click();
      await expectText(page, message).catch(() => { throw new Error(`nothing shown for: ${what}`); });
      if (i === 0) await shot(page, "6-failed");
    }
    mm.sign = "ignore"; // MetaMask never shows it
    await page.getByRole("button", { name: "Try again" }).click();
    await expectText(page, "Open MetaMask and sign");
    await until(() => signatures(mm) === 2, "second request");
    mm.sign = "approve";
    await page.getByRole("button", { name: "Don't see it? Ask again" }).click();
    await expectText(page, "Signed in as");
    await context.close();
  });
  await check("switching accounts signs the old one out and asks the new one", async () => {
    const { page, mm, context } = await openAs(Cal, "/projects", size, fresh);
    await signInButton(page).click();
    await expectText(page, "Signed in as");
    await expectText(page, "Cal —").catch(() => expectText(page, "Cal"));
    await card(page, Ben).locator('input[placeholder="Amount"]').fill("77");
    mm.account = Dee;
    await page.evaluate((w) => window.__switchAccount(w), Dee.wallet);
    await until(() => signatures(mm) === 2, "a signature request for the new account");
    assert.ok(mm.messages[1].includes(Dee.checksum));
    await page.getByText(`Signed in as ${Dee.wallet.slice(0, 6)}`).waitFor({ timeout: 15000 });
    await page.locator("strong", { hasText: /^Dee$/ }).first().waitFor({ timeout: 15000 });
    assert.strictEqual(await card(page, Ben).locator('input[placeholder="Amount"]').inputValue(), "");
    await until(async () => await Session.countDocuments({ wallet: Cal.wallet }) === 0, "the old sign-in to end");
    // Locking MetaMask isn't switching: unlocking carries on.
    await page.evaluate(() => window.__switchAccount(null));
    await page.getByText("Signed in as").waitFor({ state: "detached" });
    await page.evaluate((w) => window.__switchAccount(w), Dee.wallet);
    await expectText(page, "Signed in as");
    assert.strictEqual(signatures(mm), 2);
    await context.close();
  });
  await check("an expired sign-in asks again and keeps what was typed", async () => {
    const { page, mm, context } = await openAs(Eli, "/forum", size, fresh);
    await page.getByRole("button", { name: "Sign in", exact: true }).click(); // already connected
    await expectText(page, "Signed in as");
    const text = "Typed before my sign-in ran out";
    const box = page.getByPlaceholder(/Write your message/);
    await box.fill(text);
    await Session.deleteMany({ wallet: Eli.wallet });
    mm.sign = "reject";
    await page.getByRole("button", { name: "Post Message" }).click();
    await expectText(page, "the signature was declined");
    assert.strictEqual(await box.inputValue(), text);
    assert.strictEqual(await Post.countDocuments({ content: text }), 0);
    mm.sign = "approve";
    await page.getByRole("button", { name: "Post Message" }).click();
    await until(() => Post.exists({ content: text, authorWallet: Eli.wallet }), "the post");
    assert.strictEqual(await Post.countDocuments({ content: text }), 1);
    await until(async () => (await box.inputValue()) === "", "the form to clear");
    assert.deepStrictEqual(mm.dialogs, []);
    // Voting on it shows your own vote.
    await page.getByTitle("Upvote").first().click();
    await page.getByTitle("You upvoted this").first().waitFor({ timeout: 15000 });
    await context.close();
  });
  await check("before a send, an expired or nearly expired sign-in is renewed before MetaMask opens the transfer", async () => {
    const { page, mm, context } = await openAs(Fay, "/projects", size, fresh);
    await signInButton(page).click();
    await expectText(page, /10,000 left/);
    await Session.deleteMany({ wallet: Fay.wallet });
    mm.sign = "reject";
    await projectSend(page, Ben, 300);
    await expectText(page, "You need to sign in before sending, so nothing was sent.");
    assert.strictEqual(mm.prompts, 0);
    assert.strictEqual(await card(page, Ben).locator('input[placeholder="Amount"]').inputValue(), "300");
    mm.sign = "approve";
    await card(page, Ben).getByRole("button", { name: "Retry" }).click();
    await card(page, Ben).getByText("300 CritCoin to Ben: confirmed.").waitFor({ timeout: 20000 });
    // Five minutes left: not enough to be sure of finishing.
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("critcoin.session")); localStorage.setItem("critcoin.session", JSON.stringify({ ...s, until: Date.now() + 5 * 6e4 })); });
    mm.asked = [];
    await projectSend(page, Ben, 301);
    await card(page, Ben).getByText("301 CritCoin to Ben: confirmed.").waitFor({ timeout: 20000 });
    assert.deepStrictEqual(mm.asked, ["personal_sign", "eth_sendTransaction"]);
    await context.close();
  });
  await check("if the sign-in ends after the coins have moved, nothing asks to sign or send again, and the send still counts", async () => {
    const { page, mm, context } = await openAs(Ivy, "/projects", size, fresh);
    await signInButton(page).click();
    await expectText(page, /10,000 left/);
    const before = await total(Ben);
    await page.route("**/api/critique/submitted", async (r) => { await Session.deleteMany({ wallet: Ivy.wallet }); await r.fallback(); }, { times: 1 });
    await projectSend(page, Ben, 400);
    await card(page, Ben).getByText("400 CritCoin to Ben: confirming. Your coins were sent, so don't send them again.").waitFor({ timeout: 15000 });
    await page.waitForTimeout(2500);
    assert.deepStrictEqual(mm.asked, ["personal_sign", "eth_sendTransaction"]);
    assert.deepStrictEqual(mm.dialogs, []);
    await card(page, Ben).getByText("400 CritCoin to Ben: confirming.").waitFor({ timeout: 1000 });
    await signInButton(page).click(); // later, when the student chooses to
    await card(page, Ben).getByText("400 CritCoin to Ben: confirmed.").waitFor({ timeout: 20000 });
    assert.strictEqual(await total(Ben), before + 400);
    await context.close();
  });
  await check("the Feed, a profile edit and a prediction work from the one sign-in", async () => {
    const FeedPost = require("../models/FeedPost");
    const Profile = require("../models/Profiles");
    const { page, mm, context } = await openAs(Ana, "/feed", size, fresh);
    await page.getByRole("button", { name: "Show my count" }).click();
    await page.getByText("today", { exact: true }).waitFor({ timeout: 15000 });
    await page.getByPlaceholder("Caption, prompt, or text post").fill("from the phone");
    await page.getByRole("button", { name: "Post", exact: true }).click();
    await until(() => FeedPost.exists({ text: "from the phone", authorWallet: Ana.wallet }), "the feed post");
    await page.getByRole("button", { name: "My posts (1)" }).waitFor({ timeout: 15000 });
    await noSidewaysScroll(page);
    await page.goto(new URL("/profiles", page.url()).href);
    await page.getByRole("button", { name: /edit/i }).first().click();
    await page.locator('input[name="name"]').fill("Ana B");
    await page.locator('button[type="submit"]').first().click();
    await until(() => Profile.exists({ wallet: Ana.wallet, name: "Ana B" }), "the profile edit");
    await Profile.updateOne({ wallet: Ana.wallet }, { name: "Ana" });
    assert.strictEqual(signatures(mm), 1);
    assert.deepStrictEqual(mm.errors, []);
    await context.close();
  });
  await check("#7 the admin signs in and completes admin actions with NODE_ENV=production, with one signature", async () => {
    assert.strictEqual(process.env.NODE_ENV, "production");
    const { page, mm, context } = await openAs(admin, "/admin", { width: 1366, height: 900 }, fresh);
    assert.strictEqual(signatures(mm), 0);
    await page.locator("main, body").getByRole("button", { name: "Sign in", exact: true }).last().click();
    await expectText(page, /Critique open: Project \d/);
    await shot(page, "7-admin");
    await page.getByRole("button", { name: "End critique" }).click();
    await expectText(page, "No critique open");
    await page.getByRole("button", { name: /Whitelist/ }).first().click();
    const newcomer = ethers.Wallet.createRandom().address;
    await page.locator('input[placeholder^="0x"]').first().fill(newcomer);
    await page.locator("form").filter({ has: page.locator('input[placeholder^="0x"]') }).locator('button[type="submit"]').first().click();
    await until(() => Whitelist.exists({ wallet: newcomer.toLowerCase(), addedBy: admin.wallet }), "the new roster entry");
    assert.strictEqual(signatures(mm), 1);
    assert.deepStrictEqual(mm.errors, []);
    await context.close();
    // A student at the same address sees nothing and can do nothing.
    const other = await openAs(Ben, "/admin", size);
    await expectText(other.page, "Access Denied");
    await other.context.close();
  });
}

module.exports = { access, phone, allRoutes };
