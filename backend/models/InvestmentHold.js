const mongoose = require("mongoose");

// Part of a student's critique limit set aside for a send that isn't in the
// ledger yet. NOT a balance row: it never moves CritCoin and nothing but
// lib/critique.js reads it. The Transaction row still only ever comes from
// the chain (lib/chainSync.js).
//
//   pending    MetaMask is open. No hash yet. Stops counting after PENDING_MS.
//   submitted  Sent to the network. Counts until its transaction is in the ledger.
//   released   Cancelled, failed, or never reached the chain. Doesn't count.
const investmentHoldSchema = new mongoose.Schema({
  holdId: { type: String, required: true, unique: true }, // random, made by the browser
  critiqueId: { type: mongoose.Schema.Types.ObjectId, ref: "Critique", required: true },
  fromWallet: { type: String, required: true },
  toWallet: { type: String, required: true },
  amount: { type: Number, required: true },
  status: { type: String, enum: ["pending", "submitted", "released"], default: "pending" },
  txHash: { type: String, default: null }, // the real hash or null, never invented
  createdAt: { type: Date, default: Date.now },
  submittedAt: { type: Date, default: null }
});

investmentHoldSchema.index({ critiqueId: 1, fromWallet: 1, status: 1 });

module.exports = mongoose.model("InvestmentHold", investmentHoldSchema);
