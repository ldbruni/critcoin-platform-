// Signing in with a wallet (lib/session.js).
//
//   POST /api/auth/nonce     { wallet }            -> { nonce, message } to sign
//   POST /api/auth/verify    { nonce, signature }  -> { token, wallet, lasts }
//   POST /api/auth/sign-out  ends the session in the Authorization header
const express = require("express");
const { startSignIn, finishSignIn, signOut } = require("../lib/session");
const { signInLimiter, wrongSignatureLimiter } = require("../lib/rateLimits");
const router = express.Router();

router.use(express.json({ limit: "10kb" }));

const answer = (fn) => async (req, res) => {
  try {
    const { code, ...result } = (await fn(req)) || {};
    res.status(code || 200).set("Cache-Control", "no-store").json(result);
  } catch (err) {
    console.error("Sign-in error:", err);
    res.status(503).json({ error: "Sign-in isn't working right now. Try again in a moment." });
  }
};

router.post("/nonce", signInLimiter, answer((req) => startSignIn({ wallet: req.body.wallet, origin: req.get("Origin") })));
router.post("/verify", wrongSignatureLimiter, answer((req) => finishSignIn({ ...req.body, origin: req.get("Origin") })));
router.post("/sign-out", signInLimiter, answer(async (req) => { await signOut(req); return { ok: true }; }));

module.exports = router;
