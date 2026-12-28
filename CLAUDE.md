# Working rules for this repository

## Balance authority

> **The chain is the record of transfers; the database is an index of them.**
> On-chain CritCoin transfers are imported as `Transaction` rows by Sync from
> Chain (`backend/lib/chainSync.js`, Etherscan API — never the Sepolia RPC).
> This supersedes the earlier "database is authoritative, drift is only
> reported" rule.

- **Import, never invent.** A row for an on-chain transfer carries its real
  txHash. Admin sends are `adminGrant` (never investments); student → student
  sends are `project_tip` on the recipient's active-critique submission;
  everything else is skipped and reported. Never create a profile or guess a
  project to make a transfer fit.
- **Off-chain rows are labelled exceptions.** There are two: the admin's
  `manualAdjustment`, and an investment the admin recategorized from manual
  adjustment(s) (`project_tip`, `offChain: true`, `backend/lib/recategorize.js`).
  Don't add new ways to write balance rows that bypass the import.
- **Duplicates are ignored, not deleted.** An accidental double send stays as
  its imported row with `duplicate: true` (`backend/lib/duplicates.js`); every
  query that sums or counts transactions must include `Transaction.NOT_DUPLICATE`.
- **Mismatches are reported, not forced.** After a sync, ledger vs chain
  differences are listed for a human. Never write a balancing row or send a
  transaction just to make the numbers agree.

See [ARCHITECTURE.md](ARCHITECTURE.md), "Balance authority".

## Related rules

- **A reported send counts only once the chain confirms it.** The browser's
  report goes to `PendingSend` and changes no balance or total.
  `backend/lib/sends.js` checks it against the chain and records it through the
  same import as the sync. Never write a `Transaction` from a browser's word.
- **Never fabricate a transaction hash.** Store the real one or `null`. A null is
  a meaningful signal that a row is off-chain; a fake hash is a lie that resolves
  to nothing on Etherscan. (The pre-refactor code did this — see
  `backend/migrations/flag-fabricated-hashes.js`.)
- **Never read `balanceOf` for display.** Balances come from
  `GET /api/explorer/balance/:wallet`. The sole exception is
  `frontend/src/v3/pages/Home.js`, the Hardhat boilerplate demo.
- **Never trust a client-supplied balance.** Compute it server-side from the
  ledger via `backend/lib/balances.js`.
- **Keep the deployer key out of the backend.** Signing happens in the admin's
  MetaMask. The server's chain access is read-only.

## Access control

**Being on the whitelist is the only requirement to create a profile or to
post.** There is no CritCoin balance gate on either, and no joining credit —
holding CritCoin is a score, not a permission. Every roster read goes through
`backend/lib/whitelist.js`, which normalizes addresses to lowercase on write and
read alike; never query the `Whitelist` collection directly.

- **Who is asking comes from the sign-in, never from the request.** Every write
  and private read uses `req.wallet`, set by `loadSession` in
  `backend/lib/session.js` from a signed-in session. Never act on a wallet taken
  from a body, query, path or header: a new write route needs `requireSignIn` or
  `requireAdmin`, and there is no development bypass.
  `verify-critique-limit.js --part access` finds every route and fails if one
  is missing it.
- **The public Feed API never carries authorship.** Every public feed
  response goes through `toPublicPost` in `backend/lib/feed.js`; never spread a
  `FeedPost` into one, and never put a wallet in a feed image's public id. See
  ARCHITECTURE.md, "Feed authorship".
- **Never import from `security-hardening`.** That branch is quarantined and far
  behind `main`. Sign-in on `main` was written separately
  (`backend/lib/session.js`); nothing depends on that branch.

See [ARCHITECTURE.md](ARCHITECTURE.md), "Whitelist admission".

## Design Brief (v3, the live site)

**The work:** A class runs its critiques on its own currency. Students back
each other's work with coins that exist only because the class says they do.

**Concept:** Critique inks in the lines. A work starts alone among ruled
hairlines, and what classmates invest thickens them into bars. (Straight ruled
lines are the mark: few, bold and flat. An earlier banknote theme was rejected as
too literal: don't bring back notes, serial numbers, rosettes, portraits or a
mint. Square pixels were rejected as too retro, and wavy, interlaced engraving as
too decorative.)

**Signature move:** The more a work receives, the more solid its lines
([lines.js](frontend/src/v3/lines.js)). Each investment swells the lines around a
spot its transaction decides, and the share of the frame it covers is its share of
20,000 CritCoin, which makes them solid. Until then a gap stays between them. The
scale is fixed, never a ranking, so no work loses ink because another got more.
Each work is one color throughout, decided by its id. During a critique new ink
arrives in a different color, then turns the work's own. The same data always
gives the same picture.

**Admin:** the same type and line work, with no moving background. What must always be
visible sits on one solid plate. Organized by when things are used: Before,
During, After, and Semester kept apart.

**References:** v1 (`design-archive/v1/`): its gothic titles, deep blue, and
ruled paper. Take that charm; don't copy v1. Engraving, only for the idea
that tone is made by how thick a line is.

**Materials:** student images; ledger amounts as the ink in the lines;
transaction hashes, which place it.

**Type:** *Manufacturing Consent*, a smooth-edged blackletter, for the name and
page titles only, large, and never for a number. *Atkinson Hyperlegible Next* for
everything else, section headings included. Both OFL, self-hosted.

**Color:** A petrol blue page `#143b59` with sage `#c8cfa8` for text and structure,
plus orange `#e48f58` and purple `#c79be0`, light enough to show on the blue. White
and pale navy pages were rejected. Any of the three can be
a work's color. As a control, orange means only sending CritCoin, never errors or
deletion.

**Must not look like:** a banknote, the Old West, a crypto exchange, a neon dark
dashboard, a medieval costume, ornament, or an off-white page with an elegant serif.

**Rules:**
- The lines never cover, tint or crop the picture, by construction.
- The Feed has no pattern or color from an author or wallet.
- Buttons that send, deploy, clear or undo say exactly what they do.
- During a critique, wherever a student can send, a bar stays on screen with what
  they have invested out of the limit and what is left.
- The background ([Drift.js](frontend/src/v3/Drift.js)) is decoration: paler and
  slower than investment lines, never inside a work's frame, never on Admin.
- Lines never shimmer: the background is fixed to the screen and holds still while
  a phone scrolls, and a work's lines are drawn once at the screen's resolution.
- Reduced motion: lines are already inked, and the background holds still.

**Overrides:**
- *Errors have no color of their own.* Orange means sending CritCoin, so a problem
  is marked by a heavy ink rule and plain words.
- *Some works sit among nearly bare lines.* That is the point.

## Design system (v3 live, v1 / v2 in the archive)

**v3** is the live site: everything in `frontend/src/v3/`, one stylesheet
(`v3/v3.css`), no wrapper classes. It loads nothing from v1 or v2.

The Archive list (`/archive`, `v3/pages/ArchiveList.js`) is part of v3. Each entry
hints at the design its semester ran on, with styles copied into `v3.css`
(`.period-v1`, `.period-v2`), never imported from the archive.

The archive (`frontend/src/archive/`, every `/archive/<id>` page) has two themes, applied by wrapper class.
**v2** ("Dark Sleek Ledger") is the design Fall 2026 ran on. **v1** is the original design, preserved as a git
artifact and reachable in-app via the **Classic Mode** toggle on past-semester
archive pages (`?view=classic`; v1 archives open in it by default). How that layer works — the `:where()` scoping,
the token contract, the fidelity harness — is in
[frontend/src/styles/TOKENS.md](frontend/src/styles/TOKENS.md); the v2 spec is
in [DESIGN-V2.md](DESIGN-V2.md); the v1 record is in
[design-archive/v1/](design-archive/v1/).

These rules protect the archival guarantee:

- **`frontend/src/styles/theme-v1.css` is frozen.** It reproduces the design at
  tag `design-v1` and is a historical record, not living code. Never
  "modernize" or refactor its values, never fix a value because it looks wrong
  — several are wrong on purpose (the light-body cascade accident, the
  undefined ghost variables). Changing it silently breaks Classic Mode fidelity.
  The ghost variables (`--accent-gold`, `--neon-cyan`, …) must stay **undefined**
  in every theme; see TOKENS.md.
- **The `design-v1-archive` and `design-v2-archive` branches are never touched.** It is the reference copy
  of the original design (tag `design-v1`, commit `1f08461`). Never rebase,
  update, or commit to it. Fidelity checks run the working tree's Classic Mode
  against this branch.

### Frozen designs

**Frozen designs aren't edited, because they are the historical record.** A
past semester's archive must keep the look it had. Frozen: `theme-v1.css`, the
`design-v1-archive` and `design-v2-archive` branches (tags `design-v1`,
`design-v2`), and every bundle under `frontend/src/archive/designs/` (v2's
stylesheets, components and viewer). Never fix, restyle or refactor them, and
never import a live file into one; verify-archive check 5 fails if you do. A
redesign of the live site changes only live files. When it ships, freeze the
outgoing design as a new bundle (copy, tag, archive branch) and map its
version in `frontend/src/archive/ArchiveEntry.js` and `backend/lib/designs.js`,
and give the Archive list a `.period-<version>` look.
The server refuses to archive a semester until its design is frozen.
One recorded exception: v2's "Back to Archives" link loads the live list
(`designs/v2/README.md`).

The archived pages in `designs/v2/` render in **both** themes: tokenized
literals use `var(--token, original-literal)` fallbacks, and the fallback target
must be a token `theme-v1.css` does **not** define, or the v1/Classic scope
stops matching.

## Project layout

- `backend/` — Express API, Mongoose models, deployed on Railway
- `frontend/` — React SPA, deployed on Vercel
- `contracts/`, `scripts/`, `test/` — Hardhat; the Sepolia `Token` contract
- [HANDOFF.md](HANDOFF.md) — data model, API surface, semester workflow, gotchas
- [ARCHITECTURE.md](ARCHITECTURE.md) — design decisions and their reasoning
