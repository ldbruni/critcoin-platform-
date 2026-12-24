// backend/models/Profile.js
const mongoose = require("mongoose");

const profileSchema = new mongoose.Schema({
  wallet: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  birthday: { type: String, required: true },
  starSign: { type: String, required: true },
  photo: { type: String }, // filename of profile photo
  archived: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});

// A birthday is collected at sign-up but never sent in an API response: every
// route that returns a profile document (res.json) goes through toJSON, which
// drops it. Code that needs it (the semester archive's admin-only record)
// reads the field directly. Star signs stay public.
profileSchema.set("toJSON", {
  transform: (doc, ret) => {
    delete ret.birthday;
    return ret;
  }
});

module.exports = mongoose.model("Profiles", profileSchema);
