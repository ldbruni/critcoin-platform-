// backend/routes/comments.js
const express = require("express");
const router = express.Router();
const Comment = require("../models/Comment");
const Profile = require("../models/Profiles");
const { requireSignIn, claimsAnother } = require("../lib/session");
const { isWhitelisted, NOT_WHITELISTED_MESSAGE } = require("../lib/whitelist");

// A comment as others may see it: the totals, and the viewer's own vote. Who
// else voted which way is not sent.
const forViewer = (comment, wallet) => ({
  ...comment.toObject(),
  upvotes: comment.upvotes.length,
  downvotes: comment.downvotes.length,
  myVote: !wallet ? null : comment.upvotes.includes(wallet) ? "up" : comment.downvotes.includes(wallet) ? "down" : null,
  netVotes: comment.upvotes.length - comment.downvotes.length
});

// Voting takes an active profile, as on posts.
const canVote = (wallet) => Profile.exists({ wallet, archived: { $ne: true } });
const NO_PROFILE = "Must have an active profile to vote";

// GET all comments for a post
router.get("/post/:postId", async (req, res) => {
  const { postId } = req.params;

  try {
    const comments = await Comment.find({
      postId,
      archived: { $ne: true }
    }).sort({ createdAt: -1 });

    // Enrich with profile data
    const profiles = await Profile.find({ archived: { $ne: true } });
    const profileMap = Object.fromEntries(
      profiles.map(p => [p.wallet.toLowerCase(), p])
    );

    const enrichedComments = comments.map(comment => {
      const profile = profileMap[comment.authorWallet.toLowerCase()];
      const walletAddress = comment.authorWallet;
      const displayName = profile?.name ||
        (walletAddress ? `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}` : "Unknown");

      return {
        ...forViewer(comment, req.wallet),
        authorName: displayName,
        authorPhoto: profile?.photo
      };
    });

    res.json(enrichedComments);
  } catch (err) {
    console.error("Failed to fetch comments:", err);
    res.status(500).send("Failed to fetch comments");
  }
});

// POST create a new comment
router.post("/", requireSignIn, async (req, res) => {
  if (claimsAnother(req, res, req.body.authorWallet)) return;
  const { postId, text, parentCommentId } = req.body;
  const authorWallet = req.wallet;

  if (!postId || !text || typeof text !== "string") {
    return res.status(400).send("postId and text are required");
  }

  if (text.length > 1000) {
    return res.status(400).send("Comment text must be 1000 characters or less");
  }

  try {
    // Roster membership is the only requirement to comment.
    if (!(await isWhitelisted(authorWallet))) {
      return res.status(403).send(NOT_WHITELISTED_MESSAGE);
    }

    const comment = new Comment({
      postId,
      authorWallet,
      text,
      parentCommentId: parentCommentId || null,
      upvotes: [],
      downvotes: []
    });

    await comment.save();

    // Return enriched comment
    const profile = await Profile.findOne({
      wallet: authorWallet,
      archived: { $ne: true }
    });

    const displayName = profile?.name ||
      `${authorWallet.slice(0, 6)}...${authorWallet.slice(-4)}`;

    res.json({
      ...forViewer(comment, authorWallet),
      authorName: displayName,
      authorPhoto: profile?.photo
    });
  } catch (err) {
    console.error("Failed to create comment:", err);
    res.status(500).send("Failed to create comment");
  }
});

// POST upvote/downvote a comment
router.post("/:commentId/vote", requireSignIn, async (req, res) => {
  const { commentId } = req.params;
  if (claimsAnother(req, res, req.body.wallet)) return;
  const { voteType } = req.body; // 'upvote' or 'downvote'

  if (voteType !== "upvote" && voteType !== "downvote") {
    return res.status(400).send("voteType must be 'upvote' or 'downvote'");
  }

  try {
    if (!(await canVote(req.wallet))) return res.status(403).send(NO_PROFILE);
    const comment = await Comment.findById(commentId);
    if (!comment) {
      return res.status(404).send("Comment not found");
    }

    const walletLower = req.wallet;

    // Remove from both arrays first (in case switching vote)
    comment.upvotes = comment.upvotes.filter(w => w !== walletLower);
    comment.downvotes = comment.downvotes.filter(w => w !== walletLower);

    // Add to appropriate array
    if (voteType === "upvote") {
      comment.upvotes.push(walletLower);
    } else {
      comment.downvotes.push(walletLower);
    }

    await comment.save();

    res.json({
      upvotes: comment.upvotes.length,
      downvotes: comment.downvotes.length,
      netVotes: comment.upvotes.length - comment.downvotes.length
    });
  } catch (err) {
    console.error("Failed to vote on comment:", err);
    res.status(500).send("Failed to vote on comment");
  }
});

// POST remove vote from a comment
router.post("/:commentId/unvote", requireSignIn, async (req, res) => {
  const { commentId } = req.params;
  if (claimsAnother(req, res, req.body.wallet)) return;

  try {
    if (!(await canVote(req.wallet))) return res.status(403).send(NO_PROFILE);
    const comment = await Comment.findById(commentId);
    if (!comment) {
      return res.status(404).send("Comment not found");
    }

    const walletLower = req.wallet;

    // Remove from both arrays
    comment.upvotes = comment.upvotes.filter(w => w !== walletLower);
    comment.downvotes = comment.downvotes.filter(w => w !== walletLower);

    await comment.save();

    res.json({
      upvotes: comment.upvotes.length,
      downvotes: comment.downvotes.length,
      netVotes: comment.upvotes.length - comment.downvotes.length
    });
  } catch (err) {
    console.error("Failed to remove vote:", err);
    res.status(500).send("Failed to remove vote");
  }
});

// DELETE a comment (mark as archived)
router.delete("/:commentId", requireSignIn, async (req, res) => {
  const { commentId } = req.params;
  if (claimsAnother(req, res, req.body.wallet)) return;

  try {
    const comment = await Comment.findById(commentId);
    if (!comment) {
      return res.status(404).send("Comment not found");
    }

    // Only author can delete
    if (comment.authorWallet.toLowerCase() !== req.wallet) {
      return res.status(403).send("Only comment author can delete");
    }

    comment.archived = true;
    await comment.save();

    res.json({ message: "Comment deleted successfully" });
  } catch (err) {
    console.error("Failed to delete comment:", err);
    res.status(500).send("Failed to delete comment");
  }
});

module.exports = router;
