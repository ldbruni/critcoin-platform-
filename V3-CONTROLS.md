# v3: every control that must survive the redesign

Written from the site at `e3b3caa`, before v3 started. Ticked when the control
exists in v3 and has been used there, against a local copy. Uploading an image and
clearing the site were used with the server's reply intercepted. "Test" means the end-to-end suite uses it.

## Every page
- [x] Links: Home, Profiles, Projects, Leaderboard, Explorer, Forum, Feed*, Bounties, Prediction*, Archive (full page load), Admin (admin only). *Hidden when the admin hides the page; admin always sees it.
- [x] Hidden page: "This page isn't available yet" for students, "Hidden from students" label for the admin
- [x] Sign in, Sign out, Signed in as, Try again, Don't see it? Ask again (pinned to the bottom while waiting) — Test
- [x] Switching MetaMask account restarts the page — Test

## Home
- [x] No wallet: links to MetaMask and Coinbase Wallet
- [x] Connect Wallet; dismiss a network error — Test
- [x] Balance, wallet, network messages; no tokens: Sepolia faucet link
- [x] Transfer: amount, recipient address, Transfer — Test
- [x] Limit left, over the limit, repeat question, Retry, send progress — Test
- [x] Waiting message; dismiss a transaction error

## Projects
- [x] Connect Wallet — Test
- [x] Name (or wallet) and balance — Test
- [x] Project 1–5
- [x] Own submission: image, title, materials, total received, Edit Submission
- [x] Submit/edit form: image file with preview, title, materials, Submit/Update Project, Cancel; link to create a profile
- [x] Rotate image (author or admin)
- [x] Invested in 24 hours and remaining (outside a critique)
- [x] Each submission: author photo and name, image, title, materials, received
- [x] Amount, Send CritCoin; limit left, over the limit, repeat question (Don't send / Send again), Retry, send progress — Test

## Profiles
- [x] Connect Wallet; Edit; Save Profile; Cancel — Test
- [x] Photo file with preview, name, birthday, star sign (12)
- [x] Everyone's profiles; copy wallet address; Etherscan link where shown

## Leaderboard
- [x] Top 3 for each project (no controls)

## Explorer
- [x] Filters: wallet, type, from, to; Clear filters
- [x] Stats; Previous, Next; Create sample data (development only; now shown only to the admin)
- [x] Row: from and to (Etherscan), amount, Details; Recategorize as investment (admin)
- [x] Details: transaction link, addresses, Close; admin: Undo recategorization, Mark as duplicate, Undo duplicate, Change project, Recategorize as investment

## Forum
- [x] Connect Wallet; message; Post Message — Test
- [x] Upvote, Downvote — Test; Show/hide comments
- [x] Comment; comment upvote/downvote (press again to undo); Reply, Cancel; send reply; reply upvote/downvote

## Feed
- [x] Connect Wallet to post; Show my count — Test
- [x] Caption, Add images, remove an image, Post — Test
- [x] Everyone / My posts — Test; Load more, Retry
- [x] Open a post, Close (button, Escape, backdrop)

## Bounties
- [x] Connect; create-a-profile link; list, crossed out, payouts with transaction links

## Prediction
- [x] Connect Wallet; create-a-profile link; choose a student; Submit Prediction (Final!), per project; results

## Admin
- [x] Connect Wallet; access denied, Go to Home; Sign in — Test

**Always visible**
- [x] Critique open/closed, project, opened when; credited project; mismatch and sync-off warnings
- [x] End critique — Test; Open a critique — Test
- [x] Last sync (new: was only on the sync tab); Sync now

**Before**
- [x] Whitelist: address, name, notes, Add to Whitelist, Remove — Test
- [x] Deploy: amount, Select all, Select none, Critique for, Deploy, per-student checkbox and status — Test; Sync now
- [x] Gas: low below, top up to, Refresh ETH, Send gas, per-student checkbox and status
- [x] Refresh balances; sort by site balance, by on-chain balance; mismatch count and notes
- [x] Predictions open/close, projects 2–5
- [x] Sync from Chain: credit to, since, Preview, Confirm import, result tables

**During**
- [x] Over the limit, with each transaction
- [x] New: who has invested, what's left, failed sends, sends in progress

**After**
- [x] Manual adjustment: wallet, amount, note, Record adjustment
- [x] Duplicates: suspected and marked, Mark as duplicate, Undo; dialog: corrections, Preview, Confirm
- [x] Recategorize and Change project (from the Explorer; dialog fields, Preview, Confirm, Undo)
- [x] Bounties: title, description, reward, Create/Update, Cancel, Edit, Cross Out/Restore, Delete
- [x] Admin grants: category, linked bounty
- [x] Reconciliation: Refresh, table
- [x] Manage profiles (Archive/Restore), projects (Archive/Restore), posts (Hide/Show)
- [x] Feed: run start, days, posts a day, time zone, Save; quotas; Hide/Show a post
- [x] Totals (the old Dashboard tab)

**Semester**
- [x] Page visibility: Hide from / Show to Students, for Feed and Prediction
- [x] Archive: name, description, Archive Current Semester, preview, double-sends reviewed + note, Yes, Create Archive, Cancel
- [x] Clear All Current Data, Yes, Delete Everything, Cancel; blocked reason
- [x] Existing archives: View, Edit (Update Archive, Cancel Edit), Delete
