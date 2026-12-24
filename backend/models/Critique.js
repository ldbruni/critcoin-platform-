const mongoose = require("mongoose");

// One in-class critique. While it is open, lib/critique.js limits what each
// student can invest through the site. Opened from the deploy screen, ended
// from the Admin banner. Kept after it ends so a late-imported transfer can
// still be checked against the right critique; cleared with the semester.
const critiqueSchema = new mongoose.Schema({
  projectNumber: { type: Number, required: true, min: 1, max: 5 },
  // Present and true only while open. The partial unique index below makes a
  // second open critique impossible, even from two requests at once.
  open: { type: Boolean, default: undefined },
  openedAt: { type: Date, required: true },
  closedAt: { type: Date, default: null },
  openedBy: String, // admin wallet
  closedBy: String
});

critiqueSchema.index({ open: 1 }, { unique: true, partialFilterExpression: { open: true } });

module.exports = mongoose.model("Critique", critiqueSchema);
