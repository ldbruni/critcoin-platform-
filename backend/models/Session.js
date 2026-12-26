const mongoose = require("mongoose");

// A signed-in wallet (lib/session.js). Only a hash of the token is kept, so
// reading the database doesn't let anyone sign in as someone.
const sessionSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true },
  wallet: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true, expires: 0 }
});

module.exports = mongoose.model("Session", sessionSchema);
