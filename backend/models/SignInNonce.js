const mongoose = require("mongoose");

// A sign-in message waiting to be signed (lib/session.js). Used once, then
// deleted; MongoDB removes unused ones after they expire.
const signInNonceSchema = new mongoose.Schema({
  nonce: { type: String, required: true, unique: true },
  wallet: { type: String, required: true },
  origin: { type: String, required: true }, // the site that asked for it
  message: { type: String, required: true }, // exactly what the wallet signs
  expiresAt: { type: Date, required: true, expires: 0 }
}, { collection: "nonces" });

module.exports = mongoose.model("SignInNonce", signInNonceSchema);
