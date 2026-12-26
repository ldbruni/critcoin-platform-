// The critique investment limit, as the send forms use it (lib/critique.js).
//
//   GET  /api/critique/status/:wallet  is a critique open, and what's left
//   POST /api/critique/reserve         { holdId, fromWallet, toWallet, amount, confirmRepeat? }
//   POST /api/critique/submitted       { holdId, txHash }
//   POST /api/critique/release         { holdId }
//
// Like every student write on main, `fromWallet` is the claimed address.
const express = require("express");
const rateLimit = require("express-rate-limit");
const critique = require("../lib/critique");
const { clientAddress } = require("../lib/rateLimits");
const router = express.Router();

const WALLET = /^0x[a-f0-9]{40}$/;
const HOLD_ID = /^[a-f0-9]{32}$/;
const text = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");

// Mounted ahead of the site-wide limiter, with its own. That one counts
// per address, which a whole class can share, and a send that can't be checked is
// refused. This one counts per wallet.
router.use(express.json({ limit: "10kb" }));
router.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  keyGenerator: (req) => text(req.body?.fromWallet) || text(req.body?.holdId) || text(req.path.split("/")[2]) || clientAddress(req),
  message: { error: "Too many requests, please try again later" },
  standardHeaders: true,
  legacyHeaders: false
}));

const answer = (label, fn) => async (req, res) => {
  try {
    const result = await fn(req);
    if (result.error) return res.status(result.code || 400).json({ error: result.error });
    res.set("Cache-Control", "no-store").json(result);
  } catch (err) {
    console.error(`Critique ${label} error:`, err);
    res.status(500).json({ error: "The critique limit couldn't be checked" });
  }
};

router.get("/status/:wallet", answer("status", async (req) => {
  const wallet = text(req.params.wallet);
  if (!WALLET.test(wallet)) return { error: "Invalid wallet address" };
  return critique.statusFor(wallet);
}));

router.post("/reserve", answer("reserve", async (req) => {
  const holdId = text(req.body.holdId);
  const fromWallet = text(req.body.fromWallet);
  const toWallet = text(req.body.toWallet);
  const { amount } = req.body;
  if (!HOLD_ID.test(holdId)) return { error: "Invalid hold id" };
  if (!WALLET.test(fromWallet) || !WALLET.test(toWallet)) return { error: "Invalid wallet address" };
  if (!Number.isSafeInteger(amount) || amount <= 0) return { error: "Amount must be a positive whole number" };
  return critique.reserve({ holdId, fromWallet, toWallet, amount, confirmRepeat: req.body.confirmRepeat === true });
}));

router.post("/submitted", answer("submitted", async (req) => {
  const holdId = text(req.body.holdId);
  const txHash = text(req.body.txHash);
  if (!HOLD_ID.test(holdId) || !critique.REAL_TX_HASH.test(txHash)) return { error: "Invalid hold id or transaction hash" };
  return await critique.submitted(holdId, txHash) ? { ok: true } : { error: "Hold not found", code: 404 };
}));

router.post("/release", answer("release", async (req) => {
  const holdId = text(req.body.holdId);
  if (!HOLD_ID.test(holdId)) return { error: "Invalid hold id" };
  return await critique.release(holdId) ? { ok: true } : { error: "Hold not found", code: 404 };
}));

module.exports = router;
