// backend/routes/admin.js
const express = require("express");
const router = express.Router();
const { param, body, validationResult } = require('express-validator');
const { requireAdmin } = require("../lib/session");
const Profile = require("../models/Profiles");
const Post = require("../models/Post");
const Bounty = require("../models/Bounty");
const Project = require("../models/Project");
const Transaction = require("../models/Transaction");
const { GRANT_CATEGORIES } = Transaction;
const SystemSettings = require("../models/SystemSettings");
const SemesterArchive = require("../models/SemesterArchive");
const Whitelist = require("../models/Whitelist");
const FeedPost = require("../models/FeedPost");
const { normalizeWallet, listRoster } = require("../lib/whitelist");
const { getFeedConfig, computeQuota, isValidTimeZone } = require("../lib/feed");
const chain = require("../lib/chain");
const { getBalances } = require("../lib/balances");
const chainSync = require("../lib/chainSync");
const recategorize = require("../lib/recategorize");
const moveInvestment = require("../lib/moveInvestment");
const duplicates = require("../lib/duplicates");
const critique = require("../lib/critique");
const { TOGGLEABLE_PAGES, getPageVisibility, setPageVisible } = require("../lib/pageVisibility");

// Every route here is the admin's, except the two under /public/. Checked once,
// for the whole router, so a new route can't be added without it. The admin is
// the signed-in wallet (req.wallet); an address in the URL or body is ignored.
router.use((req, res, next) => (/^\/public\//i.test(req.path) ? next() : requireAdmin(req, res, next)));

// The bountyPayout grants that paid out each bounty, as { bountyId -> payouts }.
// A payout is an adminGrant like any other; this only reads its tag.
const payoutsByBounty = async (bountyIds) => {
  const grants = await Transaction.find({ type: 'adminGrant', category: 'bountyPayout', bountyId: { $in: bountyIds } })
    .sort({ timestamp: 1 }).lean();
  const profiles = await Profile.find({ wallet: { $in: grants.map((g) => g.toWallet) } }).select("wallet name").lean();
  const names = new Map(profiles.map((p) => [p.wallet.toLowerCase(), p.name]));

  const byBounty = new Map();
  for (const g of grants) {
    const key = String(g.bountyId);
    if (!byBounty.has(key)) byBounty.set(key, []);
    byBounty.get(key).push({
      name: names.get(g.toWallet) || `${g.toWallet.slice(0, 6)}...${g.toWallet.slice(-4)}`,
      amount: g.amount,
      timestamp: g.timestamp,
      txHash: g.txHash
    });
  }
  return byBounty;
};

const withPayouts = async (bounties) => {
  const byBounty = await payoutsByBounty(bounties.map((b) => b._id));
  return bounties.map((b) => ({ ...b.toObject(), payouts: byBounty.get(String(b._id)) || [] }));
};

// GET admin dashboard data
router.get("/dashboard/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const adminWallet = req.wallet;

    // Get counts for dashboard
    const totalProfiles = await Profile.countDocuments({ archived: { $ne: true } });
    const totalProfilesExcludingAdmin = await Profile.countDocuments({ 
      archived: { $ne: true },
      wallet: { $ne: adminWallet }
    });
    const archivedProfiles = await Profile.countDocuments({ archived: true });
    const totalPosts = await Post.countDocuments();
    const hiddenPosts = await Post.countDocuments({ hidden: true });
    const totalBounties = await Bounty.countDocuments();
    const activeBounties = await Bounty.countDocuments({ status: 'active' });
    const totalProjects = await Project.countDocuments();
    const archivedProjects = await Project.countDocuments({ archived: true });
    // Shown at the top of the Admin page: investments are credited to this project.
    const activeCritique = await SystemSettings.findOne({ key: chainSync.ACTIVE_PROJECT_KEY }).lean();

    res.json({
      activeCritique: activeCritique
        ? { project: activeCritique.value, updatedAt: activeCritique.updatedAt }
        : { project: null, updatedAt: null },
      // Whether a critique is open, and any student over its limit.
      ...await critique.adminSummary(),
      // Without a saved start time the auto-sync is paused, so sends made outside
      // the site aren't imported and can't count toward the limit.
      chainSyncOn: Boolean((await chainSync.getSyncSettings()).since),
      profiles: { 
        total: totalProfiles, 
        totalExcludingAdmin: totalProfilesExcludingAdmin,
        archived: archivedProfiles 
      },
      posts: { total: totalPosts, hidden: hiddenPosts },
      bounties: { total: totalBounties, active: activeBounties },
      projects: { total: totalProjects, archived: archivedProjects }
    });
  } catch (err) {
    console.error("Dashboard fetch error:", err);
    const isDevelopment = process.env.NODE_ENV === 'development';
    res.status(500).json({ 
      error: isDevelopment ? err.message : 'Server error' 
    });
  }
});

// GET all profiles for admin management
router.get("/profiles/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const profiles = await Profile.find().sort({ createdAt: -1 });
    res.json(profiles);
  } catch (err) {
    console.error("Profiles fetch error:", err);
    const isDevelopment = process.env.NODE_ENV === 'development';
    res.status(500).json({ 
      error: isDevelopment ? err.message : 'Server error' 
    });
  }
});

// POST archive/unarchive profile
router.post("/profiles/archive", async (req, res) => {
  const { wallet, archive } = req.body;
  
  if (!wallet) {
    return res.status(400).send("Wallet required");
  }

  try {
    const profile = await Profile.findOneAndUpdate(
      { wallet: wallet.toLowerCase() },
      { archived: archive },
      { new: true }
    );
    
    if (!profile) {
      return res.status(404).send("Profile not found");
    }

    res.json({ 
      message: `Profile ${archive ? 'archived' : 'unarchived'} successfully`,
      profile 
    });
  } catch (err) {
    console.error("Archive profile error:", err);
    const isDevelopment = process.env.NODE_ENV === 'development';
    res.status(500).json({ 
      error: isDevelopment ? err.message : 'Database error' 
    });
  }
});

// GET all posts for admin management
router.get("/posts/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const posts = await Post.find().sort({ createdAt: -1 });
    
    // Enrich with profile data
    const profiles = await Profile.find();
    const profileMap = Object.fromEntries(
      profiles.map(p => [p.wallet.toLowerCase(), p])
    );

    const enrichedPosts = posts.map(post => {
      const profile = profileMap[post.authorWallet?.toLowerCase()];
      return {
        ...post.toObject(),
        authorName: profile?.name || post.authorWallet || "Unknown"
      };
    });

    res.json(enrichedPosts);
  } catch (err) {
    console.error("Posts fetch error:", err);
    const isDevelopment = process.env.NODE_ENV === 'development';
    res.status(500).json({ 
      error: isDevelopment ? err.message : 'Server error' 
    });
  }
});

// POST hide/unhide post
router.post("/posts/hide", async (req, res) => {
  const { postId, hide } = req.body;
  
  if (!postId) {
    return res.status(400).send("Post ID required");
  }

  try {
    const post = await Post.findByIdAndUpdate(
      postId,
      { hidden: hide },
      { new: true }
    );
    
    if (!post) {
      return res.status(404).send("Post not found");
    }

    res.json({ 
      message: `Post ${hide ? 'hidden' : 'unhidden'} successfully`,
      post 
    });
  } catch (err) {
    console.error("Hide post error:", err);
    const isDevelopment = process.env.NODE_ENV === 'development';
    res.status(500).json({ 
      error: isDevelopment ? err.message : 'Database error' 
    });
  }
});

// GET all bounties
router.get("/bounties/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const bounties = await Bounty.find().sort({ createdAt: -1 });
    res.json(await withPayouts(bounties));
  } catch (err) {
    console.error("Bounties fetch error:", err);
    res.status(500).send("Server error");
  }
});

// POST create bounty
router.post("/bounties", async (req, res) => {
  const { title, description, reward } = req.body;
  
  if (!title || !description || !reward) {
    return res.status(400).send("Missing required fields");
  }

  try {
    const bounty = new Bounty({
      title,
      description,
      reward: Number(reward),
      createdBy: req.wallet
    });
    
    await bounty.save();
    res.status(201).json(bounty);
  } catch (err) {
    console.error("Create bounty error:", err);
    res.status(500).send("Database error");
  }
});

// POST update bounty
router.post("/bounties/update", async (req, res) => {
  const { bountyId, title, description, reward } = req.body;
  
  if (!bountyId) {
    return res.status(400).send("Bounty ID required");
  }

  try {
    const updateData = { updatedAt: new Date() };
    if (title) updateData.title = title;
    if (description) updateData.description = description;
    if (reward) updateData.reward = Number(reward);

    const bounty = await Bounty.findByIdAndUpdate(
      bountyId,
      updateData,
      { new: true }
    );
    
    if (!bounty) {
      return res.status(404).send("Bounty not found");
    }

    res.json({ message: "Bounty updated successfully", bounty });
  } catch (err) {
    console.error("Update bounty error:", err);
    res.status(500).send("Database error");
  }
});

// POST cross out bounty
router.post("/bounties/cross-out", async (req, res) => {
  const { bountyId, crossOut } = req.body;
  
  if (!bountyId) {
    return res.status(400).send("Bounty ID required");
  }

  try {
    const updateData = {
      crossedOut: crossOut,
      updatedAt: new Date()
    };
    
    if (crossOut) {
      updateData.crossedOutBy = req.wallet;
      updateData.crossedOutAt = new Date();
      updateData.status = 'crossed_out';
    } else {
      updateData.crossedOutBy = null;
      updateData.crossedOutAt = null;
      updateData.status = 'active';
    }

    const bounty = await Bounty.findByIdAndUpdate(
      bountyId,
      updateData,
      { new: true }
    );
    
    if (!bounty) {
      return res.status(404).send("Bounty not found");
    }

    res.json({ 
      message: `Bounty ${crossOut ? 'crossed out' : 'restored'} successfully`,
      bounty 
    });
  } catch (err) {
    console.error("Cross out bounty error:", err);
    res.status(500).send("Database error");
  }
});

// POST delete bounty
router.post("/bounties/delete", async (req, res) => {
  const { bountyId } = req.body;
  
  if (!bountyId) {
    return res.status(400).send("Bounty ID required");
  }

  try {
    const bounty = await Bounty.findByIdAndDelete(bountyId);
    
    if (!bounty) {
      return res.status(404).send("Bounty not found");
    }

    res.json({ 
      message: "Bounty deleted successfully",
      deletedBounty: bounty 
    });
  } catch (err) {
    console.error("Delete bounty error:", err);
    const isDevelopment = process.env.NODE_ENV === 'development';
    res.status(500).json({ 
      error: isDevelopment ? err.message : 'Database error' 
    });
  }
});

// ---------------------------------------------------------------------------
// Deploy CritCoin - the profile checklist
//
// The deploy itself runs entirely in the admin's browser: MetaMask preflights
// and signs each transfer, and the Etherscan sync imports them as adminGrant
// rows. The backend only supplies the checklist - read-only, no RPC.
//
//   GET /deploy/roster/:adminWallet  active profiles + adminGrants received
// ---------------------------------------------------------------------------
router.get("/deploy/roster/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  try {
    const profiles = await Profile.find({ archived: { $ne: true } })
      .select("wallet name").sort({ name: 1 }).lean();
    const wallets = profiles.map((p) => p.wallet.toLowerCase());

    // Transactions are cleared at each semester reset, so every adminGrant
    // still in the ledger was received this semester.
    const grants = await Transaction.aggregate([
      { $match: { type: 'adminGrant', toWallet: { $in: wallets } } },
      { $group: { _id: "$toWallet", amount: { $sum: "$amount" }, count: { $sum: 1 }, hashes: { $push: "$txHash" } } }
    ]);
    const byWallet = new Map(grants.map((g) => [g._id, g]));

    const admin = process.env.ADMIN_WALLET.toLowerCase();
    res.json({
      students: profiles.map((p) => {
        const wallet = p.wallet.toLowerCase();
        const grant = byWallet.get(wallet);
        return {
          wallet,
          name: p.name,
          isAdmin: wallet === admin,
          granted: grant ? grant.amount : 0,
          grantCount: grant ? grant.count : 0,
          // Lets the browser tell which of its sends the sync has imported.
          grantHashes: grant ? grant.hashes.filter(Boolean) : []
        };
      })
    });
  } catch (err) {
    console.error("Deploy roster error:", err);
    res.status(500).json({ error: "Failed to load the deploy roster" });
  }
});

// Site balance vs on-chain balance for every active profile, for the checklist's
// balance columns. Site balances come from lib/balances.js, the same figures
// students see; on-chain balances are summed from the Etherscan transfer list
// (chainSync.balanceCheck), never from an RPC. Read-only: a difference is
// shown to the admin, never corrected.
router.get("/deploy/balances/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  try {
    let chainError = null;
    let transfers = null;
    if (!chainSync.isConfigured()) {
      chainError = "ETHERSCAN_API_KEY is not set on the server";
    } else {
      try {
        transfers = await chainSync.fetchAllTransfers();
      } catch (err) {
        chainError = err.message;
      }
    }

    const { rows } = await chainSync.balanceCheck(transfers || []);
    res.json({
      chainAvailable: Boolean(transfers),
      chainError,
      rows: transfers ? rows : rows.map((r) => ({ ...r, chainBalance: null, drift: null })),
      checkedAt: new Date().toISOString()
    });
  } catch (err) {
    console.error("Deploy balances error:", err);
    res.status(500).json({ error: "Failed to load balances" });
  }
});

// ---------------------------------------------------------------------------
// Admin grants: categorize as distribution or bounty payout
//
// Tagging changes only the label. A bountyPayout is still an adminGrant: it
// counts toward balance and never toward investments, the leaderboard or the
// 24-hour stats. The sync never updates an existing row, so tags survive it.
//
//   GET  /grants/:adminWallet   every adminGrant, newest first
//   POST /grants/category       { transactionId, category, bountyId? }
// ---------------------------------------------------------------------------
router.get("/grants/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  try {
    const grants = await Transaction.find({ type: 'adminGrant' }).sort({ timestamp: -1 }).lean();
    const profiles = await Profile.find({ wallet: { $in: grants.map((g) => g.toWallet) } }).select("wallet name").lean();
    const names = new Map(profiles.map((p) => [p.wallet.toLowerCase(), p.name]));
    res.json(grants.map((g) => ({
      _id: g._id,
      txHash: g.txHash,
      hashFabricated: g.hashFabricated,
      toWallet: g.toWallet,
      toName: names.get(g.toWallet) || null,
      amount: g.amount,
      timestamp: g.timestamp,
      category: g.category || 'distribution',
      bountyId: g.bountyId || null,
      critiqueProject: g.critiqueProject || null
    })));
  } catch (err) {
    console.error("Grants fetch error:", err);
    res.status(500).json({ error: "Failed to fetch admin grants" });
  }
});

router.post("/grants/category", async (req, res) => {
  const { transactionId, category, bountyId } = req.body;

  if (!GRANT_CATEGORIES.includes(category)) {
    return res.status(400).json({ error: `Category must be one of: ${GRANT_CATEGORIES.join(', ')}` });
  }
  try {
    const update = { category, bountyId: null };
    if (category === 'bountyPayout' && bountyId) {
      if (!(await Bounty.exists({ _id: bountyId }))) {
        return res.status(404).json({ error: "Bounty not found" });
      }
      update.bountyId = bountyId;
    }

    const grant = await Transaction.findOneAndUpdate(
      { _id: transactionId, type: 'adminGrant' },
      { $set: update },
      { new: true }
    );
    if (!grant) return res.status(404).json({ error: "Admin grant not found" });
    res.json({ grant });
  } catch (err) {
    if (err.name === 'CastError') return res.status(400).json({ error: "Invalid id" });
    console.error("Grant category error:", err);
    res.status(500).json({ error: "Failed to update grant category" });
  }
});

// ---------------------------------------------------------------------------
// GET reconciliation report - DIAGNOSTIC ONLY
//
// Compares the authoritative database ledger against live on-chain balances and
// reports the difference. This endpoint is strictly read-only: it must never
// write to the database and never send a transaction. Drift is surfaced here so
// a human can decide what to do; it is never auto-corrected. See CLAUDE.md.
// ---------------------------------------------------------------------------
router.get("/reconcile/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const profiles = await Profile.find({ archived: { $ne: true } }).sort({ name: 1 });
    const balances = await getBalances(profiles.map((p) => p.wallet));

    const chainAvailable = chain.isConfigured();

    const students = await Promise.all(
      profiles.map(async (profile) => {
        const address = profile.wallet.toLowerCase();
        const db = balances.get(address)?.balance ?? 0;
        const onChain = chainAvailable ? await chain.getCritBalance(address) : null;

        return {
          name: profile.name,
          wallet: address,
          dbBalance: db,
          chainBalance: onChain,
          // Positive drift means the ledger credits more than the chain holds.
          drift: onChain === null ? null : db - onChain
        };
      })
    );

    const [missingHashes, fabricatedHashes] = await Promise.all([
      Transaction.countDocuments({ txHash: null }),
      Transaction.countDocuments({ hashFabricated: true })
    ]);

    res.json({
      // False when SEPOLIA_RPC_URL is unset or the RPC is unreachable. Database
      // numbers are still returned; chainBalance and drift come back null.
      // With an empty roster there is nothing to probe, so configuration alone
      // decides.
      chainAvailable: chainAvailable &&
        (students.length === 0 || students.some((s) => s.chainBalance !== null)),
      contractAddress: chain.contractAddress,
      students,
      transactionHashes: {
        missing: missingHashes,
        fabricated: fabricatedHashes
      },
      generatedAt: new Date().toISOString()
    });
  } catch (err) {
    console.error("Reconcile error:", err);
    res.status(500).json({ error: "Failed to build reconciliation report" });
  }
});

// ---------------------------------------------------------------------------
// Sync from Chain: import on-chain CritCoin transfers as Transaction rows
//
// Reads transfers from the Etherscan API (no RPC). Preview writes nothing;
// commit imports, saves the active critique project and start time, and those
// settings drive the automatic sync from then on. See lib/chainSync.js.
//
//   GET  /chain-sync/status/:adminWallet   saved settings, last auto-sync
//   GET  /chain-sync/preview/:adminWallet  ?since=ISO&project=N - no writes
//   POST /chain-sync/commit                { since, project }
//   POST /chain-sync/run                   import now, with the saved settings
// ---------------------------------------------------------------------------

const parseSyncParams = (since, project) => {
  const sinceDate = new Date(since);
  const activeProject = parseInt(project, 10);
  if (!since || isNaN(sinceDate.getTime())) return { error: "A valid start time is required" };
  if (!(activeProject >= 1 && activeProject <= 5)) return { error: "Active critique project must be 1-5" };
  return { since: sinceDate.toISOString(), activeProject };
};

router.get("/chain-sync/status/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  try {
    res.json({
      configured: chainSync.isConfigured(),
      settings: await chainSync.getSyncSettings(),
      lastAutoSync: chainSync.getLastAutoSync()
    });
  } catch (err) {
    console.error("Chain sync status error:", err);
    res.status(500).json({ error: "Failed to fetch chain sync status" });
  }
});

router.get("/chain-sync/preview/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const params = parseSyncParams(req.query.since, req.query.project);
  if (params.error) return res.status(400).json({ error: params.error });

  try {
    res.json(await chainSync.planSync(params));
  } catch (err) {
    console.error("Chain sync preview error:", err);
    res.status(502).json({ error: `Chain sync preview failed: ${err.message}` });
  }
});

router.post("/chain-sync/commit", async (req, res) => {
  const params = parseSyncParams(req.body.since, req.body.project);
  if (params.error) return res.status(400).json({ error: params.error });

  try {
    // A start time before the newest archive would re-import an archived
    // semester's transfers once its students' profiles exist again (the
    // whitelist persists). Preview stays open; committing is refused.
    const newest = await SemesterArchive.findOne().sort({ archivedAt: -1 }).select("name archivedAt").lean();
    if (newest && new Date(params.since) < newest.archivedAt) {
      return res.status(400).json({
        error: `Start time is before the "${newest.name}" archive (${newest.archivedAt.toISOString()}). Choose a time after it.`
      });
    }
    const result = await chainSync.commitSync(params);
    await chainSync.saveSyncSettings(params, req.wallet);
    res.json({ ...result, overLimit: await critique.overLimit() });
  } catch (err) {
    console.error("Chain sync commit error:", err);
    res.status(502).json({ error: `Chain sync failed: ${err.message}` });
  }
});

// Open a critique (lib/critique.js): sets the active critique project and starts
// everyone's 10,000 limit. The deploy screen calls this after the admin confirms
// and before the first transfer. Already open for that project: nothing changes.
router.post("/critique/open", async (req, res) => {
  const project = parseInt(req.body.project, 10);
  if (!(project >= 1 && project <= 5)) {
    return res.status(400).json({ error: "Critique project must be 1-5" });
  }
  try {
    const saved = await chainSync.setActiveProject(project, req.wallet);
    const { opened } = await critique.open(project, req.wallet);
    res.json({ opened, activeCritique: { project: saved.value, updatedAt: saved.updatedAt }, ...await critique.adminSummary() });
  } catch (err) {
    console.error("Open critique error:", err);
    res.status(500).json({ error: "Failed to open the critique" });
  }
});

// The critique as it happens, for the Admin page during class: each student's
// figures, sends that are waiting or failed, and when the chain last synced.
// Read-only.
router.get("/critique/live", async (req, res) => {
  try {
    const { since } = await chainSync.getSyncSettings();
    res.json({
      ...await critique.live(),
      sync: { on: Boolean(since), configured: chainSync.isConfigured(), last: chainSync.getLastAutoSync() }
    });
  } catch (err) {
    console.error("Live critique error:", err);
    res.status(500).json({ error: "Failed to load the critique" });
  }
});

// End the open critique: sending has no limit again. The active critique project
// stays, because the sync still needs it to credit investments.
router.post("/critique/end", async (req, res) => {
  try {
    const ended = await critique.end(req.wallet);
    res.json({ ended: ended ? ended.projectNumber : null, ...await critique.adminSummary() });
  } catch (err) {
    console.error("End critique error:", err);
    res.status(500).json({ error: "Failed to end the critique" });
  }
});

// Run the sync now with the saved settings - what the auto-sync does, on demand.
// Used right after a browser deploy so the grants appear without the 5-minute wait.
router.post("/chain-sync/run", async (req, res) => {
  try {
    const settings = await chainSync.getSyncSettings();
    if (!settings.activeProject || !settings.since) {
      return res.status(409).json({ error: "Sync from Chain has never been confirmed - run it once from its tab first" });
    }
    const result = await chainSync.commitSync(settings);
    res.json({ ...result, overLimit: await critique.overLimit() });
  } catch (err) {
    console.error("Chain sync run error:", err);
    res.status(502).json({ error: `Chain sync failed: ${err.message}` });
  }
});

// POST manual adjustment: a ledger-only correction for a mistake that cannot be
// fixed on-chain. Positive credits the wallet, negative debits it. Affects
// balance only; never counts as an investment.
router.post("/ledger/adjust", async (req, res) => {
  const { wallet, amount, note } = req.body;
  const address = String(wallet || '').toLowerCase();
  const value = Number(amount);

  if (!/^0x[a-f0-9]{40}$/.test(address)) {
    return res.status(400).json({ error: "Invalid wallet address" });
  }
  if (!Number.isSafeInteger(value) || value === 0) {
    return res.status(400).json({ error: "Amount must be a non-zero whole number" });
  }
  if (!note || !String(note).trim()) {
    return res.status(400).json({ error: "A note is required" });
  }

  try {
    if (!(await Profile.exists({ wallet: address }))) {
      return res.status(404).json({ error: "No profile for that wallet" });
    }
    const transaction = await Transaction.create({
      fromWallet: value > 0 ? 'system' : address,
      toWallet: value > 0 ? address : 'system',
      amount: Math.abs(value),
      type: 'manualAdjustment',
      description: `Manual adjustment: ${String(note).trim()}`,
      txHash: null
    });
    res.json({ transaction, balance: (await getBalances([address])).get(address).balance });
  } catch (err) {
    console.error("Manual adjustment error:", err);
    res.status(500).json({ error: "Failed to record adjustment" });
  }
});

// ---------------------------------------------------------------------------
// Recategorize manual adjustments as investments (see lib/recategorize.js)
//
// Preview writes nothing; commit writes exactly what the preview showed.
//   POST /recategorize/preview      { ids, investor?, recipient?, project?, amount? }
//   POST /recategorize/commit       same body
//   POST /recategorize/undo/preview { transactionId }
//   POST /recategorize/undo/commit  { transactionId }
// ---------------------------------------------------------------------------
const recategorizeRoute = (fn, label) => async (req, res) => {
  try {
    res.json(await fn(req.body));
  } catch (err) {
    if (err instanceof recategorize.RecategorizeError) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error(`${label} error:`, err);
    res.status(500).json({ error: `${label} failed` });
  }
};

router.post("/recategorize/preview", recategorizeRoute(recategorize.planRecategorize, "Recategorize preview"));
router.post("/recategorize/commit", recategorizeRoute(recategorize.commitRecategorize, "Recategorize"));
router.post("/recategorize/undo/preview", recategorizeRoute(recategorize.planUndo, "Undo preview"));
router.post("/recategorize/undo/commit", recategorizeRoute(recategorize.commitUndo, "Undo recategorization"));

// ---------------------------------------------------------------------------
// Change which project an investment is credited to (see lib/moveInvestment.js)
//
//   POST /investments/move/preview { transactionId, projectNumber }
//   POST /investments/move/commit  same body
// Balances never change; only relatedId and the two project totals.
// ---------------------------------------------------------------------------
const moveRoute = (commit) => async (req, res) => {
  const input = { moves: [{ transactionId: req.body.transactionId, projectNumber: req.body.projectNumber }] };
  try {
    res.json(commit
      ? await moveInvestment.commitMove(input, req.wallet)
      : await moveInvestment.planMove(input));
  } catch (err) {
    if (err instanceof moveInvestment.MoveError) return res.status(err.status).json({ error: err.message });
    console.error("Change project error:", err);
    res.status(500).json({ error: "Change project failed" });
  }
};

router.post("/investments/move/preview", moveRoute(false));
router.post("/investments/move/commit", moveRoute(true));

// ---------------------------------------------------------------------------
// Mark an imported investment as an accidental double send (lib/duplicates.js)
//
//   GET  /duplicates/:adminWallet          suspected + already marked
//   POST /duplicates/preview               { transactionId, adjustmentIds? }
//   POST /duplicates/commit                same body
//   POST /duplicates/undo/preview          { transactionId }
//   POST /duplicates/undo/commit           { transactionId }
// ---------------------------------------------------------------------------
router.get("/duplicates/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  try {
    res.json(await duplicates.listSuspected());
  } catch (err) {
    console.error("Suspected duplicates error:", err);
    res.status(500).json({ error: "Failed to list suspected duplicates" });
  }
});

const duplicateRoute = (fn, label) => async (req, res) => {
  try {
    res.json(await fn({ transactionId: req.body.transactionId, adjustmentIds: req.body.adjustmentIds }, req.wallet));
  } catch (err) {
    if (err instanceof duplicates.DuplicateError) return res.status(err.status).json({ error: err.message });
    console.error(`${label} error:`, err);
    res.status(500).json({ error: `${label} failed` });
  }
};

router.post("/duplicates/preview", duplicateRoute(duplicates.planMark, "Duplicate preview"));
router.post("/duplicates/commit", duplicateRoute(duplicates.commitMark, "Mark as duplicate"));
router.post("/duplicates/undo/preview", duplicateRoute(duplicates.planUnmark, "Undo duplicate preview"));
router.post("/duplicates/undo/commit", duplicateRoute(duplicates.commitUnmark, "Undo duplicate"));

// GET all projects for admin management
router.get("/projects/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const projects = await Project.find().sort({ createdAt: -1 });
    
    // Enrich with profile data
    const profiles = await Profile.find();
    const profileMap = Object.fromEntries(
      profiles.map(p => [p.wallet.toLowerCase(), p])
    );

    const enrichedProjects = projects.map(project => {
      const profile = profileMap[project.authorWallet?.toLowerCase()];
      return {
        ...project.toObject(),
        authorName: profile?.name || project.authorWallet || "Unknown"
      };
    });

    res.json(enrichedProjects);
  } catch (err) {
    console.error("Projects fetch error:", err);
    res.status(500).send("Server error");
  }
});

// POST archive/unarchive project
router.post("/projects/archive", async (req, res) => {
  const { projectId, archive } = req.body;
  
  if (!projectId) {
    return res.status(400).send("Project ID required");
  }

  try {
    const project = await Project.findByIdAndUpdate(
      projectId,
      { archived: archive },
      { new: true }
    );
    
    if (!project) {
      return res.status(404).send("Project not found");
    }

    res.json({ 
      message: `Project ${archive ? 'archived' : 'unarchived'} successfully`,
      project 
    });
  } catch (err) {
    console.error("Archive project error:", err);
    res.status(500).send("Database error");
  }
});

// GET The Feed with full authorship, plus each poster's quota. The public feed
// never carries the author; this is the instructor's normal view of the same
// rows. Hidden posts are included and flagged.
router.get("/feed/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const [posts, profiles, roster, config] = await Promise.all([
      FeedPost.find().sort({ createdAt: -1 }).lean(),
      Profile.find().lean(),
      listRoster(),
      getFeedConfig()
    ]);
    const nameByWallet = Object.fromEntries(
      profiles.map(p => [p.wallet.toLowerCase(), p.name])
    );
    const labelByWallet = Object.fromEntries(
      roster.map(w => [w.wallet, w.label])
    );
    const displayName = (wallet) => nameByWallet[wallet] || labelByWallet[wallet] || wallet;

    const createdAtsByAuthor = {};
    posts.forEach(p => {
      (createdAtsByAuthor[p.authorWallet] = createdAtsByAuthor[p.authorWallet] || []).push(p.createdAt);
    });

    // Every roster member appears, including those who have not posted.
    const authors = new Set([...roster.map(w => w.wallet), ...Object.keys(createdAtsByAuthor)]);
    const quotas = [...authors].map(wallet => ({
      authorWallet: wallet,
      authorName: displayName(wallet),
      ...computeQuota(createdAtsByAuthor[wallet] || [], config)
    })).sort((a, b) => a.authorName.localeCompare(b.authorName));

    res.json({
      config,
      quotas,
      posts: posts.map(p => ({ ...p, authorName: displayName(p.authorWallet) }))
    });
  } catch (err) {
    console.error("Feed admin fetch error:", err);
    res.status(500).send("Server error");
  }
});

// POST The Feed's run configuration, all four keys under one signature
router.post("/feed/settings", async (req, res) => {
  const { runStart, runDays, dailyTarget, timeZone } = req.body;

  if (runStart && !/^\d{4}-\d{2}-\d{2}$/.test(runStart)) {
    return res.status(400).json({ error: "Run start must be a YYYY-MM-DD date" });
  }
  const days = parseInt(runDays, 10);
  const target = parseInt(dailyTarget, 10);
  if (!(days > 0 && days <= 366) || !(target > 0 && target <= 1000)) {
    return res.status(400).json({ error: "Run days and daily target must be positive whole numbers" });
  }
  if (!isValidTimeZone(timeZone)) {
    return res.status(400).json({ error: "Unknown time zone - use an IANA name like America/New_York" });
  }

  try {
    const values = { feedRunStart: runStart || null, feedRunDays: days, feedDailyTarget: target, feedTimeZone: timeZone };
    await Promise.all(Object.entries(values).map(([key, value]) =>
      SystemSettings.findOneAndUpdate(
        { key },
        { value, updatedAt: new Date(), updatedBy: req.wallet },
        { upsert: true }
      )
    ));
    res.json({ message: "Feed settings updated", config: await getFeedConfig() });
  } catch (err) {
    console.error("Feed settings error:", err);
    res.status(500).send("Database error");
  }
});

// POST hide/unhide a feed post
router.post("/feed/hide", async (req, res) => {
  const { postId, hide } = req.body;

  if (!postId) {
    return res.status(400).send("Post ID required");
  }

  try {
    const post = await FeedPost.findByIdAndUpdate(
      postId,
      { hidden: Boolean(hide), hiddenAt: hide ? new Date() : null },
      { new: true }
    );

    if (!post) {
      return res.status(404).send("Post not found");
    }

    res.json({ message: `Feed post ${hide ? 'hidden' : 'unhidden'} successfully`, post });
  } catch (err) {
    console.error("Hide feed post error:", err);
    res.status(500).send("Database error");
  }
});

// GET system settings
router.get("/settings/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const settings = await SystemSettings.find();
    const settingsObj = {};
    settings.forEach(setting => {
      settingsObj[setting.key] = setting.value;
    });
    
    res.json(settingsObj);
  } catch (err) {
    console.error("Settings fetch error:", err);
    res.status(500).send("Server error");
  }
});

// POST update system setting
router.post("/settings", async (req, res) => {
  const { key, value } = req.body;
  
  if (!key) {
    return res.status(400).send("Setting key required");
  }

  try {
    await SystemSettings.findOneAndUpdate(
      { key },
      { 
        value, 
        updatedAt: new Date(),
        updatedBy: req.wallet
      },
      { upsert: true, new: true }
    );
    
    res.json({ message: `Setting ${key} updated successfully` });
  } catch (err) {
    console.error("Update setting error:", err);
    res.status(500).send("Database error");
  }
});

// POST show or hide a live page for students
router.post("/page-visibility", async (req, res) => {
  const { page, visible } = req.body;

  if (!TOGGLEABLE_PAGES[page] || typeof visible !== "boolean") {
    return res.status(400).json({ error: "Unknown page or invalid visibility" });
  }

  try {
    const visibility = await setPageVisible(page, visible, req.wallet);
    res.json({ message: `${TOGGLEABLE_PAGES[page]} is now ${visible ? "visible to" : "hidden from"} students`, visibility });
  } catch (err) {
    console.error("Page visibility error:", err);
    res.status(500).send("Database error");
  }
});

// GET whitelist
router.get("/whitelist/:adminWallet", [
  param('adminWallet').isEthereumAddress().withMessage('Invalid wallet address')
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  try {
    const whitelist = await Whitelist.find().sort({ addedAt: -1 });
    res.json(whitelist);
  } catch (err) {
    console.error("Whitelist fetch error:", err);
    res.status(500).send("Server error");
  }
});

// POST add wallet to whitelist
router.post("/whitelist/add", async (req, res) => {
  const { wallet, label, notes } = req.body;
  
  if (!wallet) {
    return res.status(400).send("Wallet address required");
  }

  // Reject malformed addresses here rather than storing a roster entry that
  // could never match a real wallet.
  if (!/^0x[a-fA-F0-9]{40}$/.test(String(wallet).trim())) {
    return res.status(400).send("Invalid Ethereum address");
  }

  try {
    const whitelistEntry = new Whitelist({
      wallet: normalizeWallet(wallet),
      label: label || "",
      addedBy: req.wallet,
      notes: notes || ""
    });
    
    await whitelistEntry.save();
    res.json({ message: "Wallet added to whitelist successfully" });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).send("Wallet already whitelisted");
    }
    console.error("Add to whitelist error:", err);
    res.status(500).send("Database error");
  }
});

// POST remove wallet from whitelist
router.post("/whitelist/remove", async (req, res) => {
  const { wallet } = req.body;
  
  if (!wallet) {
    return res.status(400).send("Wallet address required");
  }

  try {
    const result = await Whitelist.findOneAndDelete({
      wallet: normalizeWallet(wallet)
    });
    
    if (!result) {
      return res.status(404).send("Wallet not found in whitelist");
    }
    
    res.json({ message: "Wallet removed from whitelist successfully" });
  } catch (err) {
    console.error("Remove from whitelist error:", err);
    res.status(500).send("Database error");
  }
});

// Public endpoint - which toggleable pages students can see (nav + route gate)
router.get("/public/page-visibility", async (req, res) => {
  try {
    res.json({ pages: TOGGLEABLE_PAGES, visibility: await getPageVisibility() });
  } catch (err) {
    console.error("Page visibility fetch error:", err);
    res.status(500).json({ error: "Failed to fetch page visibility" });
  }
});

// Public endpoint - GET active bounties (non-admin)
router.get("/public/bounties", async (req, res) => {
  try {
    console.log("🎯 Fetching public bounties...");
    // Only show active, non-crossed-out bounties to the public
    const bounties = await Bounty.find({ 
      status: 'active',
      crossedOut: { $ne: true }
    }).sort({ createdAt: -1 });
    console.log(`🎯 Found ${bounties.length} public bounties`);

    res.json(await withPayouts(bounties));
  } catch (err) {
    console.error("❌ Public bounties fetch error:", err);
    res.status(500).send("Failed to fetch bounties");
  }
});

module.exports = router;
