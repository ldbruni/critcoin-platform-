// What a semester archive captures, and the fingerprint that ties an archive
// to the live data it was taken from.
//
// buildSnapshot() reads the live collections and returns the SemesterArchive
// fields. sourceFingerprint() hashes the captured data; clear-current compares
// it with the archive's stored value, so the site is only cleared when an
// archive of exactly the current data exists. ARCHIVE-MANIFEST.md documents
// every field; CAPTURED / EXCLUDED below are the machine-readable version that
// verify-archive checks against the database's real collection list.

const crypto = require("crypto");
const Profile = require("../models/Profiles");
const Project = require("../models/Project");
const Post = require("../models/Post");
const Comment = require("../models/Comment");
const Transaction = require("../models/Transaction");
const Bounty = require("../models/Bounty");
const Prediction = require("../models/Prediction");
const FeedPost = require("../models/FeedPost");
const SystemSettings = require("../models/SystemSettings");
const { NON_INVESTMENT_TYPES, NOT_DUPLICATE } = Transaction;
const SemesterArchive = require("../models/SemesterArchive");
const { getBalances } = require("./balances");
const { getPageVisibility } = require("./pageVisibility");
const { getFeedConfig } = require("./feed");
const chainSync = require("./chainSync");
const duplicates = require("./duplicates");
const { LIVE_DESIGN, archiveBlocked } = require("./designs");

// Collection -> the live documents that count as "this semester", and where
// they land in the archive. verify-archive compares these counts.
const CAPTURED = {
  profiles: { model: Profile, filter: { archived: { $ne: true } }, field: "profiles" },
  projects: { model: Project, filter: { archived: { $ne: true } }, field: "projects" },
  posts: { model: Post, filter: { hidden: { $ne: true } }, field: "posts" },
  comments: { model: Comment, filter: { archived: { $ne: true } }, field: "comments (nested in posts)" },
  transactions: { model: Transaction, filter: {}, field: "transactions" },
  bounties: { model: Bounty, filter: {}, field: "bounties" },
  predictions: { model: Prediction, filter: { archived: { $ne: true } }, field: "predictions" },
  feedposts: { model: FeedPost, filter: { hidden: { $ne: true } }, field: "feedPosts" }
};

// Collections deliberately not copied. Each must also appear, with its reason,
// in ARCHIVE-MANIFEST.md ("Explicitly excluded collections").
const EXCLUDED = {
  whitelists: "The class roster persists across semesters; it is admin intent, not semester content.",
  systemsettings: "Live configuration. The page settings are snapshotted into pageSettings and the chain sync record into adminRecord; the collection itself is not copied.",
  deploys: "Operational deploy-round tracking; the value it moves is already in transactions.",
  critiques: "When each critique opened and ended, for the investment limit; the investments themselves are in transactions.",
  investmentholds: "Short-lived reservations against the critique limit; every real send is already in transactions.",
  pendingsends: "Sends waiting for the blockchain to confirm them; every confirmed one is already in transactions.",
  nonces: "Sign-in messages waiting to be signed; transient authentication state, not semester content.",
  sessions: "Who is signed in right now; transient authentication state, not semester content.",
  semesterarchives: "The archive container itself."
};

const SETTINGS_FOR_PREDICTIONS = [2, 3, 4, 5];

async function liveCounts() {
  const counts = {};
  for (const [name, { model, filter }] of Object.entries(CAPTURED)) {
    counts[name] = { total: await model.countDocuments(), inScope: await model.countDocuments(filter) };
  }
  return counts;
}

// Hash of the captured data in canonical form. Any change that would alter the
// archive - a new row, a moved investment, a changed total, a hidden post -
// changes it.
async function sourceFingerprint() {
  const pick = async (model, filter, fields) =>
    (await model.find(filter).select(fields).sort({ _id: 1 }).lean())
      .map((d) => JSON.stringify(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v === undefined ? null : String(v)]))));
  const parts = {
    profiles: await pick(Profile, CAPTURED.profiles.filter, "wallet name photo starSign birthday"),
    projects: await pick(Project, CAPTURED.projects.filter, "authorWallet projectNumber title description image rotation totalReceived"),
    posts: await pick(Post, CAPTURED.posts.filter, "content upvotes downvotes updatedAt"),
    comments: await pick(Comment, CAPTURED.comments.filter, "postId parentCommentId text upvotes downvotes"),
    transactions: await pick(Transaction, {}, "txHash fromWallet toWallet amount type category bountyId relatedId duplicate offChain"),
    bounties: await pick(Bounty, {}, "title reward status completedBy crossedOut updatedAt"),
    predictions: await pick(Prediction, CAPTURED.predictions.filter, "predictorWallet predictedWallet projectNumber"),
    feedposts: await pick(FeedPost, CAPTURED.feedposts.filter, "authorWallet text images updatedAt")
  };
  return crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

async function pageSettings() {
  const keys = [chainSync.ACTIVE_PROJECT_KEY, ...SETTINGS_FOR_PREDICTIONS.map((n) => `predictionEnabled${n}`)];
  const docs = await SystemSettings.find({ key: { $in: keys } }).lean();
  const byKey = Object.fromEntries(docs.map((d) => [d.key, d.value]));
  return {
    pageVisibility: await getPageVisibility(),
    predictionEnabled: Object.fromEntries(SETTINGS_FOR_PREDICTIONS.map((n) => [n, byKey[`predictionEnabled${n}`] !== false])),
    feed: await getFeedConfig(),
    activeCritiqueProject: byKey[chainSync.ACTIVE_PROJECT_KEY] ?? null
  };
}

// Same figures as GET /api/explorer/stats, with "last 24h" anchored to `at`.
async function explorerStats(at) {
  const investmentsOnly = { type: { $nin: NON_INVESTMENT_TYPES }, ...NOT_DUPLICATE };
  const since = new Date(at.getTime() - 24 * 60 * 60 * 1000);
  const sum = async (match) => (await Transaction.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: "$amount" } } }]))[0]?.total || 0;
  return {
    totalTransactions: await Transaction.countDocuments(),
    totalVolume: await sum(investmentsOnly),
    last24h: {
      transactions: await Transaction.countDocuments({ ...investmentsOnly, timestamp: { $gte: since, $lte: at } }),
      volume: await sum({ ...investmentsOnly, timestamp: { $gte: since, $lte: at } })
    },
    typeDistribution: (await Transaction.aggregate([
      { $match: NOT_DUPLICATE },
      { $group: { _id: "$type", count: { $sum: 1 }, volume: { $sum: "$amount" } } },
      { $sort: { _id: 1 } }
    ])).map((t) => ({ type: t._id, count: t.count, volume: t.volume })),
    asOf: at
  };
}

// The admin-only part: chain sync record, ledger-vs-chain mismatches, skipped
// chain transfers, and suspected double sends with the admin's review.
// Etherscan being unreachable never blocks an archive; the error is recorded.
async function adminRecord({ duplicatesReview, names }) {
  const settings = await SystemSettings.find({ key: { $in: [chainSync.SYNC_SINCE_KEY, "chainSyncPaused"] } }).lean();
  const byKey = Object.fromEntries(settings.map((s) => [s.key, s.value]));
  const since = byKey[chainSync.SYNC_SINCE_KEY] || byKey.chainSyncPaused?.previousSince || null;
  const record = {
    chainSync: {
      since,
      pausedAt: byKey.chainSyncPaused?.pausedAt || null,
      autoSyncActive: Boolean(byKey[chainSync.SYNC_SINCE_KEY])
    }
  };

  const { suspected } = await duplicates.listSuspected();
  record.suspectedDuplicates = {
    review: duplicatesReview
      ? { status: "reviewed-left-unchanged", note: duplicatesReview.note || "", reviewedBy: duplicatesReview.by }
      : { status: "unreviewed" },
    // Left unmarked, they are ordinary investments: counted in balances,
    // project totals and the leaderboard, exactly as on the live site.
    items: suspected.map((s) => ({
      _id: s._id, txHash: s.txHash, timestamp: s.timestamp, amount: s.amount,
      fromWallet: s.fromWallet, fromName: s.fromName, toWallet: s.toWallet, toName: s.toName,
      projectNumber: s.projectNumber, projectTitle: s.projectTitle, reasons: s.reasons, twinId: s.twin?._id || null
    }))
  };

  try {
    const transfers = await chainSync.fetchAllTransfers();
    const { rows } = await chainSync.balanceCheck(transfers);
    const sinceDate = since ? new Date(since) : null;
    const manual = new Map();
    for (const r of await Transaction.find({ type: "manualAdjustment" }).select("fromWallet toWallet amount").lean()) {
      manual.set(r.toWallet, (manual.get(r.toWallet) || 0) + r.amount);
      manual.set(r.fromWallet, (manual.get(r.fromWallet) || 0) - r.amount);
    }
    // Chain holdings carried in from earlier semesters (transfers before the
    // sync start). Self-sends net to zero.
    const prior = new Map();
    for (const t of transfers) {
      if (!sinceDate || t.timestamp >= sinceDate || t.from === t.to) continue;
      prior.set(t.to, (prior.get(t.to) || 0) + t.amount);
      prior.set(t.from, (prior.get(t.from) || 0) - t.amount);
    }
    record.ledgerVsChain = rows.map((r) => {
      const manualAdjustments = manual.get(r.wallet) || 0;
      const priorSemesters = prior.get(r.wallet) || 0;
      return {
        ...r, manualAdjustments, priorSemesters,
        unexplained: r.drift - r.adminRecorded - r.duplicateIgnored - manualAdjustments + priorSemesters
      };
    });
    if (since) {
      const plan = await chainSync.planSync({ since, activeProject: (await pageSettings()).activeCritiqueProject }, transfers);
      record.unimportedTransfers = plan.skipped.map((t) => ({
        txHash: t.txHash, timestamp: t.timestamp, amount: t.amount,
        from: t.from, fromName: t.fromName || names[t.from] || null,
        to: t.to, toName: t.toName || names[t.to] || null, reason: t.reason
      }));
      record.unimportedTransfersImportable = plan.toImport.length;
    }
    record.chainCheckedAt = new Date();
  } catch (err) {
    record.chainCheckError = err.message;
  }
  return record;
}

// Everything a SemesterArchive stores except name/description/archivedBy.
async function buildSnapshot({ duplicatesReview } = {}) {
  const at = new Date();
  const profiles = await Profile.find(CAPTURED.profiles.filter);
  const projects = await Project.find(CAPTURED.projects.filter);
  const posts = await Post.find(CAPTURED.posts.filter);
  const comments = await Comment.find(CAPTURED.comments.filter);
  const transactions = await Transaction.find().sort({ timestamp: 1 });
  const bounties = await Bounty.find();
  const predictions = await Prediction.find(CAPTURED.predictions.filter);
  const feedPosts = await FeedPost.find(CAPTURED.feedposts.filter).sort({ createdAt: 1 });

  // Names resolved at snapshot time, so archives stay readable after the
  // profiles behind them are deleted.
  const profileMap = {};
  profiles.forEach((p) => { profileMap[p.wallet.toLowerCase()] = p.name; });
  const nameOf = (w) => (w === "system" ? "System" : profileMap[w?.toLowerCase()] || "Unknown");

  const commentsByPost = {};
  comments.forEach((c) => {
    const postId = c.postId.toString();
    (commentsByPost[postId] = commentsByPost[postId] || []).push(c);
  });
  const commentView = (c) => ({
    authorWallet: c.authorWallet, authorName: nameOf(c.authorWallet), text: c.text,
    upvotes: c.upvotes?.length || 0, downvotes: c.downvotes?.length || 0, createdAt: c.createdAt
  });
  const buildCommentTree = (postId) => {
    const postComments = commentsByPost[postId] || [];
    return postComments.filter((c) => !c.parentCommentId).map((comment) => ({
      ...commentView(comment),
      replies: postComments
        .filter((c) => c.parentCommentId && c.parentCommentId.toString() === comment._id.toString())
        .map(commentView)
    }));
  };

  const projectById = new Map(projects.map((p) => [String(p._id), p]));
  const bountyTitles = Object.fromEntries(bounties.map((b) => [String(b._id), b.title]));

  const archivedTransactions = transactions.map((t) => {
    const project = t.type === "project_tip" ? projectById.get(String(t.relatedId)) : null;
    return {
      txHash: t.txHash,
      fromWallet: t.fromWallet, fromName: nameOf(t.fromWallet),
      toWallet: t.toWallet, toName: nameOf(t.toWallet),
      amount: t.amount,
      type: t.type,
      category: t.category,
      critiqueProject: t.critiqueProject,
      bountyId: t.bountyId ? String(t.bountyId) : undefined,
      bountyTitle: t.bountyId ? bountyTitles[String(t.bountyId)] : undefined,
      description: t.description,
      relatedId: t.type === "project_tip" && t.relatedId ? String(t.relatedId) : undefined,
      projectNumber: project?.projectNumber,
      projectTitle: project?.title,
      blockNumber: t.blockNumber,
      timestamp: t.timestamp,
      offChain: t.offChain || undefined,
      recategorized: t.recategorized ? {
        fromType: t.recategorized.fromType,
        originalIds: (t.recategorized.originalIds || []).map(String),
        originalNotes: t.recategorized.originalNotes,
        at: t.recategorized.at
      } : undefined,
      duplicate: t.duplicate || undefined,
      duplicateAudit: t.duplicate && t.duplicateAudit ? {
        at: t.duplicateAudit.at,
        by: t.duplicateAudit.by,
        removedAdjustments: (t.duplicateAudit.removedAdjustments || []).map((a) => ({
          _id: String(a._id),
          wallet: a.fromWallet === "system" ? a.toWallet : a.fromWallet,
          amount: a.fromWallet === "system" ? a.amount : -a.amount,
          note: a.description,
          timestamp: a.timestamp
        }))
      } : undefined,
      projectMoves: t.projectMoves?.length ? t.projectMoves.map((m) => ({
        fromProjectNumber: m.fromProjectNumber, fromTitle: m.fromTitle,
        toProjectNumber: m.toProjectNumber, toTitle: m.toTitle, at: m.at, by: m.by
      })) : undefined
    };
  });

  const leaderboard = [];
  for (let projectNum = 1; projectNum <= 5; projectNum++) {
    const top = projects
      .filter((p) => p.projectNumber === projectNum)
      .sort((a, b) => (b.totalReceived || 0) - (a.totalReceived || 0))
      .slice(0, 3);
    leaderboard.push({
      projectNumber: projectNum,
      entries: top.map((p, index) => ({
        rank: index + 1, authorWallet: p.authorWallet, authorName: nameOf(p.authorWallet),
        title: p.title, totalReceived: p.totalReceived || 0
      }))
    });
  }

  const admin = process.env.ADMIN_WALLET?.toLowerCase();
  const students = profiles.filter((p) => p.wallet.toLowerCase() !== admin);
  const balanceMap = await getBalances(students.map((p) => p.wallet));
  const balances = students
    .map((p) => ({ wallet: p.wallet.toLowerCase(), name: p.name, ...balanceMap.get(p.wallet.toLowerCase()) }))
    .map(({ wallet, name, balance, received, sent }) => ({ wallet, name, balance, received, sent }))
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));

  const totalCritCoinTransferred = transactions
    .filter((t) => !NON_INVESTMENT_TYPES.includes(t.type) && !t.duplicate)
    .reduce((sum, t) => sum + (t.amount || 0), 0);

  return {
    archivedAt: at,
    designVersion: LIVE_DESIGN,
    stats: {
      totalProfiles: profiles.length,
      totalProjects: projects.length,
      totalPosts: posts.length,
      totalComments: comments.length,
      totalTransactions: transactions.length,
      totalBounties: bounties.length,
      totalPredictions: predictions.length,
      totalFeedPosts: feedPosts.length,
      totalCritCoinTransferred
    },
    profiles: profiles.map((p) => ({
      wallet: p.wallet, name: p.name, birthday: p.birthday, starSign: p.starSign, photo: p.photo, createdAt: p.createdAt
    })),
    projects: projects.map((p) => ({
      projectId: String(p._id),
      authorWallet: p.authorWallet, authorName: nameOf(p.authorWallet),
      projectNumber: p.projectNumber, title: p.title, description: p.description,
      image: p.image, rotation: p.rotation || 0, totalReceived: p.totalReceived || 0, createdAt: p.createdAt
    })),
    posts: posts.map((p) => ({
      authorWallet: p.authorWallet, authorName: nameOf(p.authorWallet), content: p.content,
      upvotes: p.upvotes || 0, downvotes: p.downvotes || 0, createdAt: p.createdAt,
      comments: buildCommentTree(p._id.toString())
    })),
    transactions: archivedTransactions,
    bounties: bounties.map((b) => ({
      bountyId: String(b._id), title: b.title, description: b.description, reward: b.reward,
      status: b.crossedOut ? "crossed_out" : b.status,
      completedBy: b.completedBy,
      completedByName: b.completedBy ? nameOf(b.completedBy) : null,
      completedAt: b.completedAt,
      createdAt: b.createdAt
    })),
    leaderboard,
    predictions: predictions.map((pred) => ({
      predictorWallet: pred.predictorWallet, predictorName: nameOf(pred.predictorWallet),
      predictedWallet: pred.predictedWallet, predictedName: nameOf(pred.predictedWallet),
      projectNumber: pred.projectNumber, createdAt: pred.createdAt
    })),
    feedPosts: feedPosts.map((f) => ({
      authorWallet: f.authorWallet, authorName: nameOf(f.authorWallet), text: f.text,
      images: (f.images || []).map((img) => ({ url: img.url, width: img.width, height: img.height })),
      createdAt: f.createdAt
    })),
    balances,
    pageSettings: await pageSettings(),
    explorerStats: await explorerStats(at),
    sourceCounts: await liveCounts(),
    sourceFingerprint: await sourceFingerprint(),
    adminRecord: await adminRecord({ duplicatesReview, names: profileMap })
  };
}

// Snapshots the live data and stores it as a new archive. Used by
// POST /api/archive/create and scripts/create-archive.js.
// Refuses while the live design isn't frozen (lib/designs.js).
async function createArchive({ name, description, archivedBy, duplicatesReviewed, duplicatesNote }) {
  const blocked = archiveBlocked();
  if (blocked) throw new Error(blocked);
  const by = archivedBy.toLowerCase();
  const snapshot = await buildSnapshot({
    duplicatesReview: duplicatesReviewed ? { note: String(duplicatesNote || "").slice(0, 1000), by } : null
  });
  const archive = new SemesterArchive({ name: name.trim(), description: description?.trim() || "", archivedBy: by, ...snapshot });
  await archive.save();
  return archive;
}

module.exports = { CAPTURED, EXCLUDED, liveCounts, sourceFingerprint, buildSnapshot, createArchive };
