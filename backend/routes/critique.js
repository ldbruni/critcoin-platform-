// What the send forms ask before and after MetaMask opens.
//
//   GET  /api/critique/status     is a critique open; signed in, also what's left
//                                 of your limit and how your recent sends are doing
//   POST /api/critique/reserve    { holdId, toWallet, amount, projectId?, confirmRepeat? }  before MetaMask opens
//   POST /api/critique/submitted  { holdId?, txHash, toWallet, amount, projectId?, replaces? }
//   POST /api/critique/release    { holdId?, txHash? }  cancelled, or failed on chain
//
// The sender is always the signed-in wallet. A student can only see, use or
// release their own part of the limit (lib/critique.js), and reporting a send
// proves nothing by itself (lib/sends.js).
const express = require("express");
const mongoose = require("mongoose");
const rateLimit = require("express-rate-limit");
const critique = require("../lib/critique");
const sends = require("../lib/sends");
const { requireSignIn, claimsAnother } = require("../lib/session");
const { SITE_MAX, countedAs } = require("../lib/rateLimits");
const router = express.Router();

const WALLET = /^0x[a-f0-9]{40}$/;
const HOLD_ID = /^[a-f0-9]{32}$/;
const text = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");
const isProjectId = (value) => !value || (typeof value === "string" && mongoose.isValidObjectId(value)); // or none
const isAmount = (value) => Number.isSafeInteger(value) && value > 0;

// Mounted ahead of the site-wide limiter, with its own: a send that can't be
// checked is refused. A signed-in wallet has its own count; requests that
// aren't signed in share their address's, and can't use up a student's.
router.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: (req) => (req.wallet ? 1000 : SITE_MAX),
  keyGenerator: countedAs,
  message: { error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false
}));
router.use(express.json({ limit: "10kb" }));

const answer = (label, fn) => async (req, res) => {
  try {
    if (claimsAnother(req, res, req.body?.fromWallet)) return;
    const result = await fn(req);
    if (result.error) return res.status(result.code || 400).json({ error: result.error });
    res.set("Cache-Control", "no-store").json(result);
  } catch (err) {
    console.error(`Critique ${label} error:`, err);
    res.status(500).json({ error: "The critique limit couldn't be checked" });
  }
};

router.get("/status", answer("status", async (req) => {
  if (req.sessionUnknown) return { code: 503, error: "Your sign-in couldn't be checked. Try again in a moment." };
  if (!req.wallet) return { signedIn: false, ...await critique.openStatus() };
  const [status, recent] = await Promise.all([critique.statusFor(req.wallet), sends.recentFor(req.wallet)]);
  return { signedIn: true, ...status, sends: recent };
}));

router.post("/reserve", requireSignIn, answer("reserve", async (req) => {
  const holdId = text(req.body.holdId);
  const toWallet = text(req.body.toWallet);
  const { amount, projectId } = req.body;
  if (!HOLD_ID.test(holdId)) return { error: "Invalid hold id" };
  if (!WALLET.test(toWallet)) return { error: "Invalid wallet address" };
  if (!isAmount(amount)) return { error: "Amount must be a positive whole number" };
  if (!isProjectId(projectId)) return { error: "Invalid project" };
  return critique.reserve({ holdId, fromWallet: req.wallet, toWallet, amount, projectId, confirmRepeat: req.body.confirmRepeat === true });
}));

router.post("/submitted", requireSignIn, answer("submitted", async (req) => {
  const holdId = text(req.body.holdId);
  const txHash = text(req.body.txHash);
  const toWallet = text(req.body.toWallet);
  const replaces = text(req.body.replaces);
  const { amount, projectId } = req.body;
  if (holdId && !HOLD_ID.test(holdId)) return { error: "Invalid hold id" };
  if (!critique.REAL_TX_HASH.test(txHash) || (replaces && !critique.REAL_TX_HASH.test(replaces))) return { error: "Invalid transaction hash" };
  if (!WALLET.test(toWallet)) return { error: "Invalid wallet address" };
  if (!isAmount(amount)) return { error: "Amount must be a positive whole number" };
  if (!isProjectId(projectId)) return { error: "Invalid project" };

  if (holdId && !(await critique.submitted(holdId, txHash, req.wallet))) return { error: "Hold not found", code: 404 };
  await sends.track({ wallet: req.wallet, txHash, toWallet, amount, projectId, replaces });
  return { ok: true };
}));

router.post("/release", requireSignIn, answer("release", async (req) => {
  const holdId = text(req.body.holdId);
  const txHash = text(req.body.txHash);
  if (holdId && !HOLD_ID.test(holdId)) return { error: "Invalid hold id" };
  if (txHash && !critique.REAL_TX_HASH.test(txHash)) return { error: "Invalid transaction hash" };
  if (!holdId && !txHash) return { error: "Nothing to release" };
  if (txHash) await sends.drop(req.wallet, txHash);
  if (holdId && !(await critique.release(holdId, req.wallet))) return { error: "Hold not found", code: 404 };
  return { ok: true };
}));

module.exports = router;
