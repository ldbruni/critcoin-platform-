# Archive Manifest

The single source of truth for **what a semester archive captures, and what it
deliberately excludes.** A semester archive is a point-in-time snapshot of the
authoritative MongoDB data (see [ARCHITECTURE.md](ARCHITECTURE.md), "Balance
authority") for one class, stored as one `SemesterArchive` document and rendered
read-only on the public Archive page.

This file exists because the archive has silently dropped data before. Most of
the capture is dynamic and needs no maintenance — but a few places **enumerate
project numbers by hand**, and those are exactly where a new project slot goes
missing without anyone noticing. They are listed below under
[Adding a project number](#adding-a-project-number).

Capture and preview live in [backend/routes/archive.js](backend/routes/archive.js)
and [backend/lib/archiveSnapshot.js](backend/lib/archiveSnapshot.js);
the archive shape is [backend/models/SemesterArchive.js](backend/models/SemesterArchive.js);
the read-only viewer is the frozen design bundle
[frontend/src/archive/](frontend/src/archive/) (see "Archive design" below).

## Captured collections

| Source collection | Scope filter (what counts as "this semester") | Stored in archive as | Read-only tab |
|---|---|---|---|
| `profiles` | `archived != true` | `profiles[]` | Profiles |
| `projects` | `archived != true` | `projects[]` | Projects |
| `posts` | `hidden != true` | `posts[]` | Forum |
| `comments` | `archived != true` | nested in `posts[].comments` | Forum (under each post) |
| `transactions` | all rows | `transactions[]` | Explorer |
| `bounties` | all rows | `bounties[]` | Bounties |
| `predictions` | `archived != true` | `predictions[]` | Prediction |
| `feedposts` | `hidden != true` | `feedPosts[]` — **with authorship** | Feed *(author-free; tab shown only when the archive has feed posts)* |
| *(derived from `projects`)* | top 3 by `totalReceived`, **per project number 1–5** | `leaderboard[]` | Leaderboard + Overview |

`stats{}` holds counts of each of the above: `totalProfiles`, `totalProjects`,
`totalPosts`, `totalComments`, `totalTransactions`, `totalBounties`,
`totalPredictions`, `totalFeedPosts`, `totalCritCoinTransferred`.

Wallet addresses are resolved to display names **at snapshot time**, so archives
stay readable after the profiles behind them are deleted.

### Transaction types `adminGrant` and `manualAdjustment`

Both are ordinary `transactions` rows, so they are captured wholesale with the
rest (`System` as the name on the `system` side of a manual adjustment). Both are
**excluded from `stats.totalCritCoinTransferred`** (`NON_INVESTMENT_TYPES` in
`backend/models/Transaction.js`): they move balances but are not transfers
between students.

| Type | Written by | `txHash` |
|---|---|---|
| `adminGrant` | Sync from Chain — a real send from the admin wallet ([HANDOFF.md](HANDOFF.md) §13) | real hash |
| `manualAdjustment` | Admin manual adjustment | `null` |

### Admin-recorded investments

A manual adjustment the admin has **recategorized as an investment** (Explorer,
[HANDOFF.md](HANDOFF.md) §13) is archived as an ordinary `project_tip`: it
counts toward `totalCritCoinTransferred` and its project's `totalReceived`
like any investment. It is marked **`offChain: true`** with `txHash: null`, and
carries **`recategorized`**: `fromType` (`manualAdjustment`), `originalIds` (the
replaced adjustment ids, as strings), `originalNotes`, and `at` (when it was
recategorized). The full original documents kept live for Undo are not
archived. Older archives have neither field. The Archive Explorer tab labels
the row "recorded by admin".

An imported investment the admin **marked as a duplicate** (an accidental
double send; Explorer or Admin → Duplicates) is archived with
**`duplicate: true`**. The on-chain transfer happened, so the row is kept, but it
counts nowhere: not in `totalCritCoinTransferred`, and its project's
`totalReceived` was already lowered when it was marked. It carries
**`duplicateAudit`**: `at`, `by` (admin wallet) and `removedAdjustments` - the
correction manual adjustments removed in the same step, each as `_id`, `wallet`,
signed `amount` (+ refund to the sender, − clawback from the recipient), `note`
and `timestamp`. The full documents kept live for Undo are not archived. The
Archive Explorer tab labels the row "duplicate (ignored)". Older archives have
neither field.

An investment the admin **moved to a different project** (the one-off
`backend/migrations/move-investments-to-critique-project.js`, or Explorer →
Change project) carries **`projectMoves`**, oldest first: `fromProjectNumber`,
`fromTitle`, `toProjectNumber`, `toTitle`, `at` (when it was moved) and `by`
(admin wallet, or the migration's name). Its `description` names the new
project, and both projects' `totalReceived` already reflect the move. Rows
never moved, and older archives, have no `projectMoves`.

Each archived `adminGrant` imported after Nov 29, 2026 carries
**`critiqueProject`**: the active critique project when the sync imported it.
The deploy screen sets that project before its first transfer, so for a deploy
it is the critique the deploy was for. Older grants have no value.

Each archived `adminGrant` also carries its **`category`**: `distribution`, or
`bountyPayout` once the admin has tagged it (grants stored before the field
existed are archived as `distribution`). A bounty payout's link is archived as
**`bountyId`** (the bounty's id as a string) plus **`bountyTitle`**, resolved at
snapshot time like names. Each archived bounty carries the matching
**`bountyId`**, so payouts can be joined to their bounty inside the archive even
after the live bounty is deleted. A bounty payout is still a grant and stays out
of `totalCritCoinTransferred`. The Archive Explorer tab labels it "bounty payout".

### What "per project" capture means

Project submissions are captured by a single unfiltered query over `projects` —
every project number rides along automatically, with its `title`, `description`,
`image` (Cloudinary URL), `rotation` (the owner's clockwise display rotation —
0/90/180/270, applied on delivery; absent in archives taken before it existed,
which display as 0), `totalReceived`, and resolved `authorName`. Tips and
investments are not stored per project; they are ordinary `project_tip` rows in
`transactions`, captured wholesale, and their value is also reflected in each
project's `totalReceived`.

The **leaderboard is the exception**: it is derived, not copied, by a loop over
an explicit range of project numbers.

### Feed posts: captured with authorship, served without it

The Feed shows posts without names (see [ARCHITECTURE.md](ARCHITECTURE.md),
"Feed authorship"). The archive is the instructor's record, so each archived
feed post keeps `authorWallet` and `authorName` alongside `text`, `images[]`
(Cloudinary URL, width, height) and `createdAt`.

The public archive routes must not undo the live feed's guarantee:

- `GET /:archiveId` **excludes `feedPosts` entirely** (`.select('-feedPosts')`);
  only the count in `stats` is public.
- `GET /:archiveId/feed` serves the posts through the same author-free
  serializer as the live feed (`toPublicPost` in `backend/lib/feed.js`).
- `GET /admin/:adminWallet/feed/:archiveId` (admin only) returns them with
  authorship.

Any new public route that reads `feedPosts` must go through `toPublicPost`.
Verified by `node backend/scripts/verify-feed.js`, which archives a test
semester and checks all three.

## Adding a project number

Project numbers are hardcoded — there is no registry. Adding one means editing
every site below **in the same change**, or the new project is silently
incomplete. Verified against Project 5.

| File | What to extend |
|---|---|
| [backend/models/Project.js](backend/models/Project.js) | `projectNumber` schema `max:` — the hard gate; a write above it is rejected |
| [backend/routes/projects.js](backend/routes/projects.js) | live leaderboard loop, `GET /:projectNumber` bounds, `POST /` bounds |
| [backend/routes/archive.js](backend/routes/archive.js) | **archive leaderboard snapshot loop** — miss this and the archive holds the submissions but no leaderboard group |
| [frontend/src/v3/pages/Projects.js](frontend/src/v3/pages/Projects.js) | project tab bar |
| [frontend/src/v3/pages/Leaderboard.js](frontend/src/v3/pages/Leaderboard.js) | live leaderboard sections |
| [frontend/src/archive/designs/v2/ArchiveApp.js](frontend/src/archive/designs/v2/ArchiveApp.js) | **archived project tabs** — frozen: a new slot needs a new design bundle, or a deliberate, recorded exception — miss this and the data is captured but unreachable |
| [backend/routes/predictions.js](backend/routes/predictions.js) | validator bound and the `predictionEnabled*` settings keys, *if* the slot gets a prediction round |
| [frontend/src/v3/pages/Prediction.js](frontend/src/v3/pages/Prediction.js) | `PROJECTS`, *if* the slot gets a prediction round |
| [frontend/src/v3/admin/Before.js](frontend/src/v3/admin/Before.js) | project lists in Deploy CritCoin and Sync from Chain; prediction toggle list, *if* the slot gets a prediction round |

Not every slot has a prediction round: **Project 1 does not**. Predictions cover
projects 2–5.

## Explicitly excluded collections

| Collection | Why excluded |
|---|---|
| `whitelists` | The class roster is admin intent that **persists across semesters**, not per-semester content. Like bounties, it is not cleared by `clear-current`. |
| `deploys` | Operational deploy-round tracking. The value it moves already lands in `transactions` (the authoritative ledger), which *is* archived. |
| `systemsettings` | Live configuration, not copied. The settings that shaped the semester's pages **are** snapshotted into `pageSettings` (page visibility, prediction open/closed flags, the Feed's run settings, the active critique project), and the chain sync record into `adminRecord.chainSync`. |
| `critiques` | When each critique opened and ended, for the 10,000 investment limit. The investments themselves are in `transactions`. Cleared by `clear-current`. |
| `investmentholds` | Short-lived reservations against that limit while a send is in progress. Every real send is already in `transactions`. Cleared by `clear-current`. |
| `pendingsends` | Sends the site is waiting to see on the blockchain. Every real one ends up in `transactions`. Cleared by `clear-current`. |
| `nonces` | One-time codes for signing in. Expire after 10 minutes; not semester content. |
| `sessions` | Who is signed in (a hash of each token). Expire after 12 hours; not semester content. |
| `semesterarchives` | The archive container itself. |

## Added in Fall 2026

| Field | What | Public? |
|---|---|---|
| `designVersion` | `v1` or `v2`, later any version in `FROZEN_DESIGNS` (`backend/lib/designs.js`): the design the semester ran on, so the archive opens in it. Fall 2025 and Winter 2026 are `v1` (`backend/migrations/tag-archive-designs.js`); a missing value reads as `v1`. | yes |
| `projects[].projectId` | The live project's `_id`. | yes |
| `transactions[].relatedId`, `projectNumber`, `projectTitle`, `blockNumber` | Which project an investment credited, so totals can be recomputed from the archive alone. | yes |
| `bounties[].completedAt` | | yes |
| `balances[]` | Each student's ledger balance at snapshot time (`wallet`, `name`, `balance`, `received`, `sent`), duplicates excluded: the Home page figure. Checked by `verify-archive`. | **no — admin only** |
| `pageSettings` | Page visibility, prediction open/closed flags, Feed run settings, active critique project. | yes |
| `explorerStats` | The Explorer stats panel at snapshot time; `last24h` is the 24 hours before `archivedAt`. | yes |
| `sourceCounts`, `sourceFingerprint` | Live counts per collection, and a hash of the captured data. `clear-current` only runs while the live data still has this fingerprint. | no (admin) |
| `verification` | The latest `verify-archive` result. | no (admin) |
| `adminRecord` | Chain sync record; suspected double sends with the admin's review (`reviewed-left-unchanged` + note); ledger vs chain per student with the unexplained remainder; chain transfers the sync skipped. | **no — admin only** |

### Pages deliberately not archived publicly

| Live page | Why excluded |
|---|---|
| Home (student balances) | Each student's final CritCoin balance is kept for the instructor, not published. There is no Balances page in the archive, and no public response carries `balances`. They are stored in the archive, returned only by the admin record route, and still checked by `verify-archive` (check 3). |
| Admin | Admin tools, not semester content. |

### Public vs admin-only

Public archive responses never carry **student birthdays**, **Feed authorship**,
**student balances**, `verification`, `sourceCounts`, `sourceFingerprint`
or `adminRecord`. `GET /:archiveId` selects `SemesterArchive.PUBLIC_EXCLUDE`;
each section route selects only its own field, and profiles go through
`publicProfile`. This applies to every archive, including the older ones, whose
stored birthdays are left in place for the admin record. The admin-only reads
are `GET /admin/:wallet/feed/:id` (authorship) and `GET /admin/:wallet/record/:id`
(birthdays, authorship, balances, `adminRecord`, verification). The live API follows the
same rule: `Profile`'s `toJSON` drops `birthday`.

### Suspected double sends

Left unmarked by the admin's decision, they are ordinary investments in the
archive, exactly as on the live site, and listed in `adminRecord.suspectedDuplicates`
with the review. `verify-archive` reports them and never fails on them.

## verify-archive

`node backend/scripts/verify-archive.js --name "<archive>" --frontend <url> --api <url> [--record]`

1. Every database collection is archived with counts equal to live (or, after a
   clear, to `sourceCounts`), or listed above as excluded.
2. Every archived page (`/archive/:id/<overview|profiles|projects|leaderboard|forum|feed|explorer|bounties|prediction>`)
   shows the archive's data with no console errors, failed requests or
   sideways scrolling, at 1366px and 390px; public responses carry no
   birthdays, Feed authors or balances; every archive opens in its own design.
   The browser runs with **normal web security**, so an API that refuses the
   site's address (CORS) fails the check; pages are opened directly by URL, and
   one is refreshed. Forum posts must show as the students typed them, with no
   HTML codes.
3. Project totals equal the sum of the archive's own investments (and live),
   leaderboard order matches, balances equal the archive's rows (and the live ledger).
4. Every image URL loads, rotated project images with their rotation.
5. The archive bundle imports nothing from the live site, and a build with the
   live theme, base styles and shared components changed renders byte-identical
   computed styles on every archive page, in v2 and Classic.

**Not saved for this archive.** Fall 2025 and Winter 2026 were archived before the
site stored source counts, balances, or which project each investment went to.
The figures can't be recovered, and are never made up. For those two (they have no
`sourceFingerprint`) checks 1 and 3 print `PART` and name what was not saved,
instead of failing; everything the archives do hold is still checked. For any
archive made since, a missing figure is a failure.

The script reads the API's rate-limit headers and waits for the next window
rather than using it up, so a production run can take over 15 minutes.

`--record` stores the result on the archive. Run it after the clear as well;
with live data gone, any page still reading it fails check 2.

## Archive design

The list at `/archive` is a live v3 page (`frontend/src/v3/pages/ArchiveList.js`).
Every address below it, `/archive/:id/…`, is a separate application
(`frontend/src/index.js` routes on the first page load). `frontend/src/archive/ArchiveEntry.js` loads the frozen
bundle for the archive's `designVersion`; `designs/v2/` holds frozen copies of
the v2 styles (including bootstrap 4.6.1 and `mobile-fix.css`), `ThemeScope`,
`FeedGrid`, the Cloudinary helper and the nav chrome, and renders v1 through the
frozen `theme-v1.css`. The list opens a semester, and "Back to
Archives" returns, with a full page load, so their styles never mix. No archive can be created while
the live design has no bundle here (`backend/lib/designs.js`). Bundles are never edited; see CLAUDE.md, "Frozen designs".

## Clear-current behavior (post-archive reset)

`POST /clear-current` **refuses to run** (409) unless an archive's
`sourceFingerprint` equals the live data's, `verify-archive --record` passed on
it at that same fingerprint, and its data checks still pass. Admin → Semester
shows why it is blocked (`GET /admin/:wallet/clear-status`). Then it deletes `profiles` (except the admin wallet), `projects`,
`posts`, `comments`, `transactions`, `predictions`, and `feedposts` (their
Cloudinary images are kept — the archive still points at them). It does **not** delete
`bounties` or `whitelists` — those are intentionally durable. It also deletes
`critiques`, `investmentholds` and `pendingsends` (ending any open critique) and the
`chainSyncSince` setting, pausing chain auto-sync until the next manual sync,
and Sync from Chain refuses a start time before the newest archive. Nothing on-chain is
touched; student wallets keep whatever CritCoin they hold on Sepolia.

## Known gaps (tracked, not yet closed)

- The 909 CC transfer of Oct 6 to a wallet whose profile is archived is not in
  the ledger (no profile to credit). It is reported in Fall 2026's
  `adminRecord.unimportedTransfers` and as that sender's unexplained drift.
- Archived images are Cloudinary URLs. Nothing in the code deletes them, but
  deleting assets in the Cloudinary console would break archives.
