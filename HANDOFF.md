# CritCoin — Maintainer Handoff

Everything a new maintainer needs beyond [README.md](README.md): how the pieces fit, where the data lives, the full API surface, the semester workflow, and the sharp edges.

Last verified against the codebase: **2026-07-19** (commit `501d815`).

---

## 1. The big picture

Three deployed pieces, plus a contract on a public testnet:

```
  Browser (MetaMask)
        │
        ├──── HTTPS ────►  Vercel: React SPA          (critcoin.art)
        │                        │
        │                        └── fetch ──► Railway: Express API
        │                                            │
        │                                            ├──► MongoDB Atlas
        │                                            └──► Cloudinary (images)
        │
        └──── JSON-RPC ──►  Sepolia testnet: Token contract
                            0x8e9A8155dD4f5F1b3f63461659b8C1B3232646d8
```

The React app talks to the chain **directly** through MetaMask. The backend never signs or submits transactions and holds **no private key**. It does have a *read-only* RPC provider ([backend/lib/chain.js](backend/lib/chain.js)) used only by the reconciliation diagnostic — `eth_call` only, never a send.

### Which balance is authoritative — read this first

**The chain is the record of transfers; the `Transaction` ledger is an index of them.** Every balance in the app is computed from the ledger, which is filled by importing real on-chain transfers (Admin → **Sync from Chain**, §13) plus labelled off-chain `manualAdjustment` rows.

| | Database ledger | On-chain |
|---|---|---|
| Role | Index of transfers; what the app displays | Record of transfers |
| Source | `Transaction` documents in MongoDB | `Transfer` events on Sepolia, read via the Etherscan API |
| Shown on | Everywhere in the app | Etherscan links |
| Changed by | Chain sync, the project-page send flow, manual adjustments | Real `transfer()` calls (MetaMask) |

Mismatches between a student's ledger and on-chain balance are listed after every sync — never forced to agree.

Full reasoning in [ARCHITECTURE.md](ARCHITECTURE.md) — "Balance authority". The working rule for anyone (human or agent) editing this code is in [CLAUDE.md](CLAUDE.md).

---

## 2. Authentication & authorization

One free signature per person per class; no passwords, JWTs or cookies. Reasoning: [ARCHITECTURE.md](ARCHITECTURE.md), "Signing in".

- **Identity** = the wallet that signed in. `POST /api/auth/nonce` returns a message, MetaMask signs it, and `POST /api/auth/verify` returns a token that lasts 12 hours, sent as `Authorization: Bearer`. [backend/lib/session.js](backend/lib/session.js) turns it into `req.wallet`; routes never read a wallet from the request to decide who is asking.
- **Guards:** `requireSignIn` (401 `{ signIn: true }` when missing or expired) and `requireAdmin` (403 for anyone but `ADMIN_WALLET`). `claimsAnother` refuses a body that names a different wallet. If the check itself fails: 503. There is **no development bypass**.
- **Admin** = signed in with `ADMIN_WALLET`. `REACT_APP_ADMIN_WALLET` only decides whether the frontend shows the Admin link.
- **Frontend:** [frontend/src/utils/session.js](frontend/src/utils/session.js). Use `authorizedFetch` for anything a person does (it asks for a new signature if needed and then repeats the request) and `quietFetch` for background reads (it never prompts). [SignInBar.js](frontend/src/components/SignInBar.js) shows the state on every page. Switching MetaMask accounts signs out and asks the new account.
- **Signing everyone out:** delete the `sessions` collection's documents. It is never needed for a deploy.
- **Whitelist (class roster)**: membership in the `Whitelist` collection is the **only** requirement to create a profile, post, comment or submit a project — there is no CritCoin balance gate and no toggle. All reads go through [backend/lib/whitelist.js](backend/lib/whitelist.js), which lowercases addresses on both write and read. It gates the signed-in address; see [ARCHITECTURE.md](ARCHITECTURE.md), "Whitelist admission".

---

## 3. Data model

All in MongoDB via Mongoose. Wallet addresses are stored lowercase (mostly — see gotchas).

| Model | Key fields | Notes |
|---|---|---|
| `Profiles` | `wallet` (unique), `name`, `birthday`, `starSign`, `photo`, `archived` | One per wallet. Soft-deleted via `archived`. |
| `Project` | `authorWallet`, `projectNumber` (1–5), `title`, `description`, `image`, `rotation` (0/90/180/270), `totalReceived`, `archived` | Compound unique index on `(authorWallet, projectNumber)` — one submission per slot. |
| `Post` | `authorWallet`, `content`, `upvotes`, `downvotes`, `votes` (Map), `hidden` | Moderation is `hidden`, not deletion. |
| `Comment` | `postId`, `authorWallet`, `text`, `parentCommentId`, `upvotes[]`, `downvotes[]`, `archived` | `parentCommentId` gives one level of replies. Votes are arrays of wallets. |
| `Bounty` | `title`, `description`, `reward`, `status`, `completedBy`, `crossedOut` | **Survives semester clears.** |
| `Transaction` | `txHash` (**partial** unique — real hash or `null`), `hashFabricated`, `fromWallet`, `toWallet`, `amount`, `type`, `category`, `bountyId`, `description`, `relatedId` | `type`: transfer / project_tip / forum_reward / system / mint / burn / adminGrant / manualAdjustment. `critiqueProject` (adminGrant only): active critique project at import. `category` (adminGrant only): `distribution` (default; also how a row with no value reads) or `bountyPayout`, with optional `bountyId`. `offChain` + `recategorized` mark a `project_tip` the admin recorded from manual adjustment(s). `projectMoves` is the audit trail of a `project_tip` moved to another project. `duplicate` + `duplicateAudit` mark an imported double send that counts nowhere. See §11, §13. |
| `Prediction` | `predictorWallet`, `predictedWallet`, `projectNumber`, `archived` | Compound unique on `(predictorWallet, projectNumber)` — one locked prediction per project. |
| `SystemSettings` | `key`, `value`, `updatedBy` | Key/value store. Live keys: `predictionEnabled2/3/4/5`, `pageVisibility` (`{ prediction, feed }`, missing = visible), `feedRunStart`, `feedRunDays`, `feedDailyTarget`, `feedTimeZone`. |
| `Whitelist` | `wallet` (unique, lowercase), `label`, `addedBy`, `notes` | The class roster. Consulted on every profile creation, post, comment, project submission and feed post. |
| `FeedPost` | `authorWallet` (lowercase), `text`, `images[]` (`url`, `width`, `height`), `hidden` | The Feed. Authorship stored normally; the **public API never sends it**. Images are Cloudinary URLs, never bytes. Indexed on `(authorWallet, createdAt)` and `(createdAt, _id)`. |
| `SemesterArchive` | `name` (unique), `stats`, plus denormalized `profiles/projects/posts/transactions/bounties/leaderboard/predictions/feedPosts` | Fully self-contained snapshot; wallet→name resolved at archive time. `feedPosts` keeps authorship but is excluded from public reads. |

### Migration on boot

[backend/server.js](backend/server.js) runs one-time migrations on every startup, all idempotent:

1. Drops the legacy `predictorWallet_1` unique index and backfills `projectNumber: 2` on predictions missing it. Safe to remove once no deployment predates the multi-project predictions change (`e578c38`).
2. Replaces the legacy non-partial `txHash_1` unique index with a partial one, then calls `Transaction.syncIndexes()`. The `syncIndexes()` call is load-bearing — dropping alone races Mongoose's autoIndex pass and fails with `IndexOptionsConflict`. See §11.

Separately, [backend/migrations/flag-fabricated-hashes.js](backend/migrations/flag-fabricated-hashes.js) is a **manual** one-off (`node migrations/flag-fabricated-hashes.js`, with `--dry-run` support) that labels legacy fabricated hashes. Run it once per environment after deploying this change.

---

## 4. API surface

Base: `http://localhost:3001` in dev, `https://critcoin.up.railway.app` in production. All routes are under `/api/*`.

**Health** — `GET /api/health` (declared ahead of the rate limiter so Railway's probe is never throttled)

Every write needs a sign-in (§2) unless it says otherwise.

**Sign-in** — `/api/auth` — `POST /nonce` `{ wallet }` · `POST /verify` `{ nonce, signature }` · `POST /sign-out`

**Profiles** — `/api/profiles`
`GET /` · `GET /:wallet` · `POST /` (create, multipart) · `POST /update` · `GET /photo/:filename`

**Projects** — `/api/projects`
`GET /leaderboard/top` · `GET /:projectNumber` · `GET /:projectNumber/:wallet` · `POST /` (submit, multipart) · `POST /:id/rotation` (owner or admin) · `GET /image/:filename`

> Route order matters: `/leaderboard/top` is declared before `/:projectNumber` so it isn't swallowed by the param route (fixed in `fab5830`). Same pattern in predictions — `/settings` and `/mine` come first.

**Posts** — `/api/posts` — `GET /` · `POST /` · `POST /vote`

**Comments** — `/api/comments`
`GET /post/:postId` · `POST /` · `POST /:commentId/vote` · `POST /:commentId/unvote` · `DELETE /:commentId`

**Feed** — `/api/feed`
`GET /?before=<cursor>&limit=N` *(public; no author field of any kind)* · `POST /` (multipart, whitelist-gated) · `GET /mine` *(the signed-in student's own posts + quota)*

**Predictions** — `/api/predictions`
`GET /settings` · `GET /?project=N` · `GET /mine?project=N` · `POST /`

**Critique limit** — `/api/critique` (see §14; declared ahead of the site-wide rate limiter, with its own)
`GET /status` *(the signed-in student's own limit and recent sends)* · `POST /reserve` `{ holdId, toWallet, amount, confirmRepeat? }` · `POST /submitted` `{ holdId?, txHash, toWallet, amount, projectId?, replaces? }` · `POST /release` `{ holdId?, txHash? }`

**Explorer** — `/api/explorer`
`GET /balance/:wallet` *(the authoritative balance — every balance in the UI comes from here)* · `GET /transactions` · `GET /transaction/:id` · `GET /stats` · `GET /wallet/:address` · `POST /sample-data` *(admin)*

**Archive** — `/api/archive`
Public reads: `GET /` · `GET /:archiveId` *(minus `feedPosts`)* · `GET /:archiveId/profiles|projects|leaderboard|forum|explorer|feed` · `GET /:archiveId/projects/:projectNumber`
Admin: `GET /admin/:adminWallet` · `GET /admin/:adminWallet/feed/:archiveId` *(feed with authorship)* · `GET /preview` · `POST /create` · `POST /clear-current` · `POST /delete` · `POST /update`

**Admin** — `/api/admin` (all admin-authenticated except the last)
`GET /dashboard/:adminWallet` · `GET|POST /profiles*` · `GET|POST /posts*` · `GET|POST /feed*` · `GET|POST /projects*` · `GET|POST /bounties*` · `GET|POST /settings*` · `GET|POST /whitelist*` · `POST /page-visibility` · `GET /public/bounties` · `GET /public/page-visibility` *(public)*

Deploy (see §12): `GET /deploy/roster/:adminWallet` — the checklist; read-only · `GET /deploy/balances/:adminWallet` — site vs on-chain balance per active profile; read-only

Admin grants (see §13): `GET /grants/:adminWallet` · `POST /grants/category` `{ transactionId, category, bountyId? }`
Diagnostics: `GET /reconcile/:adminWallet` — **read-only**, never writes and never sends a transaction
Chain sync (see §13): `GET /chain-sync/status/:adminWallet` · `GET /chain-sync/preview/:adminWallet?since=&project=` · `POST /chain-sync/commit` · `POST /chain-sync/run` · `POST /ledger/adjust`
Critique (see §14): `POST /critique/open` `{ project }` · `POST /critique/end` · `GET /critique/live` (read-only: who has invested, what's left, sends that failed or are in progress, and the last sync)
Recategorize (see §13): `POST /recategorize/preview` · `POST /recategorize/commit` `{ ids, investor?, recipient?, project?, amount? }` · `POST /recategorize/undo/preview` · `POST /recategorize/undo/commit` `{ transactionId }`
Change project (see §13): `POST /investments/move/preview` · `POST /investments/move/commit` `{ transactionId, projectNumber }`
Duplicates (see §13): `GET /duplicates/:adminWallet` · `POST /duplicates/preview` · `POST /duplicates/commit` `{ transactionId, adjustmentIds? }` · `POST /duplicates/undo/preview` · `POST /duplicates/undo/commit` `{ transactionId }`

---

## 5. Tipping flow (end to end)

1. Student enters an amount on the Projects page and clicks send.
2. [frontend/src/utils/critiqueSend.js](frontend/src/utils/critiqueSend.js) checks the critique limit with the server (§14), then builds an ethers v5 `Web3Provider`, gets a signer, and calls `contract.transfer(recipientWallet, amount)`. The homepage form sends through the same function.
3. MetaMask prompts; the transaction is mined on Sepolia.
4. The frontend reports the hash with `POST /api/critique/submitted` and shows "confirming". Nothing is credited yet; the report is a `PendingSend`.
5. Every 10 seconds [backend/lib/sends.js](backend/lib/sends.js) looks for the transfer on Etherscan. If sender, recipient, amount and project match, it is recorded through the chain sync's own import, which also raises `project.totalReceived`. If not, the student sees why it wasn't counted. After 30 minutes without a trace it is "missing"; if it does arrive later, the sync still imports it.
6. The page shows "confirmed" and re-reads the **database** balance and totals.

The unique `txHash` makes each transfer count once, whether the page's report or the chain sync (§13) records it first. The homepage form reports its sends the same way; sends straight from MetaMask are found by the sync. The admin's own sends are recorded as `adminGrant`, never as investments.

---

## 6. Semester reset workflow

Admin → **Semester**. Order matters:

0. **Freeze the design.** An archive opens in the design its semester ran on, so
   one can't be made (409; Admin → Semester → Archive says why) until the live
   design has a frozen version. Copy it to `frontend/src/archive/designs/<version>/`
   as a viewer that imports nothing live, tag it and keep an archive branch, map it
   in `frontend/src/archive/ArchiveEntry.js`, and add it to `FROZEN_DESIGNS` in
   `backend/lib/designs.js`. verify-archive check 5 fails if those two disagree.
   When a new design goes live, change `LIVE_DESIGN` there.
1. **Preview** (`GET /api/archive/preview`) — live counts of what will be captured.
2. **Create archive** (`POST /api/archive/create`) — requires a unique name. Snapshots active profiles, active projects, visible posts with their comment trees, all transactions, all bounties, active predictions, visible feed posts (with authorship), and a computed leaderboard. Wallet addresses are resolved to display names at snapshot time so archives stay readable after profiles are deleted.
3. **Clear current** (`POST /api/archive/clear-current`) — requires `confirmed: true`. Hard-deletes profiles (**except the admin wallet**), projects, posts, comments, transactions, predictions, and feed posts, and clears the chain sync's saved start time so auto-sync pauses until the next semester's first manual sync (otherwise it would re-import the cleared semester's transfers).

**Bounties are deliberately not deleted** (`1e37937`) — they're reusable course content.

Nothing on-chain is touched. Student wallets keep whatever CritCoin they hold on Sepolia across the reset.

Archives are read-only and browsable by anyone at `/archive` and `/archive/:archiveId`.

---

## 7. Images

Uploads go to **Cloudinary** via `upload_stream`, after Sharp resizing. Requires `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`. Projects and the Feed share one pipeline, [backend/lib/images.js](backend/lib/images.js); profile photos still have their own in [backend/routes/profiles.js](backend/routes/profiles.js).

- **Feed uploads** opt into `autoOrient` (applies EXIF orientation before Sharp re-encodes and drops it) and `allowHeic` (Sharp's bundled libvips cannot decode iPhone HEIC, so undecodable input goes to Cloudinary as-is and is stored as JPEG). Project uploads keep their original behavior — neither flag.
- **Delivery sizes are URL transformations**, not stored copies: [frontend/src/utils/cloudinary.js](frontend/src/utils/cloudinary.js) splices `c_limit,w_400,f_auto,q_auto` (thumbnail), `w_800` (2×), or `w_1600` (expanded) into the stored URL. Transformed delivery also strips EXIF/GPS from what browsers receive.
- **Feed public ids are random** (`feed_<24 hex>`). Project ids embed the wallet (`project_<wallet>_…`), which is fine for projects but would publish the author in a feed image URL.

Legacy images live in `backend/uploads/` and are served by `GET /api/profiles/photo/:filename` and `GET /api/projects/image/:filename`. Both apply strict filename validation to block path traversal — project images must match `project_0x<40 hex>_<13 digits>_<8-20 chars>.jpg` exactly, or the request is rejected. If an old image 404s, this pattern is the usual reason.

`backend/check-photos.js` and `backend/fix-old-photos.js` are one-off maintenance scripts for that migration.

---

## 8. Deployment mechanics

| Piece | Host | Trigger | Config |
|---|---|---|---|
| Frontend | Vercel | push to `main` | [vercel.json](vercel.json) → `bash build-for-vercel.sh`, output `build/` |
| Backend | Railway | push to `main` | [railway.json](railway.json), [nixpacks.toml](nixpacks.toml) |
| Database | MongoDB Atlas | — | `MONGO_URI` |

`build-for-vercel.sh` builds inside `frontend/` then copies the output to the repo root, because Vercel is configured with the repo root as the project directory. `REACT_APP_API_URL` is baked in at build time via `vercel.json` — changing the backend URL requires a rebuild, not just an env change.

CORS allowed origins are hardcoded in [backend/server.js](backend/server.js#L47-L65). A new frontend domain must be added there.

---

## 9. Known issues & gotchas

Ordered roughly by how much trouble they'll cause.

1. **`backend/sepolia.json` is not written by `scripts/deploy.js`.** Only the three files under `frontend/src/contracts/` are. Redeploying the contract without manually copying leaves the backend copy stale — and the backend **does** read it, in [backend/lib/chain.js](backend/lib/chain.js) (reconciliation). Copy it after any redeploy.

2. **`Token.sol` is not fully ERC-20.** No `approve`/`allowance`/`transferFrom`/`decimals`. Wallets and explorers that assume the full interface will misbehave. Amounts are whole integers.

3. **`transfer()` in Token.sol has no return value and emits `console.log`.** The `hardhat/console.sol` import ships in the deployed bytecode. Harmless on a testnet, wasteful on mainnet.

4. **`build/` is committed to the working tree but gitignored.** It's a stale leftover of the Vercel output-directory experiments (`9e23693`, `ecab348`). Ignore it locally.

5. **`v3/pages/Home.js` still reads `balanceOf`.** It is the original Hardhat boilerplate demo at `/`, kept deliberately as a standalone wallet playground. It is the one documented exception to the database-balance rule — do not treat it as a pattern to copy.

6. **The `:adminWallet` segment in admin GET paths is ignored.** It is left over from before sign-ins. `requireAdmin` guards the whole router, and new routes don't need the segment.

7. **The site uses no emoji** except the 🚀 on Admin's Deploy button, which a test looks for by name.

8. **Rate limits are per visitor address** ([backend/lib/rateLimits.js](backend/lib/rateLimits.js)): 12,000 requests / 15 min for the site, because a class can share one address, and 100 *refused* requests / 15 min on the admin and sign-in routes. A signed-in person is counted by wallet instead, so a stranger on the class wifi can't use up their requests. The address comes from Railway's `X-Real-IP`; `req.ip` is one of Railway's proxies and changes between requests. `/api/health` is exempt, and `/api/critique` counts per wallet.

9. **Ethers v5, not v6.** `new ethers.providers.Web3Provider(...)`, `token.deployed()`, `deployer.getBalance()`. Upgrading to v6 is a breaking change across `utils/critiqueSend.js`, `v3/admin/sends.js`, `v3/pages/Home.js`, `backend/lib/chain.js`, and `scripts/deploy.js`.

---

## 10. Where to start for common tasks

| Task | Files |
|---|---|
| Add a page | `PAGES` in `frontend/src/v3/V3Entry.js`, `LINKS` in `frontend/src/v3/Shell.js`, new file in `frontend/src/v3/pages/` |
| Add an API resource | new file in `backend/routes/`, model in `backend/models/`, mount in `backend/server.js` |
| Add an admin control | `backend/routes/admin.js` (the router is behind `requireAdmin`), screen in `frontend/src/v3/admin/` (`Before.js`, `During.js`, `After.js` or `Semester.js`), listed in `MOMENTS` in `Admin.js` |
| Add a toggleable setting | write a `SystemSettings` key via `POST /api/admin/settings`, read it where enforced |
| Make a page hideable from students | add it to `TOGGLEABLE_PAGES` in `backend/lib/pageVisibility.js`, `router.use(requirePageVisible("<id>"))` on its routes, then wrap it in `<PageGate>` in `frontend/src/v3/V3Entry.js` and give its link the page id in `Shell.js`. Hidden pages refuse students (403, `pageHidden: true`); the signed-in admin passes. Archive routes ignore it. |
| Change token behavior | `contracts/Token.sol` → `npx hardhat test` → redeploy → copy ABI/address to `frontend/src/contracts/` and `backend/sepolia.json` |
| Change what the public feed returns | `toPublicPost` in `backend/lib/feed.js` — an allow-list; never spread a `FeedPost` into a public response. Re-run `node backend/scripts/verify-feed.js` |
| Include new data in archives | `backend/models/SemesterArchive.js` (sub-schema), `backend/lib/archiveSnapshot.js` (capture), `backend/routes/archive.js` (read routes), `backend/lib/archiveVerify.js` (checks); the viewer is frozen (`frontend/src/archive/`), so new data needs a new design bundle — register it in [ARCHIVE-MANIFEST.md](ARCHIVE-MANIFEST.md) |
| Add a project number | Every site listed in [ARCHIVE-MANIFEST.md](ARCHIVE-MANIFEST.md), "Adding a project number" — the set is hardcoded, and the archive's leaderboard loop and the archive viewer's tabs are the two that fail silently |
| Allow a new frontend origin | `allowedOrigins` in `backend/server.js` |
| Show a balance anywhere | `fetchBalance()` from `frontend/src/utils/balance.js` — never `balanceOf` |
| Link an address or hash | `AddressLink` / `TxLink` from `frontend/src/components/ChainLink.js` |
| Read a balance server-side | `getBalance` / `getBalances` from `backend/lib/balances.js` |

---

## 11. Transaction hashes

`txHash` is a real Sepolia hash or `null`. **Never fabricate one.**

The unique index is **partial** (`partialFilterExpression: { txHash: { $type: 'string' } }`), so real hashes stay unique while any number of rows carry `null`. The old plain `unique: true` index permitted only one null document — which is precisely why the pre-refactor code invented hashes. If you ever see `E11000` on `txHash`, check that the boot migration in `server.js` ran.

- `txHash: null` → genuinely off-chain (admin correction). Renders as "off-chain".
- `hashFabricated: true` → a legacy invented hash, flagged by `backend/migrations/flag-fabricated-hashes.js`. Renders as "legacy — no on-chain record".

Fabricated values are ~19 characters; real ones are exactly 66. That length difference is how the migration tells them apart.

---

## 12. Deploy CritCoin

Runs **entirely in the admin's browser** with MetaMask — no backend RPC, no server key, no off-chain credit.

1. `GET /api/admin/deploy/roster/:adminWallet` lists every active profile (`archived: false`) with the `adminGrant` total already imported this semester. Students with no grant are checked by default; the admin's own profile is listed but can't be checked.
2. **Critique for** opens a critique (§14). While one is open it defaults to that project, so a top-up changes nothing and resets nobody's limit. With none open there is no default: the admin chooses a project, or *No critique (no limit)*. The summary line and the Confirm dialog say what will happen. After preflight and before the first transfer, `POST /api/admin/critique/open` `{ project }` opens the critique and updates the `activeCritiqueProject` setting. A stopped run leaves both already right; a failed preflight changes neither. When the sync imports a grant it records `critiqueProject` (the active project at import), shown in the Bounties tab's grants table.
3. Preflight, through MetaMask's provider: the connected account is `ADMIN_WALLET`, the network is Sepolia, and the wallet's CritCoin covers the total. Any failure sends nothing.
4. Transfers go **one at a time**, each awaited before the next (nonce safety). A rejection or failure is marked on that row and the run continues.
5. When the run ends, `POST /api/admin/chain-sync/run` runs the Etherscan sync with the saved settings, so the sends appear as `adminGrant` rows immediately. txHash dedup makes it safe to repeat. If Etherscan hasn't indexed a transfer yet, the row shows "sent, awaiting sync"; *Sync now* or the 5-minute auto-sync picks it up.

Re-running is safe by default: already-granted students start unchecked, as do students sent to earlier in the same page session. Sync from Chain must have been confirmed once (§13) for the post-run sync to work.

**Send gas** (same tab) tops students up with Sepolia ETH so they can pay for their own transfers. The table's ETH column is read through MetaMask's provider; students below the *low* threshold (default 0.005 ETH ≈ five CritCoin transfers at 20 gwei) are flagged and checked by default. Each checked student is sent `target − balance` (default target 0.01 ETH), and anyone at or above the target gets nothing. Preflight checks the wallet, the network, and that the admin's ETH covers the total plus 21k gas per send. Sends go one at a time, like the deploy. Gas is not CritCoin: nothing is written to the backend, and the sync reads only `tokentx`, so ETH sends never enter the ledger.

**Site balance / On-chain** (same table, sortable, *Refresh balances*): `GET /api/admin/deploy/balances/:adminWallet`. Site balance is `lib/balances.js`, the figure students see. On-chain is summed from the Etherscan transfer list (`chainSync.balanceCheck`), not an RPC and not `balanceOf`. A difference is flagged, not corrected; usually the sync hasn't imported a recent transfer yet.

## 13. Sync from Chain

Admin → **Sync from Chain** imports on-chain CritCoin transfers as `Transaction` rows. Logic: [backend/lib/chainSync.js](backend/lib/chainSync.js). Reads the Etherscan API V2 (`tokentx`, `chainid=11155111`, our contract) — **no RPC**. Needs `ETHERSCAN_API_KEY` on the server.

| Transfer | Recorded as | Counts as an investment? |
|---|---|---|
| Admin wallet → profile | `adminGrant` | No — balance only. Excluded from project totals, leaderboard, Explorer volume/24h, archive `totalCritCoinTransferred` |
| Profile → profile | `project_tip` on the recipient's submission for the **active critique project**; increments `totalReceived` | Yes |
| No profile, sent to the admin, recipient has no submission for the active project, self-send | skipped, listed with reason | — |

1. Choose **Credit investments to** (Project N) and **Transfers since** (default: last 24h). **Preview** writes nothing.
2. **Confirm** imports, then reports ledger vs chain balance per student. Mismatches are listed, never forced. A student's chain balance is the sum of their transfer events.
3. Confirm also saves the active project and start time (`SystemSettings` keys `activeCritiqueProject`, `chainSyncSince`). From then on the server re-runs the sync every 5 minutes (started in `server.js`). Change the active project here when the next critique starts.

Every run is idempotent: rows are keyed by real txHash (partial unique index); a project total is incremented only after its row inserts.

**Bounty payouts.** Every imported `adminGrant` arrives as `category: distribution`. Admin → Bounties → *Admin grants* lists them (date, recipient, amount, Etherscan link); the admin can re-tag one as `bountyPayout` and link a bounty. The bounty card (public and admin) then lists its payouts, and the Explorer labels the row "Bounty payout". It is still an `adminGrant`: balance only, out of the leaderboard, project totals and 24h stats. The sync only inserts, never updates, so a tag survives every re-run.

**Manual adjustment** (same tab): wallet, ± whole amount, note → one `manualAdjustment` row to/from `system`, `txHash: null`. Balance only; never an investment. For mistakes that can't be fixed on-chain — normal distributions should be real sends from the admin wallet.

**Recategorize as investment** (Explorer, admin wallet connected): turns a manual adjustment that was really an investment into one. Logic: [backend/lib/recategorize.js](backend/lib/recategorize.js). Choose investor, recipient, project (default: the active critique project; credited to the recipient's submission) and amount (default: the adjustment's).
- **Pair** (−X from the investor, +X to the recipient): merged into one investment, so neither balance changes.
- **Single +X**: one investment from the chosen investor, whose balance drops by X. If the note is a student's first name, that student is suggested as investor.
- **Preview** shows the investment, every balance change and the project total; nothing is written until **Confirm**. The write (delete adjustment(s), insert investment, bump `totalReceived`) is one MongoDB transaction.
- The result is a `project_tip` with `offChain: true`, `txHash: null`, the original adjustment's timestamp, and `recategorized` `{ fromType, originalIds, originalNotes, originals, at }`. It counts everywhere an investment does (project totals, leaderboard, Explorer and 24h stats). The Explorer labels it "Recorded by admin", with no Etherscan link.
- **Undo** (transaction details → *Undo recategorization*, same preview) deletes it and re-inserts the original adjustments from `originals`, with the same ids, notes and dates.
- The sync never touches these rows (no txHash, no transfer behind them). The investor's site balance is now lower than on-chain by design; the balance tables say "includes admin-recorded investments" (`adminRecorded` from `chainSync.balanceCheck`).
- **Don't recategorize double-send corrections.** A ± pair whose note says "double send" reverses a duplicate on-chain investment the sync already imported. It is not an investment. Use **Mark as duplicate** on the duplicate instead; it removes the pair.

**Open each critique from the deploy screen** (§12, §14); that also sets the project investments are credited to. *Credit investments to* in this tab changes only the crediting, not whether a critique is open. Both the sync and recategorize credit the recipient's submission for the active critique project, so a stale setting silently credits the wrong project. In Fall 2026 it stayed on Project 1 after Oct 6, and 27 Nov 3 / Nov 24 investments landed on Project 1. They were moved on 2026-11-29 by [backend/migrations/move-investments-to-critique-project.js](backend/migrations/move-investments-to-critique-project.js). The Admin banner shows the setting, and warns when it differs from the open critique.

**Mark as duplicate** (Explorer → investment details, or Admin → **Duplicates**, admin only): for an accidental double send the sync imported twice. Logic: [backend/lib/duplicates.js](backend/lib/duplicates.js). Sets `duplicate: true`; the row stays (the transfer is real, and its txHash keeps the sync from re-importing it) but every sum skips it via `Transaction.NOT_DUPLICATE`: balances, `totalReceived` (lowered on marking), leaderboard, Explorer and 24-hour stats. Matching correction adjustments (+X refund to the sender, −X clawback from the recipient, within 3 hours) are suggested and removed in the same step, so a fully corrected pair nets to zero balance change. Preview shows every balance and the project total; Confirm is one MongoDB transaction; the removed adjustments are kept whole in `duplicateAudit` and **Undo** restores them. The sync only inserts and never clears the flag. The balance tables say "includes duplicate sends ignored by admin" (`duplicateIgnored` from `chainSync.balanceCheck`). **Any new query that sums transactions must include `NOT_DUPLICATE`.**

**Change project** (Explorer → investment details, admin only): re-points one investment at the recipient's submission for another project. Logic: [backend/lib/moveInvestment.js](backend/lib/moveInvestment.js), shared with the migration. Preview shows both project totals; Confirm writes `relatedId`, the description's project title, both `totalReceived` counters and a `projectMoves` audit entry `{ fromProjectNumber, fromTitle, toProjectNumber, toTitle, fromDescription, at, by, … }` in one MongoDB transaction. Balances never change. Refused when the recipient has no submission for that project.

## 14. Critique limit

While a critique is open, a student can invest at most **10,000** CritCoin through the site, the project page and homepage together (`CRITIQUE_LIMIT` in [backend/lib/critique.js](backend/lib/critique.js), which holds all the rules). Reasoning: [ARCHITECTURE.md](ARCHITECTURE.md), "Critique limit".

- **Open:** choose a project on the deploy screen and confirm (§12). A different project ends the open critique first. **End:** *End critique* in the Admin banner. Opening a critique always starts a fresh limit, even for a project whose critique was ended by mistake.
- **Outside a critique** there is no limit, and the project page shows its 24-hour counter.
- **Counts:** `project_tip` rows from one student to another, including sends made outside the site and investments the admin recorded, plus sends in progress. A send made through the site belongs to the critique it was started in; anything else goes by its timestamp. **Doesn't count:** `adminGrant`, `manualAdjustment`, rows marked duplicate, anything to or from the admin wallet.
- **A send in progress** is an `InvestmentHold`: `pending` while MetaMask is open (10 minutes at most), `submitted` once there's a hash (until the ledger has it), `released` if cancelled or failed. If the page was closed early, the chain sync settles it: it matches a missing or replaced hash to the real transfer, and releases one that isn't on chain after 30 minutes. Holds never affect balances, and only the signed-in sender can make or end their own.
- **The same amount to the same person within 5 minutes** asks for confirmation, during a critique only.
- **If the check fails, MetaMask doesn't open.** The admin wallet skips the check.
- **Over the limit:** the chain can't enforce this, so a transfer sent straight from MetaMask is imported as usual. The Admin page then lists the student, the amount over and the transaction, and changes nothing. The list covers every critique this semester and clears if the send is marked as a duplicate.
- **The sync must be on** (§13, confirmed once per semester) for sends made outside the site to count. The banner warns if it's off during a critique.

Check it with `node backend/scripts/verify-critique-limit.js`: the real server, an in-memory MongoDB, the real contract on a local chain, and Chrome at phone width with a scripted MetaMask. It touches no real database or network. `--part access` checks who may do what on every route and that only real transfers count ([verify-sign-in.parts.js](backend/scripts/verify-sign-in.parts.js)); `--part phone` checks signing in and investing at phone width.
