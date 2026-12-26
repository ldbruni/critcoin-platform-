# CritCoin — Architecture

Design decisions and the reasoning behind them. For the operational map of the
system — data model, full API surface, semester workflow, deployment mechanics —
see [HANDOFF.md](HANDOFF.md).

---

## Balance authority

**The chain is the record of transfers. The MongoDB `Transaction` ledger is an
index of them**, filled by importing real on-chain transfers (Sync from Chain,
[backend/lib/chainSync.js](backend/lib/chainSync.js)), plus a small number of
off-chain admin corrections. Every balance shown in the app is computed from
that ledger.

> This supersedes the earlier rule that the database is authoritative and drift
> is only ever reported. That rule broke in Fall 2026: the admin distributed
> CritCoin by hand from MetaMask and students invested from the homepage, so
> every real transfer was on Sepolia and none was in the database.

### The rules

1. **Balances come from the ledger.** Every balance rendered in the frontend is
   computed from `Transaction` documents, via
   `GET /api/explorer/balance/:wallet` (backed by
   [backend/lib/balances.js](backend/lib/balances.js)). No page calls
   `balanceOf`. The only exception is
   [frontend/src/components/Dapp.js](frontend/src/components/Dapp.js), the
   original Hardhat boilerplate demo at `/`, which is not a CritCoin app surface.

2. **Balance is derived, never cached.** It is always
   `sum(received) − sum(sent)` over the ledger. A stored balance field would be a
   second ledger that could itself fall out of step with the transactions.

3. **On-chain transfers are imported, from Etherscan.** Sync from Chain reads
   the contract's transfers from the Etherscan API (never the Sepolia RPC) and
   writes one `Transaction` per real txHash:
   - from the admin wallet → `adminGrant` (balance only; never an investment);
   - student → student → `project_tip`, credited to the recipient's submission
     for the **active critique project** (an admin setting);
   - anything else (no profile, sent to the admin, recipient has no submission)
     → skipped and listed. A profile is never invented.

   The admin previews and confirms the first sync; after that it runs every 5
   minutes on its own. The txHash unique index makes every run idempotent, and a
   tip already recorded by the project page's send flow counts as imported.

4. **Off-chain rows are the exception, and are labelled.** `manualAdjustment`
   (Admin → Sync from Chain → Manual adjustment) fixes mistakes that cannot be
   fixed on-chain; it affects balance only. Normal distributions are real sends
   from the admin wallet, picked up as `adminGrant`. The one other off-chain
   row is an investment the admin **recategorized** from manual adjustment(s)
   when students couldn't send on-chain: a `project_tip` with `offChain: true`
   and `txHash: null`, labelled "Recorded by admin", keeping the originals so
   it can be undone ([backend/lib/recategorize.js](backend/lib/recategorize.js)).
   It is made only from existing manual adjustments, never from scratch.

5. **Mismatches are reported, not forced.** After every sync the ledger balance
   of each student is compared with their on-chain balance (the sum of their
   transfer events — `Token.sol` moves balances only through `transfer()`).
   Expected causes: a skipped transfer, transfers from before the sync's start
   time (e.g. a wallet reused from an earlier semester), a manual adjustment.
   `GET /api/admin/reconcile/:adminWallet` remains a read-only RPC diagnostic.

### Why import instead of reading balances from the chain

A raw `balanceOf` cannot say *why* a student holds what they hold. The app needs
each transfer classified — grant or investment, and in which project — for
project totals, the leaderboard and the Explorer. Importing transfers gives both:
the chain stays the source of truth for what moved, and the ledger adds the
course meaning.

---

## Critique limit

**While a critique is open, the site won't open MetaMask for a send that would
take a student past 10,000.** Both send forms ask the server first
([backend/lib/critique.js](backend/lib/critique.js)).

- **The amount is set aside before MetaMask opens.** The ledger alone is too
  late: a homepage send is in no database until the chain sync imports it, up to
  five minutes later. So the server keeps a short-lived `InvestmentHold` from the
  check until the `Transaction` row exists. Each send counts once: a hold stops
  counting when its transaction is in the ledger.
- **A hold is not a balance row.** It never moves CritCoin, and no balance, total
  or statistic reads it. The ledger still has only the writers listed under
  "Balance authority".
- **It fails closed.** If the limit can't be checked, nothing is sent, because a
  transfer can't be taken back. That is why these routes have their own rate
  limit: the site-wide one counts by address, and a class shares one.
- **It guards against mistakes, not a determined student.** `Token.sol` has no
  limit. Holds belong to the signed-in sender, so nobody can use up or free
  someone else's limit (see "Signing in"). Transfers that skip the site really happened, so they are imported in full and
  only reported to the admin. Nothing is rejected, trimmed or hidden.

---

## Whitelist admission

**Roster membership is the only requirement to create a profile or to post.**
Holding CritCoin is a score, not a permission.

The app used to gate posting and project submission on holding ≥1 CritCoin, and
issued every new profile a 1-CritCoin "joining credit" purely so that gate could
be satisfied. That was circular — the credit existed only to clear the gate that
measured it — and it put an economic signal in charge of access control. Both the
gate and the credit are gone. A student with a balance of 0 is in good standing.

Admission is now a single question, asked in one place
([backend/lib/whitelist.js](backend/lib/whitelist.js)): is this address on the
roster? The `Whitelist` collection answers it, addresses are normalized to
lowercase on every read and write, and the check is **unconditional** — there is
no setting that turns it off. The instructor manages the roster from the admin
panel, behind the same admin sign-in as every other admin action.

The check runs on every post and submission, not only at signup, so removing a
wallet from the roster takes effect immediately.

The address checked is the one that signed in, not one the request names.

---

## Signing in

**A wallet address is public, so claiming one proves nothing.** Each person signs
one message when they connect. It costs no gas and moves nothing. The server
then knows who is asking for 12 hours ([backend/lib/session.js](backend/lib/session.js)).

- **The message** is standard EIP-4361, so MetaMask itself warns if another site
  asks for it. The server writes it, for one wallet, one site and one use within
  10 minutes; a signature can't be replayed or carried over from elsewhere.
- **A bearer token, not a cookie.** The site and the API are on different
  domains, and phone wallet browsers block third-party cookies. The token stays
  in the browser; the database keeps only its hash.
- **One check for everyone.** `requireSignIn` and `requireAdmin` guard routes.
  The admin is whoever signed in with `ADMIN_WALLET`. If the check errors, the
  answer is 503, not access. No environment skips it.
- **A request that names someone else is refused** (403), not quietly carried
  out as the signed-in person: the page and the sign-in disagree, and the student
  should see that.
- **Signing in is a visible step.** An earlier attempt (August 2026) asked for
  the signature in the background, inside the first post. Its preview site was
  talking to a server without the sign-in route, so the request for the message
  failed, MetaMask was never asked, and the page said only "Error submitting
  post". Now a bar says what is happening, and every failure has its own message
  and a retry ([frontend/src/components/SignInBar.js](frontend/src/components/SignInBar.js)).
- **Never after coins have moved.** A send checks that the sign-in has at least
  15 minutes left before MetaMask opens. Nothing asks for a signature afterwards.

## Confirming a send

**A hash from the browser is a claim, not a record.** It is public and easy to
invent, copy or misdescribe. A report is stored as a `PendingSend`, which moves no balance
and no project total. Every 10 seconds the server compares waiting reports with
the transfers of this contract on Etherscan: same sender, recipient and amount,
the project belongs to the recipient, and it isn't from an earlier semester.
Then it is imported exactly as the chain sync would import it. `txHash` is
unique, so whichever comes first is the one that counts.

The student's own limit counts the send at once, from its hold. The project total
waits for the chain. If Etherscan is slow or down, the report keeps waiting and
the student is told that the coins were sent and not to send them again.

---

## Feed authorship

**The Feed hides authorship in the API, not in the UI.** Posts are stored
like any other content — `FeedPost.authorWallet`, visible to the instructor in
the admin panel, the database, and the semester archive. What students get is
different: the public feed response carries no author field of any kind.

Hiding the name only in React would still ship it in the JSON, where anyone
can read it in the browser's network tab. So the guarantee lives on the server:

- **One serializer.** `toPublicPost` in
  [backend/lib/feed.js](backend/lib/feed.js) is the only shape in which a feed
  post leaves the server on a public route. It is an allow-list (`_id`, `text`,
  `images`, `createdAt`), so a field added to the model later does not leak by
  default. The feed query also projects `authorWallet` out, as a second guard.
- **Image URLs carry no identity.** Feed images get random Cloudinary public
  ids; the project uploader's `project_<wallet>_…` naming would put the author
  in every URL.
- **Own posts need a sign-in.** A "posts by wallet X" endpoint that believed the
  request would let anyone map the whole feed by asking for each roster wallet.
  `GET /api/feed/mine` takes no wallet: it answers for whoever signed in.
- **The archive keeps authorship but serves it only to the admin.** See
  [ARCHIVE-MANIFEST.md](ARCHIVE-MANIFEST.md).

This is display-hiding, not anonymity: the instructor and database always know
who posted what, and posting times are public, so a determined observer can
still correlate timing. There is no reveal flow because nothing was ever hidden
server-side.

The quota (posts today / this run) is computed server-side in the class time
zone (`feedTimeZone`, default `America/New_York`) and shown only to the signed-in
poster and the admin.

---

## Transaction hashes

`Transaction.txHash` holds a real Sepolia hash or `null`. It is **never**
fabricated.

Before this refactor both `/api/projects/send-coin` and the admin deploy wrote
`` `0x${Math.random().toString(16).substr(2,64)}` `` — a ~19-character string
that resolves to nothing on Etherscan. That was not merely sloppy: `txHash`
carried a plain `unique: true` index, which permits only a *single* document with
a null value, so fabricating a hash was the only way to insert more than one
off-chain row.

The index is now **partial** (see
[backend/models/Transaction.js](backend/models/Transaction.js)):

```js
{ unique: true, partialFilterExpression: { txHash: { $type: 'string' } } }
```

Real hashes stay unique; any number of rows may carry `null`. A one-time boot
migration in [backend/server.js](backend/server.js) drops the legacy index and
rebuilds it, and must call `syncIndexes()` to do so — dropping alone races
Mongoose's own autoIndex pass and fails with `IndexOptionsConflict`.

Legacy fabricated hashes are left in place but flagged `hashFabricated: true` by
[backend/migrations/flag-fabricated-hashes.js](backend/migrations/flag-fabricated-hashes.js),
which discriminates on length: real hashes match `/^0x[0-9a-f]{64}$/i`,
fabricated ones never do. The UI renders them as "legacy — no on-chain record"
rather than linking to a dead Etherscan page.

A `null` hash means the row is genuinely off-chain (admin
correction) and renders as "off-chain". Counts of both appear in
the reconciliation report as drift signals.

---

## Deploy: browser-side, imported like any other send

Admin → **Deploy CritCoin** is a batch of ordinary admin sends. It runs entirely
in the admin's browser through MetaMask — the same path as a manual send — and
writes nothing to the database itself. The Etherscan sync imports the transfers
as `adminGrant` rows, exactly as it would hand-sent ones.

**The backend holds no private key and is not on the deploy path.** It serves
the checklist (`GET /api/admin/deploy/roster/:adminWallet`: active profiles and
the `adminGrant`s already imported) and, after the run, triggers the sync
(`POST /api/admin/chain-sync/run`). Preflight — admin account, Sepolia network,
enough CritCoin for the total — reads MetaMask's provider, not a server RPC.

**Transfers are strictly sequential.** Concurrent sends from one wallet collide
on the nonce; each `tx.wait()` completes before the next begins. A rejection or
failure is marked and the loop continues to the next student.

**"Already granted" comes from the ledger.** Students holding an `adminGrant`
start unchecked, so a later deploy to one absent student re-sends to nobody else.
Because Etherscan can lag a transfer by a little, sends from the current page
session also stay unchecked until the import catches up.

> This replaced a server-coordinated deploy (`/deploy/start`, `/deploy/record`,
> a `Deploy` collection) that credited the ledger off-chain before sending and
> needed the backend's Sepolia RPC for preflight. The RPC was unreachable, and
> off-chain credits contradict "import, never invent", so it never ran.
