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

Capture and preview live in [backend/routes/archive.js](backend/routes/archive.js);
the archive shape is [backend/models/SemesterArchive.js](backend/models/SemesterArchive.js);
the read-only viewer is [frontend/src/pages/Archive.js](frontend/src/pages/Archive.js).

## Captured collections

| Source collection | Scope filter (what counts as "this semester") | Stored in archive as | Read-only tab |
|---|---|---|---|
| `profiles` | `archived != true` | `profiles[]` | Profiles |
| `projects` | `archived != true` | `projects[]` | Projects |
| `posts` | `hidden != true` | `posts[]` | Forum |
| `comments` | `archived != true` | nested in `posts[].comments` | Forum (under each post) |
| `transactions` | all rows | `transactions[]` | Explorer |
| `bounties` | all rows | `bounties[]` | *(captured; no tab — see Known gaps)* |
| `predictions` | `archived != true` | `predictions[]` | *(captured; no tab — see Known gaps)* |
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
- `GET /admin/:adminWallet/feed/:archiveId` (admin-signed) returns them with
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
| [frontend/src/pages/Projects.js](frontend/src/pages/Projects.js) | project tab bar |
| [frontend/src/pages/Leaderboard.js](frontend/src/pages/Leaderboard.js) | live leaderboard sections |
| [frontend/src/pages/Archive.js](frontend/src/pages/Archive.js) | **archived project tabs** — miss this and the data is captured but unreachable |
| [backend/routes/predictions.js](backend/routes/predictions.js) | validator bound and the `predictionEnabled*` settings keys, *if* the slot gets a prediction round |
| [frontend/src/pages/Prediction.js](frontend/src/pages/Prediction.js) | `PROJECTS`, *if* the slot gets a prediction round |
| [frontend/src/pages/Admin.js](frontend/src/pages/Admin.js) | prediction toggle list, *if* the slot gets a prediction round |

Not every slot has a prediction round: **Project 1 does not**. Predictions cover
projects 2–5.

## Explicitly excluded collections

| Collection | Why excluded |
|---|---|
| `whitelists` | The class roster is admin intent that **persists across semesters**, not per-semester content. Like bounties, it is not cleared by `clear-current`. |
| `deploys` | Operational deploy-round tracking. The value it moves already lands in `transactions` (the authoritative ledger), which *is* archived. |
| `systemsettings` | Live configuration, not semester content. Note this means the per-project prediction open/closed flags and the Feed's run settings (start date, days, daily target, time zone) are **not** captured. |
| `semesterarchives` | The archive container itself. |

## Clear-current behavior (post-archive reset)

`POST /clear-current` deletes `profiles` (except the admin wallet), `projects`,
`posts`, `comments`, `transactions`, `predictions`, and `feedposts` (their
Cloudinary images are kept — the archive still points at them). It does **not** delete
`bounties` or `whitelists` — those are intentionally durable. It also deletes the
`chainSyncSince` setting, pausing chain auto-sync until the next manual sync. Nothing on-chain is
touched; student wallets keep whatever CritCoin they hold on Sepolia.

## Known gaps (tracked, not yet closed)

- **`GET /preview` is shadowed and returns nothing usable.** It is declared
  *after* `GET /:archiveId` in `archive.js`, so Express matches the literal path
  `/preview` to the ObjectId route, `findById("preview")` throws, and the admin
  UI renders 0 for every count. It does **not** affect what `POST /create`
  captures. Any literal GET path added to this router must be declared before
  `/:archiveId`.
- **`GET /preview` does not count predictions**, even once un-shadowed. (It
  does count feed posts.)
- **Bounties and predictions have no read-only tab** in `Archive.js`, though both
  are captured and counted. The viewer's tabs are overview, profiles, projects,
  leaderboard, forum, explorer.
