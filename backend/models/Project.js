const mongoose = require("mongoose");

const projectSchema = new mongoose.Schema({
  authorWallet: { type: String, required: true },
  projectNumber: { type: Number, required: true, min: 1, max: 5 }, // Projects 1-5
  title: { type: String, required: true },
  description: { type: String },
  image: { type: String, required: true }, // filename of uploaded image
  // Clockwise display rotation, applied on delivery as a Cloudinary angle
  // transformation. The stored file is never changed.
  rotation: { type: Number, enum: [0, 90, 180, 270], default: 0 },
  totalReceived: { type: Number, default: 0 }, // total CritCoin received
  archived: { type: Boolean, default: false }, // admin can archive projects
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

// Ensure one submission per wallet per project
projectSchema.index({ authorWallet: 1, projectNumber: 1 }, { unique: true });

module.exports = mongoose.model("Project", projectSchema);