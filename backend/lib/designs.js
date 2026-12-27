// Which design the live site runs on, and which designs have a frozen archive
// version (frontend/src/archive/designs/, mapped in ArchiveEntry.js).
//
// A semester's archive opens in the design it ran on, so one can't be made until
// that design is frozen. At the end of a semester: freeze the live design (see
// HANDOFF.md, "Freeze the design"), add it to FROZEN_DESIGNS, then archive.
// verify-archive check 5 fails if this list and ArchiveEntry.js disagree.
const LIVE_DESIGN = "v3";
const FROZEN_DESIGNS = ["v1", "v2"];

// Why the live semester can't be archived yet, or null.
const archiveBlocked = () => (FROZEN_DESIGNS.includes(LIVE_DESIGN) ? null
  : `The site's current design (${LIVE_DESIGN}) has no frozen archive version yet, so this semester's archive would open in the wrong design. Freeze ${LIVE_DESIGN} first, then archive.`);

module.exports = { LIVE_DESIGN, FROZEN_DESIGNS, archiveBlocked };
