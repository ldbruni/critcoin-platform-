// Who is making a request: the one place that decides it.
//
// A wallet signs one message (no gas, moves nothing) and gets a token that
// lasts 12 hours. The browser sends the token in the Authorization header, not
// a cookie, because the site and this API are on different domains and phone
// browsers drop such cookies.
//
//   loadSession     runs on every request; sets req.wallet from a valid token
//   requireSignIn   refuses a request with no signed-in wallet
//   requireAdmin    refuses anyone but ADMIN_WALLET
//   claimsAnother   refuses a request that names a different wallet
//
// Nothing here depends on NODE_ENV: there is no unsigned way in, in development
// either. If a check fails with an error, access is refused.
const crypto = require("crypto");
const { ethers } = require("ethers");
const Session = require("../models/Session");
const SignInNonce = require("../models/SignInNonce");
const { isAllowedOrigin } = require("./origins");

const SESSION_MS = 12 * 60 * 60 * 1000;
const NONCE_MS = 10 * 60 * 1000;
const SEPOLIA_CHAIN_ID = 11155111;

const TOKEN = /^[a-f0-9]{64}$/;
const hash = (token) => crypto.createHash("sha256").update(token).digest("hex");
const adminWallet = () => {
  const wallet = String(process.env.ADMIN_WALLET || "").toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(wallet)) throw new Error("ADMIN_WALLET is not set");
  return wallet;
};

// The Sign-In with Ethereum format (EIP-4361). MetaMask recognises it and warns
// when the site asking isn't the one named in the message, so a copycat site
// can't quietly pass this message on.
function signInMessage({ origin, wallet, nonce, issuedAt, expiresAt }) {
  return [
    `${new URL(origin).host} wants you to sign in with your Ethereum account:`,
    ethers.utils.getAddress(wallet),
    "",
    "Sign in to CritCoin. This is free. It costs no gas and moves no CritCoin or ETH. You stay signed in for about 12 hours.",
    "",
    `URI: ${origin}`,
    "Version: 1",
    `Chain ID: ${SEPOLIA_CHAIN_ID}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
    `Expiration Time: ${expiresAt.toISOString()}`
  ].join("\n");
}

async function startSignIn({ wallet, origin }) {
  if (!isAllowedOrigin(origin)) return { code: 403, error: "Sign-in isn't available from this address. Open critcoin.art." };
  if (typeof wallet !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(wallet)) return { code: 400, error: "Invalid wallet address" };
  const nonce = crypto.randomBytes(16).toString("hex");
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + NONCE_MS);
  const message = signInMessage({ origin, wallet: wallet.toLowerCase(), nonce, issuedAt, expiresAt });
  await SignInNonce.create({ nonce, wallet: wallet.toLowerCase(), origin, message, expiresAt });
  return { nonce, message };
}

async function createSession(wallet) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_MS);
  await Session.create({ tokenHash: hash(token), wallet: wallet.toLowerCase(), expiresAt });
  return { token, wallet: wallet.toLowerCase(), lasts: SESSION_MS };
}

async function finishSignIn({ nonce, signature, origin }) {
  const again = { code: 401, error: "That sign-in request has expired or was already used. Try again." };
  if (typeof nonce !== "string" || !/^[a-f0-9]{32}$/.test(nonce) || typeof signature !== "string") return again;
  // Deleted as it is read, so one signature can't be used twice.
  const pending = await SignInNonce.findOneAndDelete({ nonce }).lean();
  if (!pending || pending.expiresAt <= new Date() || pending.origin !== origin) return again;
  let signer;
  try { signer = ethers.utils.verifyMessage(pending.message, signature).toLowerCase(); } catch { signer = null; }
  if (signer !== pending.wallet) return { code: 401, error: "That signature is from a different wallet. Check the account in MetaMask and try again." };
  return createSession(pending.wallet);
}

const bearer = (req) => (/^Bearer ([a-f0-9]{64})$/.exec(req.get("Authorization") || "") || [])[1];
const signOut = (req) => (bearer(req) ? Session.deleteOne({ tokenHash: hash(bearer(req)) }) : null);

async function loadSession(req, res, next) {
  req.wallet = null;
  try {
    const token = bearer(req);
    if (token && TOKEN.test(token)) {
      const session = await Session.findOne({ tokenHash: hash(token), expiresAt: { $gt: new Date() } }).lean();
      if (session) req.wallet = session.wallet;
    }
  } catch (err) {
    console.error("Session check error:", err);
    req.sessionUnknown = true; // still nobody; just says so differently
  }
  next();
}

// 401 means "sign in again"; 503 means the sign-in couldn't be checked, so the
// browser keeps it and doesn't ask for a new signature.
function refuseUnsigned(req, res) {
  if (req.sessionUnknown) return res.status(503).json({ error: "Your sign-in couldn't be checked. Try again in a moment." });
  return res.status(401).json({ error: "Sign in with your wallet first.", signIn: true });
}

function requireSignIn(req, res, next) {
  if (!req.wallet) return refuseUnsigned(req, res);
  next();
}

const isAdmin = (req) => {
  try { return Boolean(req.wallet) && req.wallet === adminWallet(); }
  catch (err) { console.error("Admin check error:", err.message); return false; }
};

function requireAdmin(req, res, next) {
  if (!req.wallet) return refuseUnsigned(req, res);
  if (!isAdmin(req)) return res.status(403).json({ error: "Only the instructor's wallet can do this." });
  next();
}

// A page still showing another account's data must not save it under this one.
// Returns true, having answered, when the request names someone else.
function claimsAnother(req, res, claimed) {
  if (claimed === undefined || claimed === null || claimed === "") return false;
  if (typeof claimed === "string" && claimed.trim().toLowerCase() === req.wallet) return false;
  res.status(403).json({ error: "You're signed in with a different wallet. Reload the page and try again." });
  return true;
}

module.exports = {
  SESSION_MS, NONCE_MS, startSignIn, finishSignIn, createSession, signOut,
  loadSession, requireSignIn, requireAdmin, isAdmin, claimsAnother
};
