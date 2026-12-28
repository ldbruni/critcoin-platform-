# Archive bundle: design v2 — FROZEN

Renders archives whose `designVersion` is `v2` (and `v1`, through Classic Mode
and the frozen `../../../styles/theme-v1.css`). Self-contained: every import is
inside this folder, except that one stylesheet and npm packages.

One change since it was frozen, asked for when the list of semesters moved to the
live site: "Back to Archives" loads `/archive` as a new page instead of drawing the
list in here. It looks the same. The list view left in `ArchiveApp.js` is unused.

Do not edit. The live site's styles and components may change freely; these
copies may not. See [design-archive/v2](../../../../../design-archive/v2/README.md)
and CLAUDE.md, "Frozen designs". verify-archive check 5 enforces it.
