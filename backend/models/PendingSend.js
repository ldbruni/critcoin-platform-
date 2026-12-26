const mongoose = require("mongoose");

// A send the browser says it made, until the blockchain confirms it
// (lib/sends.js). NOT a balance row: nothing sums these. It keeps which project
// the student chose, and what to tell them while they wait.
//
//   confirming  not seen on chain yet; still being checked
//   confirmed   on chain and in the ledger
//   uncounted   on chain, but not an investment the ledger records (`reason`)
//   refused     the chain says something different from the report (`reason`)
//   missing     not on chain after DROPPED_MS
const pendingSendSchema = new mongoose.Schema({
  txHash: { type: String, required: true },
  fromWallet: { type: String, required: true }, // from the session, never claimed
  toWallet: { type: String, required: true },
  amount: { type: Number, required: true },
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project", default: null },
  status: { type: String, enum: ["confirming", "confirmed", "uncounted", "refused", "missing"], default: "confirming" },
  reason: { type: String, default: null },
  createdAt: { type: Date, default: Date.now },
  checkedAt: { type: Date, default: null }
});

// Per sender, so reporting someone else's hash can't get in the way of theirs.
pendingSendSchema.index({ txHash: 1, fromWallet: 1 }, { unique: true });
pendingSendSchema.index({ fromWallet: 1, createdAt: -1 });
pendingSendSchema.index({ status: 1 });

module.exports = mongoose.model("PendingSend", pendingSendSchema);
