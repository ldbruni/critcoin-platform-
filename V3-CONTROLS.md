# v3: every control that must survive the redesign

Written from the site at `e3b3caa`, before v3 started. Ticked when the control
exists in v3 and has been used there. "Test" means the end-to-end suite uses it.

## Every page
- [ ] Links: Home, Profiles, Projects, Leaderboard, Explorer, Forum, Feed*, Bounties, Prediction*, Archive (full page load), Admin (admin only). *Hidden when the admin hides the page; admin always sees it.
- [ ] Hidden page: "This page isn't available yet" for students, "Hidden from students" label for the admin
- [ ] Sign in, Sign out, Signed in as, Try again, Don't see it? Ask again (pinned to the bottom while waiting) — Test
- [ ] Switching MetaMask account restarts the page — Test

## Home
- [ ] No wallet: links to MetaMask and Coinbase Wallet
- [ ] Connect Wallet; dismiss a network error — Test
- [ ] Balance, wallet, network messages; no tokens: Sepolia faucet link
- [ ] Transfer: amount, recipient address, Transfer — Test
- [ ] Limit left, over the limit, repeat question, Retry, send progress — Test
- [ ] Waiting message; dismiss a transaction error

## Projects
- [ ] Connect Wallet — Test
- [ ] Name (or wallet) and balance — Test
- [ ] Project 1–5
- [ ] Own submission: image, title, materials, total received, Edit Submission
- [ ] Submit/edit form: image file with preview, title, materials, Submit/Update Project, Cancel; link to create a profile
- [ ] Rotate image (author or admin)
- [ ] Invested in 24 hours and remaining (outside a critique)
- [ ] Each submission: author photo and name, image, title, materials, received
- [ ] Amount, Send CritCoin; limit left, over the limit, repeat question (Don't send / Send again), Retry, send progress — Test

## Profiles
- [ ] Connect Wallet; Edit; Save Profile; Cancel — Test
- [ ] Photo file with preview, name, birthday, star sign (12)
- [ ] Everyone's profiles; copy wallet address; Etherscan link where shown

## Leaderboard
- [ ] Top 3 for each project (no controls)

## Explorer
- [ ] Filters: wallet, type, from, to; Clear filters
- [ ] Stats; Previous, Next; Create sample data (development, admin)
- [ ] Row: from and to (Etherscan), amount, Details; Recategorize as investment (admin)
- [ ] Details: transaction link, addresses, Close; admin: Undo recategorization, Mark as duplicate, Undo duplicate, Change project, Recategorize as investment

## Forum
- [ ] Connect Wallet; message; Post Message — Test
- [ ] Upvote, Downvote — Test; Show/hide comments
- [ ] Comment; comment upvote/downvote (press again to undo); Reply, Cancel; send reply; reply upvote/downvote

## Feed
- [ ] Connect Wallet to post; Show my count — Test
- [ ] Caption, Add images, remove an image, Post — Test
- [ ] Everyone / My posts — Test; Load more, Retry
- [ ] Open a post, Close (button, Escape, backdrop)

## Bounties
- [ ] Connect; create-a-profile link; list, crossed out, payouts with transaction links

## Prediction
- [ ] Connect Wallet; create-a-profile link; choose a student; Submit Prediction (Final!), per project; results

## Admin
- [ ] Connect Wallet; access denied, Go to Home; Sign in — Test

**Always visible**
- [ ] Critique open/closed, project, opened when; credited project; mismatch and sync-off warnings
- [ ] End critique — Test; Open a critique — Test
- [ ] Last sync (new: was only on the sync tab); Sync now

**Before**
- [ ] Whitelist: address, name, notes, Add to Whitelist, Remove — Test
- [ ] Deploy: amount, Select all, Select none, Critique for, Deploy, per-student checkbox and status — Test; Sync now
- [ ] Gas: low below, top up to, Refresh ETH, Send gas, per-student checkbox and status
- [ ] Refresh balances; sort by site balance, by on-chain balance; mismatch count and notes
- [ ] Predictions open/close, projects 2–5
- [ ] Sync from Chain: credit to, since, Preview, Confirm import, result tables

**During**
- [ ] Over the limit, with each transaction
- [ ] New: who has invested, what's left, failed sends, sends in progress

**After**
- [ ] Manual adjustment: wallet, amount, note, Record adjustment
- [ ] Duplicates: suspected and marked, Mark as duplicate, Undo; dialog: corrections, Preview, Confirm
- [ ] Recategorize and Change project (from the Explorer; dialog fields, Preview, Confirm, Undo)
- [ ] Bounties: title, description, reward, Create/Update, Cancel, Edit, Cross Out/Restore, Delete
- [ ] Admin grants: category, linked bounty
- [ ] Reconciliation: Refresh, table
- [ ] Manage profiles (Archive/Restore), projects (Archive/Restore), posts (Hide/Show)
- [ ] Feed: run start, days, posts a day, time zone, Save; quotas; Hide/Show a post
- [ ] Totals (the old Dashboard tab)

**Semester**
- [ ] Page visibility: Hide from / Show to Students, for Feed and Prediction
- [ ] Archive: name, description, Archive Current Semester, preview, double-sends reviewed + note, Yes, Create Archive, Cancel
- [ ] Clear All Current Data, Yes, Delete Everything, Cancel; blocked reason
- [ ] Existing archives: View, Edit (Update Archive, Cancel Edit), Delete
