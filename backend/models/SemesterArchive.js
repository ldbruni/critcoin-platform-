// backend/models/SemesterArchive.js
const mongoose = require("mongoose");
const { FROZEN_DESIGNS } = require("../lib/designs");

// Schema for archived profile data
const archivedProfileSchema = new mongoose.Schema({
  wallet: String,
  name: String,
  birthday: String,
  starSign: String,
  photo: String,
  createdAt: Date
}, { _id: false });

// Schema for archived project data
const archivedProjectSchema = new mongoose.Schema({
  projectId: String, // the live project's _id; archived transactions[].relatedId points here
  authorWallet: String,
  authorName: String,
  projectNumber: Number,
  title: String,
  description: String,
  image: String,
  rotation: Number, // clockwise display rotation; absent in older archives = 0
  totalReceived: Number,
  createdAt: Date
}, { _id: false });

// Schema for archived post data
const archivedPostSchema = new mongoose.Schema({
  authorWallet: String,
  authorName: String,
  content: String,
  upvotes: Number,
  downvotes: Number,
  createdAt: Date,
  comments: [{
    authorWallet: String,
    authorName: String,
    text: String,
    upvotes: Number,
    downvotes: Number,
    createdAt: Date,
    replies: [{
      authorWallet: String,
      authorName: String,
      text: String,
      upvotes: Number,
      downvotes: Number,
      createdAt: Date
    }]
  }]
}, { _id: false });

// Schema for archived transaction data
const archivedTransactionSchema = new mongoose.Schema({
  txHash: String,
  fromWallet: String,
  fromName: String,
  toWallet: String,
  toName: String,
  amount: Number,
  type: String,
  category: String, // adminGrant only: distribution | bountyPayout
  critiqueProject: Number, // adminGrant only: the critique it was for, when known
  bountyId: String, // bountyPayout: matches bounties[].bountyId
  bountyTitle: String,
  description: String,
  // project_tip: the project it credited (projects[].projectId), plus its
  // number and title resolved at snapshot time. Absent in older archives.
  relatedId: String,
  projectNumber: Number,
  projectTitle: String,
  blockNumber: Number,
  timestamp: Date,
  // A project_tip the admin recorded off-chain by recategorizing manual
  // adjustment(s). Absent on everything else and in older archives.
  offChain: Boolean,
  recategorized: {
    type: new mongoose.Schema({
      fromType: String,
      originalIds: [String],
      originalNotes: [String],
      at: Date
    }, { _id: false }),
    default: undefined
  },
  // An imported project_tip the admin marked as an accidental double send
  // (lib/duplicates.js): listed, but counted nowhere. Absent otherwise.
  duplicate: Boolean,
  duplicateAudit: {
    type: new mongoose.Schema({
      at: Date,
      by: String,
      // The correction manualAdjustments removed when it was marked.
      removedAdjustments: [new mongoose.Schema({
        _id: String,
        wallet: String,
        amount: Number,               // signed: + refund, - clawback
        note: String,
        timestamp: Date
      }, { _id: false })]
    }, { _id: false }),
    default: undefined
  },
  // A project_tip the admin moved to a different project (lib/moveInvestment.js),
  // oldest first. Absent on rows never moved and in older archives.
  projectMoves: {
    type: [new mongoose.Schema({
      fromProjectNumber: Number,
      fromTitle: String,
      toProjectNumber: Number,
      toTitle: String,
      at: Date,
      by: String
    }, { _id: false })],
    default: undefined
  }
}, { _id: false });

// Schema for archived bounty data
const archivedBountySchema = new mongoose.Schema({
  bountyId: String,
  title: String,
  description: String,
  reward: Number,
  status: String,
  completedBy: String,
  completedByName: String,
  completedAt: Date,
  createdAt: Date
}, { _id: false });

// Each student's balance at snapshot time, from the ledger (lib/balances.js),
// duplicates excluded. Absent in older archives.
const archivedBalanceSchema = new mongoose.Schema({
  wallet: String,
  name: String,
  balance: Number,
  received: Number,
  sent: Number
}, { _id: false });

// Schema for archived prediction data
const archivedPredictionSchema = new mongoose.Schema({
  predictorWallet: String,
  predictorName: String,
  predictedWallet: String,
  predictedName: String,
  projectNumber: Number,
  createdAt: Date
}, { _id: false });

// Schema for archived feed post data. Authorship is kept - the archive is the
// instructor's record - but the public archive routes never send it; see
// routes/archive.js.
const archivedFeedPostSchema = new mongoose.Schema({
  authorWallet: String,
  authorName: String,
  text: String,
  images: [{
    url: String,
    width: Number,
    height: Number,
    _id: false
  }],
  createdAt: Date
}, { _id: false });

// Schema for leaderboard snapshot
const leaderboardEntrySchema = new mongoose.Schema({
  projectNumber: Number,
  entries: [{
    rank: Number,
    authorWallet: String,
    authorName: String,
    title: String,
    totalReceived: Number
  }]
}, { _id: false });

// Main semester archive schema
const semesterArchiveSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    unique: true
  },
  description: String,
  archivedAt: {
    type: Date,
    default: Date.now
  },
  archivedBy: String, // admin wallet

  // The design the semester ran on, and so the look the archive opens in:
  // "v1" (Classic) or "v2". Archives created before this field existed ran on
  // v1 (see migrations/tag-archive-designs.js) and read as v1 when absent.
  // No schema default: Mongoose would apply it to old documents on read.
  designVersion: { type: String, validate: { validator: (v) => FROZEN_DESIGNS.includes(v), message: "{VALUE} has no frozen archive version" } },

  // Statistics snapshot
  stats: {
    totalProfiles: Number,
    totalProjects: Number,
    totalPosts: Number,
    totalComments: Number,
    totalTransactions: Number,
    totalBounties: Number,
    totalPredictions: Number,
    totalFeedPosts: Number,
    totalCritCoinTransferred: Number
  },

  // Archived data
  profiles: [archivedProfileSchema],
  projects: [archivedProjectSchema],
  posts: [archivedPostSchema],
  transactions: [archivedTransactionSchema],
  bounties: [archivedBountySchema],
  leaderboard: [leaderboardEntrySchema],
  predictions: [archivedPredictionSchema],
  feedPosts: [archivedFeedPostSchema],
  balances: { type: [archivedBalanceSchema], default: undefined },

  // Live page settings at snapshot time (public): page visibility, the
  // per-project prediction switches, the Feed's run settings and the active
  // critique project.
  pageSettings: { type: mongoose.Schema.Types.Mixed, default: undefined },

  // The live Explorer's stats panel at snapshot time (GET /api/explorer/stats);
  // last24h is the 24 hours before archivedAt.
  explorerStats: { type: mongoose.Schema.Types.Mixed, default: undefined },

  // Live document counts per collection at snapshot time, and a fingerprint of
  // the captured data (lib/archiveSnapshot.js). clear-current refuses to run
  // unless the live data still has this fingerprint and the archive verified.
  sourceCounts: { type: mongoose.Schema.Types.Mixed, default: undefined },
  sourceFingerprint: String,

  // Result of the last verify-archive run (lib/archiveVerify.js).
  verification: { type: mongoose.Schema.Types.Mixed, default: undefined },

  // ADMIN ONLY - never sent by a public route. Suspected double sends and
  // their review, ledger-vs-chain mismatches, skipped chain transfers and the
  // chain sync record. (Birthdays and Feed authorship are also admin-only;
  // they live in profiles[] and feedPosts[] and are stripped by the public
  // routes.)
  adminRecord: { type: mongoose.Schema.Types.Mixed, default: undefined }
});

// Fields no public archive route may send. Every public read selects with this.
semesterArchiveSchema.statics.PUBLIC_EXCLUDE = "-feedPosts -adminRecord -balances -verification -sourceCounts -sourceFingerprint -profiles.birthday";

// Index for efficient queries
semesterArchiveSchema.index({ archivedAt: -1 });
semesterArchiveSchema.index({ name: 1 });

module.exports = mongoose.model("SemesterArchive", semesterArchiveSchema);
// Archives that predate designVersion ran on v1.
module.exports.designOf = (archive) => archive?.designVersion || "v1";
