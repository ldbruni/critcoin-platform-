const mongoose = require("mongoose");

// A real Sepolia transaction hash: 0x followed by exactly 64 hex characters.
// Used to tell genuine hashes from the fabricated ones written before the
// ledger-authority refactor (those came from Math.random().toString(16) and
// are roughly 19 characters long).
const REAL_TX_HASH = /^0x[0-9a-f]{64}$/i;

// Rows that move a balance but are not investments: adminGrant (the admin's
// on-chain sends, imported by lib/chainSync.js) and manualAdjustment (admin
// ledger corrections). Excluded from Explorer volume/24h stats and the
// archive's totalCritCoinTransferred.
const NON_INVESTMENT_TYPES = ['adminGrant', 'manualAdjustment'];

// What an adminGrant was for. The sync imports every grant as `distribution`;
// the admin re-tags bounty payouts afterwards. Either way it is still an
// adminGrant: balance only, never an investment. Rows written before this field
// existed have no value and read as `distribution`.
const GRANT_CATEGORIES = ['distribution', 'bountyPayout'];

// An imported investment the admin marked as an accidental double send
// (lib/duplicates.js). The row stays - the on-chain transfer really happened and
// its txHash keeps the sync from re-importing it - but the site ignores it:
// balances, project totals, the leaderboard and every investment stat. Add this
// to any query that sums or counts transactions.
const NOT_DUPLICATE = { duplicate: { $ne: true } };

const transactionSchema = new mongoose.Schema({
  // Null for off-chain rows (deploy credits, admin corrections).
  // Never fabricate a value here - a missing hash is a drift signal.
  txHash: { type: String, default: null },
  // Set by migrations/flag-fabricated-hashes.js on legacy rows whose hash was
  // invented and resolves to nothing on Etherscan.
  hashFabricated: { type: Boolean, default: false },
  fromWallet: { type: String, required: true },
  toWallet: { type: String, required: true },
  amount: { type: Number, required: true },
  type: {
    type: String,
    required: true,
    enum: ['transfer', 'project_tip', 'forum_reward', 'system', 'mint', 'burn', 'adminGrant', 'manualAdjustment']
  },
  // adminGrant only (see GRANT_CATEGORIES). Set by the admin, never by the sync.
  category: {
    type: String,
    enum: GRANT_CATEGORIES,
    default: function () { return this.type === 'adminGrant' ? 'distribution' : undefined; }
  },
  // adminGrant only: the active critique project when the sync imported it -
  // for a deploy, the critique it was for. Absent on grants imported before
  // this field existed.
  critiqueProject: { type: Number, default: undefined },
  // The Bounty a `bountyPayout` grant paid out. Optional.
  bountyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Bounty', default: undefined },
  // True on an investment the admin recorded off-chain by recategorizing
  // manualAdjustment row(s) (lib/recategorize.js). txHash stays null; the
  // Explorer shows "Recorded by admin". The chain sync never touches it.
  offChain: { type: Boolean, default: undefined },
  // Audit trail for a recategorized investment. `originals` holds the full
  // manualAdjustment documents it replaced, so Undo can restore them exactly.
  recategorized: {
    type: new mongoose.Schema({
      fromType: String,                 // always 'manualAdjustment'
      originalIds: [mongoose.Schema.Types.ObjectId],
      originalNotes: [String],
      originals: [mongoose.Schema.Types.Mixed],
      at: Date                          // when it was recategorized
    }, { _id: false }),
    default: undefined
  },
  // Audit trail for an investment moved to a different project
  // (lib/moveInvestment.js), oldest first. Absent on rows never moved.
  projectMoves: {
    type: [new mongoose.Schema({
      fromProjectId: String,
      fromProjectNumber: Number,
      fromTitle: String,
      toProjectId: String,
      toProjectNumber: Number,
      toTitle: String,
      fromDescription: String,          // description before the move
      at: Date,                         // when it was moved
      by: String                        // admin wallet, when known
    }, { _id: false })],
    default: undefined
  },
  // See NOT_DUPLICATE. Set and cleared only by lib/duplicates.js, never by the sync.
  duplicate: { type: Boolean, default: undefined },
  // Audit trail while marked. `removedAdjustments` holds the full correction
  // manualAdjustment documents removed in the same step, so Undo restores them exactly.
  duplicateAudit: {
    type: new mongoose.Schema({
      at: Date,                         // when it was marked
      by: String,                       // admin wallet
      projectId: String,                // project whose total was lowered
      removedAdjustments: [mongoose.Schema.Types.Mixed]
    }, { _id: false }),
    default: undefined
  },
  description: { type: String }, // Description of the transaction
  relatedId: { type: String }, // ID of related post/project/etc
  blockNumber: { type: Number }, // For blockchain integration
  gasUsed: { type: Number }, // For blockchain integration
  status: {
    type: String,
    default: 'completed',
    enum: ['pending', 'completed', 'failed']
  },
  timestamp: { type: Date, default: Date.now }
});

// Index for efficient queries
transactionSchema.index({ fromWallet: 1, timestamp: -1 });
transactionSchema.index({ toWallet: 1, timestamp: -1 });
transactionSchema.index({ timestamp: -1 });

// Real hashes stay unique, but any number of rows may carry txHash: null.
// A plain `unique: true` would reject the second null row with E11000, which is
// why the pre-refactor code fabricated hashes instead of storing null.
transactionSchema.index(
  { txHash: 1 },
  { unique: true, partialFilterExpression: { txHash: { $type: 'string' } } }
);

module.exports = mongoose.model("Transaction", transactionSchema);
module.exports.REAL_TX_HASH = REAL_TX_HASH;
module.exports.NON_INVESTMENT_TYPES = NON_INVESTMENT_TYPES;
module.exports.GRANT_CATEGORIES = GRANT_CATEGORIES;
module.exports.NOT_DUPLICATE = NOT_DUPLICATE;
