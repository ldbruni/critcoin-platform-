// backend/routes/archive.js
const express = require("express");
const router = express.Router();
const { param, body, validationResult } = require('express-validator');
const SemesterArchive = require("../models/SemesterArchive");
const Profile = require("../models/Profiles");
const Project = require("../models/Project");
const Post = require("../models/Post");
const Comment = require("../models/Comment");
const Transaction = require("../models/Transaction");
const { SYNC_SINCE_KEY } = require("../lib/chainSync");
const SystemSettings = require("../models/SystemSettings");
const Prediction = require("../models/Prediction");
const FeedPost = require("../models/FeedPost");
const { designOf } = require("../models/SemesterArchive");
const { toPublicPost } = require("../lib/feed");
const { createArchive, liveCounts, sourceFingerprint } = require("../lib/archiveSnapshot");
const { verifyData } = require("../lib/archiveVerify");
const critique = require("../lib/critique");
const { ethers } = require('ethers');

// Admin authentication middleware with signature verification
const authenticateAdmin = async (req, res, next) => {
  const { adminWallet, signature, message } = req.body;
  const ADMIN_WALLET = process.env.ADMIN_WALLET?.toLowerCase();

  if (!ADMIN_WALLET) {
    console.error('ADMIN_WALLET environment variable not set');
    return res.status(500).send('Server configuration error');
  }

  // For backward compatibility, allow old method in development only
  if (process.env.NODE_ENV !== 'production' && adminWallet && !signature) {
    if (adminWallet.toLowerCase() === ADMIN_WALLET) {
      console.warn('Warning: Using insecure admin auth in development mode');
      return next();
    }
  }

  if (!signature || !message) {
    return res.status(403).json({ error: 'Signature and message required for admin authentication' });
  }

  try {
    let messageData;
    try {
      messageData = JSON.parse(message);
    } catch (e) {
      return res.status(403).json({ error: 'Invalid message format' });
    }

    if (!messageData.timestamp || Date.now() - messageData.timestamp > 300000) {
      return res.status(403).json({ error: 'Message expired or invalid timestamp' });
    }

    const recoveredAddress = ethers.utils.verifyMessage(message, signature);

    if (recoveredAddress.toLowerCase() !== ADMIN_WALLET) {
      return res.status(403).json({ error: 'Invalid admin signature' });
    }

    next();
  } catch (error) {
    console.error('Admin authentication error:', error);
    return res.status(403).json({ error: 'Authentication failed' });
  }
};

// Admin authentication for GET routes
const authenticateAdminGET = async (req, res, next) => {
  const { signature, message } = req.query;
  const adminWallet = req.params.adminWallet?.toLowerCase();
  const ADMIN_WALLET = process.env.ADMIN_WALLET?.toLowerCase();

  if (!ADMIN_WALLET) {
    console.error('ADMIN_WALLET environment variable not set');
    return res.status(500).json({ error: 'Server configuration error' });
  }

  if (adminWallet !== ADMIN_WALLET) {
    return res.status(403).json({ error: 'Unauthorized wallet address' });
  }

  if (process.env.NODE_ENV !== 'production' && !signature) {
    console.warn('Warning: Using insecure admin auth in development mode');
    return next();
  }

  if (!signature || !message) {
    return res.status(403).json({
      error: 'Admin GET routes require signature and message query parameters'
    });
  }

  try {
    let messageData;
    try {
      messageData = JSON.parse(decodeURIComponent(message));
    } catch (e) {
      return res.status(403).json({ error: 'Invalid message format' });
    }

    if (!messageData.timestamp || Date.now() - messageData.timestamp > 300000) {
      return res.status(403).json({ error: 'Message expired or invalid timestamp' });
    }

    const recoveredAddress = ethers.utils.verifyMessage(
      JSON.stringify(messageData),
      signature
    );

    if (recoveredAddress.toLowerCase() !== ADMIN_WALLET) {
      return res.status(403).json({ error: 'Invalid admin signature' });
    }

    next();
  } catch (error) {
    console.error('Admin GET authentication error:', error);
    return res.status(403).json({ error: 'Authentication failed' });
  }
};

// ==================== PUBLIC ROUTES ====================
//
// No public route sends Feed authorship, student birthdays, student balances or
// the admin-only record: whole-archive reads select SemesterArchive.PUBLIC_EXCLUDE, and the
// per-section reads below select only their own field (profiles go through
// publicProfile). See ARCHIVE-MANIFEST.md, "Public vs admin-only".

const publicProfile = ({ birthday, ...rest }) => rest;
const plain = (doc) => (doc?.toObject ? doc.toObject() : doc);

// Reads one field of an archive and sends it under `key`, or a 404.
const section = (field, key = field, map = (v) => v) => async (req, res) => {
  try {
    const archive = await SemesterArchive.findById(req.params.archiveId).select(`name ${field}`).lean();
    if (!archive) return res.status(404).json({ error: 'Archive not found' });
    res.json({ semesterName: archive.name, [key]: map(archive[field] ?? null, archive) });
  } catch (err) {
    console.error(`Archive ${key} fetch error:`, err);
    res.status(500).json({ error: `Failed to fetch archived ${key}` });
  }
};

// GET all semester archives (public - for archive page)
router.get("/", async (req, res) => {
  try {
    const archives = await SemesterArchive.find()
      .select('name description archivedAt stats designVersion')
      .sort({ archivedAt: -1 })
      .lean();
    res.json(archives.map((a) => ({ ...a, designVersion: designOf(a) })));
  } catch (err) {
    console.error("Archives fetch error:", err);
    res.status(500).json({ error: 'Failed to fetch archives' });
  }
});

// GET counts of what an archive would capture now (admin UI preview).
// Declared before /:archiveId, which would otherwise swallow "/preview".
router.get("/preview", async (req, res) => {
  try {
    const counts = await liveCounts();
    res.json(Object.fromEntries(Object.entries(counts).map(([k, v]) => [k === "feedposts" ? "feedPosts" : k, v.inScope])));
  } catch (err) {
    console.error("Archive preview error:", err);
    res.status(500).json({ error: 'Failed to get archive preview' });
  }
});

// GET single semester archive (public) - everything but Feed posts, birthdays,
// balances and the admin-only record.
router.get("/:archiveId", async (req, res) => {
  try {
    const archive = await SemesterArchive.findById(req.params.archiveId)
      .select(SemesterArchive.PUBLIC_EXCLUDE)
      .lean();
    if (!archive) {
      return res.status(404).json({ error: 'Archive not found' });
    }
    res.json({ ...archive, designVersion: designOf(archive) });
  } catch (err) {
    console.error("Archive fetch error:", err);
    res.status(500).json({ error: 'Failed to fetch archive' });
  }
});

router.get("/:archiveId/profiles", section("profiles", "profiles", (list) => (list || []).map(publicProfile)));
router.get("/:archiveId/projects", section("projects"));
router.get("/:archiveId/projects/:projectNumber", async (req, res) => {
  try {
    const projectNumber = parseInt(req.params.projectNumber);
    const archive = await SemesterArchive.findById(req.params.archiveId).select('name projects').lean();
    if (!archive) return res.status(404).json({ error: 'Archive not found' });
    res.json({
      semesterName: archive.name,
      projectNumber,
      projects: (archive.projects || []).filter(p => p.projectNumber === projectNumber)
    });
  } catch (err) {
    console.error("Archive projects fetch error:", err);
    res.status(500).json({ error: 'Failed to fetch archived projects' });
  }
});
router.get("/:archiveId/leaderboard", section("leaderboard"));
router.get("/:archiveId/forum", section("posts", "posts"));
router.get("/:archiveId/explorer", section("transactions", "transactions"));
router.get("/:archiveId/bounties", section("bounties"));
router.get("/:archiveId/predictions", section("predictions"));

// GET archived feed posts for a semester - author-free, like the live feed.
router.get("/:archiveId/feed", section("feedPosts", "posts", (list) =>
  [...(list || [])]
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .map((p, i) => ({ ...toPublicPost(p), _id: String(i) }))
));

// ==================== ADMIN ROUTES ====================

const adminGet = (handler) => [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address'),
  authenticateAdminGET,
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
    try {
      await handler(req, res);
    } catch (err) {
      console.error("Admin archive route error:", err);
      res.status(500).json({ error: 'Failed to fetch archive' });
    }
  }
];

// GET all archives for admin management, with verification status
router.get("/admin/:adminWallet", ...adminGet(async (req, res) => {
  const archives = await SemesterArchive.find()
    .select('name description archivedAt archivedBy stats designVersion verification sourceFingerprint')
    .sort({ archivedAt: -1 })
    .lean();
  const fingerprint = await sourceFingerprint();
  res.json(archives.map(({ sourceFingerprint: fp, ...a }) => ({
    ...a,
    designVersion: designOf(a),
    matchesLiveData: Boolean(fp) && fp === fingerprint
  })));
}));

// GET archived feed posts WITH authorship (admin only)
router.get("/admin/:adminWallet/feed/:archiveId", ...adminGet(async (req, res) => {
  const archive = await SemesterArchive.findById(req.params.archiveId).select('name feedPosts').lean();
  if (!archive) return res.status(404).json({ error: 'Archive not found' });
  res.json({ semesterName: archive.name, posts: archive.feedPosts });
}));

// GET the admin-only record: birthdays, Feed authorship, balances, suspected double
// sends and their review, ledger-vs-chain mismatches, the chain sync record and
// the last verification.
router.get("/admin/:adminWallet/record/:archiveId", ...adminGet(async (req, res) => {
  const archive = await SemesterArchive.findById(req.params.archiveId)
    .select('name archivedAt designVersion profiles feedPosts balances adminRecord verification sourceCounts')
    .lean();
  if (!archive) return res.status(404).json({ error: 'Archive not found' });
  res.json({ ...archive, designVersion: designOf(archive) });
}));

// POST create new semester archive (archives current site data)
//
// duplicatesReviewed / duplicatesNote: the admin's statement that the suspected
// double sends listed in Admin -> Duplicates were reviewed and left unchanged.
// Recorded in the admin-only record; nothing is marked or changed.
router.post("/create", authenticateAdmin, async (req, res) => {
  const { name, description, adminWallet, duplicatesReviewed, duplicatesNote } = req.body;

  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Semester name is required' });
  }

  try {
    if (await SemesterArchive.exists({ name: name.trim() })) {
      return res.status(400).json({ error: 'An archive with this name already exists' });
    }

    console.log('Starting semester archive creation:', name);
    const archive = await createArchive({
      name, description, archivedBy: adminWallet, duplicatesReviewed, duplicatesNote
    });

    console.log('Semester archive created successfully:', name);
    res.status(201).json({
      message: 'Semester archived successfully',
      archive: {
        _id: archive._id,
        name: archive.name,
        description: archive.description,
        archivedAt: archive.archivedAt,
        designVersion: archive.designVersion,
        stats: archive.stats
      }
    });
  } catch (err) {
    console.error("Create archive error:", err);
    res.status(500).json({ error: 'Failed to create archive: ' + err.message });
  }
});

// What must be true before the site may be cleared: an archive of exactly the
// current data exists, verify-archive passed on it (all five checks), and its
// data checks still pass right now. Returns { ok, reason, archive }.
async function clearGuard() {
  const fingerprint = await sourceFingerprint();
  const archive = await SemesterArchive.findOne({ sourceFingerprint: fingerprint }).sort({ archivedAt: -1 }).lean();
  if (!archive) {
    return { ok: false, reason: 'No archive matches the current site data. Archive the semester (or re-archive it, if anything changed since), run verify-archive, then clear.' };
  }
  const v = archive.verification;
  if (!v?.passed || v.fingerprint !== fingerprint) {
    return { ok: false, archive, reason: `Archive "${archive.name}" has not passed verify-archive. Run it, then clear.` };
  }
  const now = await verifyData(archive);
  if (!now.passed) {
    const failures = now.checks.flatMap((c) => c.failures).slice(0, 5).join('; ');
    return { ok: false, archive, reason: `Archive "${archive.name}" no longer passes its data checks: ${failures}` };
  }
  return { ok: true, archive };
}

// GET whether clear-current would run now, and why not (admin UI)
router.get("/admin/:adminWallet/clear-status", ...adminGet(async (req, res) => {
  const guard = await clearGuard();
  res.json({ ok: guard.ok, reason: guard.reason || null, archive: guard.archive ? { _id: guard.archive._id, name: guard.archive.name } : null });
}));

// POST clear current site data after archiving
router.post("/clear-current", authenticateAdmin, async (req, res) => {
  const { confirmed, adminWallet } = req.body;

  if (!confirmed) {
    return res.status(400).json({ error: 'Confirmation required to clear data' });
  }

  try {
    const guard = await clearGuard();
    if (!guard.ok) {
      return res.status(409).json({ error: guard.reason });
    }

    console.log(`Starting site data clear by admin ${adminWallet}; verified archive: ${guard.archive.name}`);

    const ADMIN_WALLET = process.env.ADMIN_WALLET?.toLowerCase();
    const profileResult = await Profile.deleteMany({ wallet: { $ne: ADMIN_WALLET } });
    const projectResult = await Project.deleteMany({});
    const postResult = await Post.deleteMany({});
    const commentResult = await Comment.deleteMany({});
    const transactionResult = await Transaction.deleteMany({});

    // Pause chain auto-sync: its saved start time belongs to the semester just
    // cleared. The next manual Sync from Chain sets a new one, which
    // lib/chainSync.js refuses to put before the newest archive.
    await SystemSettings.deleteOne({ key: SYNC_SINCE_KEY });
    // Ends an open critique and drops the semester's limit bookkeeping.
    await critique.clearAll();

    const predictionResult = await Prediction.deleteMany({});
    // Feed images stay on Cloudinary; the archive points at them.
    const feedPostResult = await FeedPost.deleteMany({});

    // Bounties and the whitelist persist across semesters.
    console.log('Site data cleared successfully');

    res.json({
      message: 'Site data cleared successfully',
      archive: guard.archive.name,
      deleted: {
        profiles: profileResult.deletedCount,
        projects: projectResult.deletedCount,
        posts: postResult.deletedCount,
        comments: commentResult.deletedCount,
        transactions: transactionResult.deletedCount,
        predictions: predictionResult.deletedCount,
        feedPosts: feedPostResult.deletedCount
      }
    });
  } catch (err) {
    console.error("Clear site data error:", err);
    res.status(500).json({ error: 'Failed to clear site data: ' + err.message });
  }
});

// POST delete an archive (admin only)
router.post("/delete", authenticateAdmin, async (req, res) => {
  const { archiveId } = req.body;

  if (!archiveId) {
    return res.status(400).json({ error: 'Archive ID is required' });
  }

  try {
    const archive = await SemesterArchive.findByIdAndDelete(archiveId);

    if (!archive) {
      return res.status(404).json({ error: 'Archive not found' });
    }

    res.json({
      message: 'Archive deleted successfully',
      deletedArchive: {
        name: archive.name,
        archivedAt: archive.archivedAt
      }
    });
  } catch (err) {
    console.error("Delete archive error:", err);
    res.status(500).json({ error: 'Failed to delete archive' });
  }
});

// POST update archive name/description
router.post("/update", authenticateAdmin, async (req, res) => {
  const { archiveId, name, description } = req.body;

  if (!archiveId) {
    return res.status(400).json({ error: 'Archive ID is required' });
  }

  try {
    const updateData = {};
    if (name) updateData.name = name.trim();
    if (description !== undefined) updateData.description = description.trim();

    const archive = await SemesterArchive.findByIdAndUpdate(
      archiveId,
      updateData,
      { new: true }
    ).select('name description archivedAt stats');

    if (!archive) {
      return res.status(404).json({ error: 'Archive not found' });
    }

    res.json({
      message: 'Archive updated successfully',
      archive
    });
  } catch (err) {
    console.error("Update archive error:", err);
    res.status(500).json({ error: 'Failed to update archive' });
  }
});

module.exports = router;
