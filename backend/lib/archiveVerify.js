// Data checks for a semester archive (verify-archive checks 1, 3 and 4).
// Page checks (2) and design isolation (5) need a browser and live in
// scripts/verify-archive.js, which calls this too.
//
// While the live data still matches the archive's sourceFingerprint, archived
// figures are compared with the live database. After the site has been
// cleared, they are compared with the counts recorded at snapshot time and
// re-derived from the archive's own rows - which is the point of running it
// after a clear: nothing in the archive may depend on live data.
//
// Suspected double sends and ledger-vs-chain mismatches are reported for the
// record and never fail a check.

const mongoose = require("mongoose");
const Project = require("../models/Project");
const { getBalances } = require("./balances");
const { CAPTURED, EXCLUDED, liveCounts, sourceFingerprint } = require("./archiveSnapshot");
const { projectImageUrl } = require("./archiveImages");

// notSaved: what this archive never stored, so it can't be checked. Reported, and
// never filled in afterwards.
const check = (id, name) => ({ id, name, passed: true, failures: [], notes: [], notSaved: [] });
const fail = (c, msg) => { c.passed = false; c.failures.push(msg); };

// Fall 2025 and Winter 2026 were archived before the site stored a fingerprint,
// source counts, balances, or which project each investment went to. Every
// archive made since has a fingerprint, and must have the rest too: for those a
// missing figure still fails.
const predatesRecords = (archive) => !archive.sourceFingerprint;

const countComments = (posts) =>
  (posts || []).reduce((n, p) => n + (p.comments || []).reduce((m, c) => m + 1 + (c.replies || []).length, 0), 0);

function archivedCount(archive, name) {
  switch (name) {
    case "comments": return countComments(archive.posts);
    case "feedposts": return (archive.feedPosts || []).length;
    default: return (archive[CAPTURED[name].field] || []).length;
  }
}

// 1. Every collection in the database is either captured with matching
// counts or deliberately excluded (and listed in the manifest).
async function checkCoverage(archive, { live, manifestText }) {
  const c = check(1, "Record counts per model");
  const collections = (await mongoose.connection.db.listCollections().toArray()).map((x) => x.name).sort();
  const counts = live ? await liveCounts() : archive.sourceCounts;
  const unsaved = !counts && predatesRecords(archive);
  if (unsaved) c.notSaved.push("how many records the site had when it was archived");
  else if (!counts) fail(c, "Archive has no recorded sourceCounts and live data no longer matches it");
  for (const name of collections) {
    if (CAPTURED[name]) {
      const expected = counts?.[name]?.inScope;
      const got = archivedCount(archive, name);
      if (unsaved) c.notes.push(`${name}: ${got} archived`);
      else if (expected !== got) fail(c, `${name}: archived ${got}, ${live ? "live" : "recorded"} ${expected}`);
      else c.notes.push(`${name}: ${got} archived = ${live ? "live" : "recorded"} in-scope count (${counts[name].total} total)`);
    } else if (EXCLUDED[name]) {
      if (manifestText && !new RegExp("`" + name + "`").test(manifestText)) fail(c, `${name}: excluded in code but not listed in ARCHIVE-MANIFEST.md`);
      else c.notes.push(`${name}: excluded - ${EXCLUDED[name]}`);
    } else {
      fail(c, `${name}: collection is neither archived nor listed as excluded`);
    }
  }
  return c;
}

const sameRanking = (a, b) =>
  a.length === b.length && a.every((x, i) => x.totalReceived === b[i].totalReceived) &&
  // Equal totals may come back in either order; compare who holds each total.
  JSON.stringify(a.map((x) => `${x.totalReceived}:${x.authorWallet.toLowerCase()}`).sort()) ===
  JSON.stringify(b.map((x) => `${x.totalReceived}:${x.authorWallet.toLowerCase()}`).sort());

// 3. Project totals, leaderboard order and student balances.
async function checkTotals(archive, { live }) {
  const c = check(3, "Project totals, leaderboard, balances");
  const projects = archive.projects || [];
  const txs = archive.transactions || [];

  // Totals: stored total = sum of the archive's own non-duplicate investments.
  const sums = new Map();
  const investments = txs.filter((t) => t.type === "project_tip" && !t.duplicate);
  const unlinked = investments.filter((t) => !t.relatedId).length;
  const unsaved = predatesRecords(archive) && unlinked > 0;
  if (unsaved) c.notSaved.push(`which project each investment went to (${unlinked} of ${investments.length}), so project totals can't be added up again`);
  for (const t of unsaved ? [] : investments) {
    if (!t.relatedId) { fail(c, `investment ${t.txHash || t.timestamp} has no relatedId`); continue; }
    sums.set(t.relatedId, (sums.get(t.relatedId) || 0) + t.amount);
  }
  const ids = new Set(projects.map((p) => p.projectId));
  for (const id of sums.keys()) if (!ids.has(id)) fail(c, `investments point at project ${id}, which is not in the archive`);
  for (const p of unsaved ? [] : projects) {
    const s = sums.get(p.projectId) || 0;
    if (p.totalReceived !== s) fail(c, `P${p.projectNumber} "${p.title}": stored ${p.totalReceived}, archived investments ${s}`);
  }
  if (live) {
    const liveProjects = await Project.find(CAPTURED.projects.filter).lean();
    const byId = new Map(liveProjects.map((p) => [String(p._id), p]));
    for (const p of projects) {
      const l = byId.get(p.projectId);
      if (!l) fail(c, `P${p.projectNumber} "${p.title}" not found live`);
      else if ((l.totalReceived || 0) !== p.totalReceived) fail(c, `P${p.projectNumber} "${p.title}": archived ${p.totalReceived}, live ${l.totalReceived}`);
    }
  }
  if (!unsaved) c.notes.push(`${projects.length} project totals = sum of their archived investments${live ? " = live" : ""}`);

  // Leaderboard: archived top 3 = top 3 of the archived projects (= live).
  const liveProjects = live ? await Project.find(CAPTURED.projects.filter).lean() : null;
  for (const group of archive.leaderboard || []) {
    const top = (list) => list.filter((p) => p.projectNumber === group.projectNumber)
      .sort((a, b) => (b.totalReceived || 0) - (a.totalReceived || 0)).slice(0, 3)
      .map((p) => ({ totalReceived: p.totalReceived || 0, authorWallet: p.authorWallet }));
    if (!sameRanking(group.entries, top(projects))) fail(c, `Leaderboard P${group.projectNumber} differs from the archived projects`);
    if (live && !sameRanking(group.entries, top(liveProjects))) fail(c, `Leaderboard P${group.projectNumber} differs from live`);
  }
  c.notes.push(`leaderboard order matches the archived projects${live ? " and live" : ""}`);

  // Balances: stored = recomputed from archived rows (= live ledger).
  if (!archive.balances && predatesRecords(archive)) {
    c.notSaved.push("each student's final balance");
  } else if (!archive.balances) {
    fail(c, "Archive has no balances");
  } else {
    const net = new Map();
    for (const t of txs) {
      if (t.duplicate) continue;
      net.set(t.toWallet, (net.get(t.toWallet) || 0) + t.amount);
      net.set(t.fromWallet, (net.get(t.fromWallet) || 0) - t.amount);
    }
    const liveBal = live ? await getBalances(archive.balances.map((b) => b.wallet)) : null;
    for (const b of archive.balances) {
      if ((net.get(b.wallet) || 0) !== b.balance) fail(c, `${b.name}: stored balance ${b.balance}, archived rows give ${net.get(b.wallet) || 0}`);
      if (liveBal && liveBal.get(b.wallet).balance !== b.balance) fail(c, `${b.name}: archived balance ${b.balance}, live ${liveBal.get(b.wallet).balance}`);
    }
    const admin = process.env.ADMIN_WALLET?.toLowerCase();
    const students = (archive.profiles || []).filter((p) => p.wallet.toLowerCase() !== admin).length;
    if (students !== archive.balances.length) fail(c, `${students} student profiles but ${archive.balances.length} balances`);
    c.notes.push(`${archive.balances.length} balances = archived rows${live ? " = live ledger" : ""}`);
  }

  const rec = archive.adminRecord || {};
  const dup = rec.suspectedDuplicates;
  if (dup) c.notes.push(`suspected double sends: ${dup.items.length}, review: ${dup.review?.status} (reported, not checked)`);
  const drift = (rec.ledgerVsChain || []).filter((r) => r.unexplained !== 0);
  if (drift.length) c.notes.push(`ledger vs chain, unexplained (reported, not checked): ${drift.map((r) => `${r.name} ${r.unexplained > 0 ? "+" : ""}${r.unexplained}`).join(", ")}`);
  for (const t of rec.unimportedTransfers || []) c.notes.push(`unimported chain transfer (reported): ${t.amount} CritCoin ${t.fromName || t.from} -> ${t.toName || t.to}: ${t.reason}`);
  return c;
}

// 4. Every archived image loads, project images with their saved rotation.
async function checkImages(archive, { live }) {
  const c = check(4, "Images and rotation");
  const urls = [];
  let retried = 0;
  for (const p of archive.profiles || []) if (p.photo) urls.push(["profile", p.name, p.photo]);
  for (const p of archive.projects || []) {
    urls.push(["project", p.title, p.image]);
    if (p.rotation) urls.push(["project rotated", p.title, projectImageUrl(p)]);
  }
  for (const f of archive.feedPosts || []) for (const i of f.images || []) urls.push(["feed", "", i.url]);
  for (let i = 0; i < urls.length; i += 16) {
    await Promise.all(urls.slice(i, i + 16).map(async ([kind, label, url]) => {
      // Only a dropped connection is retried; any HTTP error fails at once.
      for (let attempt = 1; ; attempt++) {
        try {
          const r = await fetch(url, { method: "HEAD" });
          if (!r.ok) fail(c, `${kind} ${label}: HTTP ${r.status} ${url}`);
          return;
        } catch (e) {
          if (attempt === 3) return fail(c, `${kind} ${label}: ${e.cause?.code || e.message} on 3 attempts ${url}`);
          retried++;
          await new Promise((done) => setTimeout(done, attempt * 1000));
        }
      }
    }));
  }
  if (live) {
    const byId = new Map((await Project.find(CAPTURED.projects.filter).lean()).map((p) => [String(p._id), p]));
    for (const p of archive.projects || []) {
      const l = byId.get(p.projectId);
      if (l && (l.rotation || 0) !== (p.rotation || 0)) fail(c, `"${p.title}": archived rotation ${p.rotation}, live ${l.rotation}`);
      if (l && l.image !== p.image) fail(c, `"${p.title}": archived image differs from live`);
    }
  }
  c.notes.push(`${urls.length} image URLs checked (${(archive.projects || []).filter((p) => p.rotation).length} rotated)${retried ? `, ${retried} dropped connections retried` : ""}`);
  return c;
}

// Public responses must never carry birthdays, Feed authorship, student
// balances or the admin-only fields.
function checkPublicShape(publicArchive, publicFeed) {
  const c = check("2b", "Public archive responses carry no birthdays, Feed authors or balances");
  if ((publicArchive.profiles || []).some((p) => "birthday" in p)) fail(c, "GET /:archiveId includes birthdays");
  for (const f of ["feedPosts", "balances", "adminRecord", "verification", "sourceCounts", "sourceFingerprint"]) {
    if (f in publicArchive) fail(c, `GET /:archiveId includes ${f}`);
  }
  if ((publicFeed || []).some((p) => p.authorWallet || p.authorName)) fail(c, "GET /:archiveId/feed includes authorship");
  return c;
}

// Checks 1, 3 and 4 against the database this process is connected to.
async function verifyData(archive, { manifestText } = {}) {
  const fingerprint = await sourceFingerprint();
  const live = fingerprint === archive.sourceFingerprint;
  const checks = [
    await checkCoverage(archive, { live, manifestText }),
    await checkTotals(archive, { live }),
    await checkImages(archive, { live })
  ];
  return {
    comparedWith: live ? "live data (fingerprint matches)" : "recorded counts and the archive's own rows (live data no longer matches the snapshot)",
    liveMatches: live,
    passed: checks.every((x) => x.passed),
    checks
  };
}

module.exports = { verifyData, checkPublicShape };
