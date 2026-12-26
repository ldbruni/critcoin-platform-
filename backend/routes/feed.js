// backend/routes/feed.js
//
// The Feed: whitelisted students post generated media at volume, and nobody
// sees who posted what except the poster (their own posts) and the instructor
// (admin routes, the database, the semester archive).
//
// The load-bearing rule: authorship is hidden by the API, not by the UI. Every
// public response is built by toPublicPost() in lib/feed.js, which carries no
// author field of any kind. Hiding it only in React would still put it in the
// network tab.
const express = require("express");
const router = express.Router();
const crypto = require("crypto");
const mongoose = require("mongoose");
const multer = require("multer");
const FeedPost = require("../models/FeedPost");
const { isWhitelisted, NOT_WHITELISTED_MESSAGE } = require("../lib/whitelist");
const { uploadImage, isAcceptedImage } = require("../lib/images");
const { getFeedConfig, computeQuota, toPublicPost } = require("../lib/feed");
const { requirePageVisible } = require("../lib/pageVisibility");
const { requireSignIn, claimsAnother } = require("../lib/session");

const MAX_IMAGES = 4;
const MAX_TEXT = 2000;
const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MINE_LIMIT = 500; // a full run at quota is ~140

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: MAX_IMAGES }, // 10MB each, like projects
  fileFilter: (req, file, cb) => {
    if (isAcceptedImage(file)) cb(null, true);
    else cb(new Error("Only image files are allowed"));
  }
});

// Cursor = "<createdAt ms>_<_id>" of the last post on the previous page.
function parseCursor(before) {
  if (!before) return null;
  const [ms, id] = String(before).split("_");
  const createdAt = new Date(Number(ms));
  if (Number.isNaN(createdAt.getTime()) || !mongoose.Types.ObjectId.isValid(id)) return undefined;
  return { createdAt, _id: new mongoose.Types.ObjectId(id) };
}

function cursorFor(post) {
  return `${new Date(post.createdAt).getTime()}_${post._id}`;
}

// While the Feed page is hidden, only the admin can read or post. The archive
// reads feed posts through routes/archive.js instead, so it ignores the switch.
router.use(requirePageVisible("feed"));

// GET the public feed, newest first. No author field of any kind.
router.get("/", async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || PAGE_SIZE, 1), MAX_PAGE_SIZE);
  const cursor = parseCursor(req.query.before);
  if (cursor === undefined) return res.status(400).json({ error: "Invalid cursor" });

  const filter = { hidden: { $ne: true } };
  if (cursor) {
    filter.$or = [
      { createdAt: { $lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }
    ];
  }

  try {
    // The projection is a second guard behind toPublicPost(): authorWallet is
    // never even read out of Mongo for this route.
    const posts = await FeedPost.find(filter, { text: 1, images: 1, createdAt: 1 })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();

    const page = posts.slice(0, limit);
    res.json({
      posts: page.map(toPublicPost),
      nextCursor: posts.length > limit ? cursorFor(page[page.length - 1]) : null
    });
  } catch (err) {
    console.error("Feed fetch error:", err);
    res.status(500).json({ error: "Failed to load the feed" });
  }
});

// POST a new feed post. Roster membership is the only requirement (no profile,
// no balance) - see ARCHITECTURE.md, "Whitelist admission".
router.post("/", requireSignIn, (req, res, next) => {
  upload.array("images", MAX_IMAGES)(req, res, (err) => {
    if (!err) return next();
    const message = err.code === "LIMIT_FILE_SIZE" ? "Each image must be 10MB or smaller"
      : err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE" ? `At most ${MAX_IMAGES} images per post`
      : err.message;
    res.status(400).json({ error: message });
  });
}, async (req, res) => {
  if (claimsAnother(req, res, req.body.wallet)) return;
  const { wallet } = req;
  const text = String(req.body.text || "").trim();
  const files = req.files || [];

  if (!text && files.length === 0) return res.status(400).json({ error: "A post needs text or an image" });
  if (text.length > MAX_TEXT) return res.status(400).json({ error: `Text is limited to ${MAX_TEXT} characters` });

  try {
    // Checked before any upload, so a rejected wallet costs no Cloudinary storage.
    if (!(await isWhitelisted(wallet))) {
      return res.status(403).json({ error: NOT_WHITELISTED_MESSAGE });
    }

    // Random public ids: the project uploader embeds the wallet in the id, and
    // the id is part of the URL. Here that would publish the author.
    const results = await Promise.all(files.map((file) =>
      uploadImage(file.buffer, {
        folder: "critcoin/feed",
        publicId: `feed_${crypto.randomBytes(12).toString("hex")}`,
        autoOrient: true,
        allowHeic: true
      })
    ));

    const post = await FeedPost.create({
      authorWallet: wallet,
      text,
      images: results.map((r) => ({ url: r.secure_url, width: r.width, height: r.height }))
    });

    res.status(201).json({ post: toPublicPost(post) });
  } catch (err) {
    console.error("Feed post error:", err);
    res.status(500).json({ error: "Failed to create post" });
  }
});

// The signed-in student's own posts, plus their quota. This is the only
// student-facing route that ties posts to a wallet, and it answers only for the
// wallet that signed in. If it took an address instead, anyone could rebuild
// the whole feed's authorship by asking for each student in turn.
router.get("/mine", requireSignIn, async (req, res) => {
  const { wallet } = req;

  try {
    const [posts, config] = await Promise.all([
      FeedPost.find({ authorWallet: wallet }, { text: 1, images: 1, createdAt: 1, hidden: 1 })
        .sort({ createdAt: -1 })
        .limit(MINE_LIMIT)
        .lean(),
      getFeedConfig()
    ]);

    res.json({
      // The poster may see their own hidden posts, marked as such.
      posts: posts.map((p) => ({ ...toPublicPost(p), hidden: Boolean(p.hidden) })),
      quota: computeQuota(posts.map((p) => p.createdAt), config)
    });
  } catch (err) {
    console.error("Feed mine error:", err);
    res.status(500).json({ error: "Failed to load your posts" });
  }
});

module.exports = router;
