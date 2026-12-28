// verify-archive: the repeatable check that a semester archive is complete,
// correct, and independent of the live site.
//
//   node scripts/verify-archive.js --name "Fall 2026" \
//     --frontend https://critcoin.art --api https://critcoin.up.railway.app \
//     [--uri <mongoUri> --db <name>]   database (default: MONGO_URI from .env)
//     [--record]                       store the result on the archive (unlocks clear-current when all pass)
//     [--skip-isolation-build]         check 5: import-graph check only, no mutated rebuild
//     [--out <dir>]                    screenshots and report (default: OS temp dir)
//
// Checks (see ARCHIVE-MANIFEST.md, "verify-archive"):
//   1. Every collection is archived with matching counts, or excluded with a reason.
//   2. Every archived page loads with the archive's data, no console errors,
//      no failed requests, no sideways overflow, at desktop and phone widths;
//      public responses carry no birthdays, Feed authors or balances; each
//      archive opens in its own design. The browser keeps normal web security,
//      so an API that refuses the site's address (CORS) fails here.
//      The live site's list opens every archive, and each leads back to it.
//   3. Project totals, leaderboard order and balances match.
//   4. Every image loads, rotated ones with their rotation.
//   5. Changing the live theme and a live component leaves archive pages
//      unchanged: the archive bundle imports nothing from the live site, and a
//      build with mutated live styles/components renders identical archive pages.
//
// PART means everything the archive holds passed, but it never stored some figures
// (Fall 2025 and Winter 2026: "not saved for this archive"). Nothing is invented to
// fill them in.
//
// Suspected double sends and ledger-vs-chain mismatches are reported, never failed.
// Run it after a clear as well: that is what exposes a page still reading live data.

require("dotenv").config({ path: require("path").join(__dirname, "..", ".env"), quiet: true });
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { exec, execSync } = require("child_process");
const { promisify } = require("util");
const validator = require("validator");
const mongoose = require("mongoose");
const SemesterArchive = require("../models/SemesterArchive");
const { verifyData, checkPublicShape } = require("../lib/archiveVerify");
const { sourceFingerprint } = require("../lib/archiveSnapshot");
const { LIVE_DESIGN, FROZEN_DESIGNS } = require("../lib/designs");

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const flag = (name) => process.argv.includes(name);
const REPO = path.resolve(__dirname, "..", "..");
const FRONTEND = path.join(REPO, "frontend");

const VIEWPORTS = { desktop: { width: 1366, height: 900 }, phone: { width: 390, height: 844, isMobile: true, hasTouch: true } };

// The API allows a fixed number of requests per window (see
// lib/rateLimits.js), possibly shared with everyone using the site. Follow its
// rate-limit headers and wait for the next window before eating into RESERVE.
const RESERVE = 40;
const rate = { remaining: Infinity, resetAt: 0 };
function noteRate(get) {
  const remaining = Number(get("ratelimit-remaining") ?? NaN);
  const reset = Number(get("ratelimit-reset") ?? NaN);
  if (Number.isNaN(remaining) || Number.isNaN(reset)) return;
  // Parallel responses arrive out of order; keep the lowest count in a window.
  rate.remaining = Date.now() > rate.resetAt ? remaining : Math.min(rate.remaining, remaining);
  rate.resetAt = Date.now() + reset * 1000;
}
async function pace(needed) {
  if (Date.now() > rate.resetAt || rate.remaining - needed >= RESERVE) return;
  const ms = rate.resetAt - Date.now() + 2000;
  console.log(`(rate limit: ${rate.remaining} requests left, waiting ${Math.ceil(ms / 1000)}s for the next window)`);
  await new Promise((r) => setTimeout(r, ms));
}
async function apiFetch(url) {
  await pace(1);
  const res = await fetch(url);
  noteRate((h) => res.headers.get(h));
  return res;
}
// Opens a page of the site, counting the API requests it makes.
const REQUESTS_PER_PAGE = 5;
function watchRate(page, api) {
  page.on("response", (r) => { if (r.url().startsWith(api)) noteRate((h) => r.headers()[h]); });
}

// What each archived page must show, from the archive's own data.
function expectations(archive) {
  const s = archive.stats || {};
  return {
    overview: { text: ["Statistics", String(s.totalProfiles ?? 0)] },
    profiles: { text: [`Community Profiles (${(archive.profiles || []).length})`] },
    projects: { text: ["Select Project:"], perProject: true },
    leaderboard: { text: ["CritCoin Leaderboard"] },
    forum: {
      text: [`Forum Posts (${(archive.posts || []).length})`],
      // Stored escaped; must read as the student typed it.
      posts: (archive.posts || []).map((p) => validator.unescape(p.content || ""))
    },
    feed: { text: [`${s.totalFeedPosts} posts, shown without names`], minImages: Math.min(1, s.totalFeedPosts || 0), skip: !(s.totalFeedPosts > 0) },
    explorer: { text: [`of ${(archive.transactions || []).length} transactions`] },
    bounties: { text: [`Bounties (${(archive.bounties || []).length})`] },
    prediction: { text: (archive.predictions || []).length ? ["Prediction Market"] : ["No predictions this semester."] }
  };
}

const check = (id, name) => ({ id, name, passed: true, failures: [], notes: [], notSaved: [] });
const fail = (c, msg) => { c.passed = false; c.failures.push(msg); };

// Scroll the whole page so lazy images load, then report broken ones.
async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(async () => {
    const step = window.innerHeight;
    for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 120));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 30000 }).catch(() => {});
}

async function pageProblems(page) {
  return page.evaluate(() => ({
    brokenImages: [...document.images].filter((i) => i.offsetParent !== null && (!i.complete || i.naturalWidth === 0)).map((i) => i.src),
    images: [...document.images].filter((i) => i.naturalWidth > 0).length,
    overflowX: document.documentElement.scrollWidth - window.innerWidth,
    loading: /\bLoading\.\.\./.test(document.body.innerText),
    text: document.body.innerText,
    scope: document.querySelector('[data-theme-scope="page"]')?.className || null
  }));
}

// 2. Pages.
async function checkPages(browser, archive, { frontend, api, outDir }) {
  const c = check(2, "Archived pages load with the archive's data");
  const exp = expectations(archive);
  await Promise.all(Object.entries(VIEWPORTS).map(async ([vpName, vp]) => {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.hasTouch });
    for (const [section, e] of Object.entries(exp)) {
      if (e.skip) { c.notes.push(`${section}: not shown (archive has no data for it)`); continue; }
      const page = await context.newPage();
      watchRate(page, api);
      await pace(REQUESTS_PER_PAGE);
      const errors = [];
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      page.on("pageerror", (err) => errors.push(err.message));
      page.on("response", (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
      page.on("requestfailed", (r) => errors.push(`request failed ${r.url()} ${r.failure()?.errorText}`));
      const url = `${frontend}/archive/${archive._id}/${section}?view=current`;
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await settle(page);
      const where = `${section} @${vpName}`;
      let p = await pageProblems(page);
      for (const t of e.text || []) if (!p.text.includes(t)) fail(c, `${where}: missing "${t}"`);
      if (e.posts) {
        const squash = (s) => s.replace(/\s+/g, " ").trim();
        const shown = squash(p.text);
        const missing = e.posts.filter((t) => !shown.includes(squash(t))).length;
        if (missing) fail(c, `${where}: ${missing} of ${e.posts.length} posts don't read as typed`);
      }
      if (await page.getByRole("button", { name: "balances" }).count()) fail(c, `${where}: links to a Balances page`);
      const projectTabs = e.perProject && await page.getByRole("button", { name: "Project 1", exact: true }).count();
      if (e.perProject && !projectTabs) fail(c, `${where}: no project buttons`);
      if (projectTabs) {
        for (let n = 1; n <= 5; n++) {
          const expected = (archive.projects || []).filter((x) => x.projectNumber === n);
          await page.getByRole("button", { name: `Project ${n}`, exact: true }).click();
          await settle(page);
          const q = await pageProblems(page);
          // Rendered text collapses and trims whitespace; compare the same way.
          const shownText = q.text.replace(/\s+/g, " ");
          for (const pr of expected) if (!shownText.includes(pr.title.replace(/\s+/g, " ").trim())) fail(c, `${where} P${n}: missing "${pr.title}"`);
          if (q.brokenImages.length) fail(c, `${where} P${n}: ${q.brokenImages.length} broken images`);
          if (q.images < expected.filter((x) => x.image).length) fail(c, `${where} P${n}: ${q.images} images loaded, expected ${expected.length}`);
        }
      }
      if (e.minImages && p.images < e.minImages) fail(c, `${where}: no images loaded`);
      if (p.loading) fail(c, `${where}: still "Loading..."`);
      if (p.brokenImages.length) fail(c, `${where}: broken images ${p.brokenImages.slice(0, 3).join(", ")}`);
      if (p.overflowX > 1) fail(c, `${where}: page scrolls sideways by ${p.overflowX}px`);
      if (errors.length) fail(c, `${where}: ${errors.slice(0, 3).join(" | ")}`);
      if (outDir) await page.screenshot({ path: path.join(outDir, `${section}-${vpName}.png`), fullPage: true }).catch(() => {});
      await page.close();
    }
    await context.close();
  }));
  c.notes.push(`${Object.values(exp).filter((e) => !e.skip).length} pages x ${Object.keys(VIEWPORTS).length} widths`);
  return c;
}

// 2c. Each archive opens in the design it recorded (v1 archives in Classic).
async function checkDesignDefaults(browser, { frontend, api }) {
  const c = check("2c", "Each archive opens in its own design");
  const list = await (await apiFetch(`${api}/api/archive`)).json();
  const page = await browser.newPage();
  watchRate(page, api);
  for (const a of list) {
    await pace(REQUESTS_PER_PAGE);
    await page.goto(`${frontend}/archive/${a._id}`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-theme-scope="page"]', { timeout: 20000 }).catch(() => {});
    await page.waitForLoadState("networkidle").catch(() => {});
    const scope = await page.evaluate(() => document.querySelector('[data-theme-scope="page"]')?.className);
    if (scope !== `theme-${a.designVersion}`) fail(c, `"${a.name}" (${a.designVersion}) opened as ${scope}`);
    else c.notes.push(`"${a.name}" opens in ${a.designVersion}`);
  }
  await page.close();
  return c;
}

// 2e. The live site's list opens every archive, and each has a way back to it.
async function checkList(browser, { frontend, api }) {
  const c = check("2e", "The list opens each archive, and Back to Archives returns to it");
  const list = await (await apiFetch(`${api}/api/archive`)).json();
  await Promise.all(Object.entries(VIEWPORTS).map(async ([vpName, vp]) => {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.hasTouch });
    const page = await context.newPage();
    watchRate(page, api);
    for (const a of list) {
      await pace(REQUESTS_PER_PAGE * 3);
      try {
        await page.goto(`${frontend}/archive`, { waitUntil: "domcontentloaded" });
        await page.locator(`a.period[href="/archive/${a._id}"]`).click({ timeout: 20000 });
        await page.waitForSelector(`.theme-${a.designVersion}[data-theme-scope="page"]`, { timeout: 20000 });
        await page.getByText("Back to Archives").click({ timeout: 20000 });
        await page.locator(`a.period[href="/archive/${a._id}"]`).waitFor({ timeout: 20000 });
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (wide > 1) fail(c, `the list @${vpName} scrolls sideways by ${wide}px`);
      } catch (err) { fail(c, `"${a.name}" @${vpName}: ${err.message.split("\n")[0]}`); }
    }
    await context.close();
  }));
  c.notes.push(`${list.length} archives opened and closed at ${Object.keys(VIEWPORTS).length} widths`);
  return c;
}

// 2d. The API accepts requests from the site's own address in a browser with
// normal web security, and an archive page survives being opened directly and
// refreshed.
async function checkBrowserAccess(browser, archive, { frontend, api }) {
  const c = check("2d", "The site can reach the API with normal browser security");
  const page = await browser.newPage();
  watchRate(page, api);
  await pace(REQUESTS_PER_PAGE * 2 + 1);
  const res = await page.goto(`${frontend}/archive/${archive._id}/overview`, { waitUntil: "domcontentloaded" });
  if (!res.ok()) fail(c, `opening an archive page directly: HTTP ${res.status()}`);
  const origin = await page.evaluate(() => window.location.origin);
  const read = await page.evaluate((u) => fetch(u, { cache: "no-store" }).then((r) => r.status, (e) => e.message), `${api}/api/archive`);
  if (read !== 200) fail(c, `${api} refused a request from ${origin}: ${read}`);
  else c.notes.push(`${api} accepts requests from ${origin}`);
  for (const step of ["opened directly", "refreshed"]) {
    if (step === "refreshed") {
      const again = await page.reload({ waitUntil: "domcontentloaded" });
      if (!again.ok()) fail(c, `refreshing an archive page: HTTP ${again.status()}`);
    }
    await page.waitForFunction((n) => document.body.innerText.includes("Statistics") && document.body.innerText.toLowerCase().includes(n.toLowerCase()), archive.name, { timeout: 20000 })
      .then(() => c.notes.push(`archive page ${step}: loads`), () => fail(c, `archive page ${step}: did not show the archive`));
  }
  await page.close();
  return c;
}

// 2b. Public API responses.
async function checkPublic(archive, api) {
  const pub = await (await apiFetch(`${api}/api/archive/${archive._id}`)).json();
  const feed = (await (await apiFetch(`${api}/api/archive/${archive._id}/feed`)).json()).posts;
  const c = checkPublicShape(pub, feed);
  for (const sec of ["profiles", "predictions", "bounties"]) {
    const body = await (await apiFetch(`${api}/api/archive/${archive._id}/${sec}`)).text();
    if (/"birthday"/.test(body)) fail(c, `GET /:id/${sec} contains birthdays`);
  }
  const bal = await apiFetch(`${api}/api/archive/${archive._id}/balances`);
  if (bal.status !== 404) fail(c, `GET /:id/balances answers HTTP ${bal.status}, expected 404`);
  const live = await (await apiFetch(`${api}/api/profiles`)).text();
  if (/"birthday"/.test(live)) fail(c, "live GET /api/profiles contains birthdays");
  return c;
}

// 5a. The archive bundle's import graph stays inside src/archive (plus the
// frozen theme-v1.css and npm packages).
function importClosure(entry) {
  const seen = new Set();
  const outside = [];
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!/\.(js|jsx)$/.test(file)) return;
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/(?:import\s[^'"]*?from\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      if (!spec.startsWith(".")) continue;
      let target = path.resolve(path.dirname(file), spec);
      for (const cand of [target, `${target}.js`, path.join(target, "index.js")]) {
        if (fs.existsSync(cand) && fs.statSync(cand).isFile()) { target = cand; break; }
      }
      visit(target);
    }
  };
  visit(entry);
  const archiveDir = path.join(FRONTEND, "src", "archive") + path.sep;
  const allowed = new Set([path.join(FRONTEND, "src", "styles", "theme-v1.css")]);
  for (const f of seen) if (!f.startsWith(archiveDir) && !allowed.has(f)) outside.push(path.relative(REPO, f));
  return { files: seen.size, outside };
}

// 5b. Build the frontend twice - as is, and with the live theme and a live
// component changed - and compare archive pages' computed styles.
async function buildCopy(dir, api, mutate) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const item of ["src", "public", "package.json"]) fs.cpSync(path.join(FRONTEND, item), path.join(dir, item), { recursive: true });
  execSync(process.platform === "win32" ? `mklink /J "${path.join(dir, "node_modules")}" "${path.join(FRONTEND, "node_modules")}"` : `ln -s "${path.join(FRONTEND, "node_modules")}" "${path.join(dir, "node_modules")}"`, { shell: process.platform === "win32" ? "cmd.exe" : "/bin/sh", stdio: "ignore" });
  if (mutate) {
    const change = (file, edit) => {
      const full = path.join(dir, "src", file);
      const before = fs.readFileSync(full, "utf8");
      const after = edit(before);
      if (after === before) throw new Error(`check 5 no longer changes ${file}; update buildCopy`);
      fs.writeFileSync(full, after);
    };
    // The live stylesheet: different values and a different layout. Selectors
    // the archive uses too, so a stylesheet leaking into it would show.
    change("v3/v3.css", (css) => `${css}
:root { --ink: #ff00ff; --paper: #00ff00; --surface-card: #ff00ff; --text-body: #00ff00; --font-heading: "Comic Sans MS"; }
body { margin-top: 40px !important; }
h1, h2 { letter-spacing: 9px !important; }
.nav-link, .artistic-card { padding: 30px !important; }
`);
    // Live components, and the helpers with the same names as the archive's own.
    change("v3/Shell.js", (js) => js.replace('<header className="bar">', '<header className="bar" style={{ outline: "5px solid red", padding: 20 }}>'));
    change("v3/FeedGrid.js", (js) => js.replace(/return \(/, 'return (<div style={{ padding: 50, border: "9px solid red" }}>{null}</div>) || ('));
    change("utils/cloudinary.js", (js) => js.replace("c_limit,w_400", "c_limit,w_40"));
  }
  await promisify(exec)("npx react-scripts build", { cwd: dir, maxBuffer: 1 << 26, env: { ...process.env, CI: "false", REACT_APP_API_URL: api, PUBLIC_URL: "/", GENERATE_SOURCEMAP: "false", BUILD_PATH: path.join(dir, "build") } });
  return path.join(dir, "build");
}

// Serves a build, and answers its /api reads from the real API. Both builds
// share one cache, so they show the same data and each read is made once; and
// the pages call their own address, so no browser security has to be relaxed.
function serve(dir, port, api, cache) {
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".svg": "image/svg+xml" };
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith("/api/")) {
      try {
        if (!cache.has(req.url)) cache.set(req.url, apiFetch(api + req.url).then(async (r) => ({ status: r.status, type: r.headers.get("content-type"), body: Buffer.from(await r.arrayBuffer()) })));
        const r = await cache.get(req.url);
        res.writeHead(r.status, { "Content-Type": r.type || "application/json" });
        res.end(r.body);
      } catch (err) {
        res.writeHead(502);
        res.end();
      }
      return;
    }
    let file = path.join(dir, decodeURIComponent(req.url.split("?")[0]));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, "index.html");
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

const STYLE_PROPS = ["display", "position", "color", "background-color", "background-image", "font-family", "font-size", "font-weight", "letter-spacing", "line-height", "padding-top", "padding-left", "margin-top", "margin-left", "border-top-width", "border-top-color", "border-radius", "width", "height", "outline-style", "box-shadow", "text-transform", "opacity", "grid-template-columns", "gap"];

async function styleFingerprint(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" }).catch(() => {});
  await settle(page);
  return page.evaluate((props) => {
    const out = [];
    for (const el of [document.body, ...document.body.querySelectorAll("*")]) {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      out.push(`${el.tagName}|${props.map((p) => cs.getPropertyValue(p)).join("|")}|${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`);
    }
    return out;
  }, STYLE_PROPS);
}

async function checkIsolation(browser, archive, { api, skipBuild, workDir }) {
  const c = check(5, "Archive pages are independent of the live site");
  const closure = importClosure(path.join(FRONTEND, "src", "archive", "ArchiveEntry.js"));
  if (closure.outside.length) fail(c, `archive bundle imports live files: ${closure.outside.join(", ")}`);
  else c.notes.push(`archive bundle: ${closure.files} files, none outside src/archive except the frozen theme-v1.css`);
  // What the server thinks is frozen is what the site can open.
  const entry = fs.readFileSync(path.join(FRONTEND, "src", "archive", "ArchiveEntry.js"), "utf8");
  const bundles = [...entry.matchAll(/^\s*(v\d+): \(\) => import\("\.\/designs\/(v\d+)"\)/gm)].filter((m) => fs.existsSync(path.join(FRONTEND, "src", "archive", "designs", m[2], "index.js"))).map((m) => m[1]);
  if (bundles.join() !== FROZEN_DESIGNS.join()) fail(c, `backend/lib/designs.js lists ${FROZEN_DESIGNS.join(", ")} as frozen, ArchiveEntry.js opens ${bundles.join(", ")}`);
  if (!fs.existsSync(path.join(FRONTEND, "src", LIVE_DESIGN))) fail(c, `backend/lib/designs.js says the live design is ${LIVE_DESIGN}, but frontend/src/${LIVE_DESIGN} doesn't exist`);
  const liveEntry = fs.readFileSync(path.join(FRONTEND, "src", "index.js"), "utf8");
  if (!/archive\/ArchiveEntry/.test(liveEntry)) fail(c, "src/index.js does not route /archive to the archive bundle");
  if (skipBuild) { c.notes.push("mutated rebuild skipped (--skip-isolation-build)"); return c; }

  const [base, mutated] = await Promise.all([
    buildCopy(path.join(workDir, "baseline"), "http://localhost:3010", false),
    buildCopy(path.join(workDir, "mutated"), "http://localhost:3012", true)
  ]);
  const cache = new Map();
  const [s1, s2] = [await serve(base, 3010, api, cache), await serve(mutated, 3012, api, cache)];
  // Separate contexts, so the two pages render at the same time.
  const [pageA, pageB] = await Promise.all([1, 2].map(() => browser.newPage({ viewport: VIEWPORTS.desktop })));
  const both = (p) => Promise.all([styleFingerprint(pageA, `http://localhost:3010${p}`), styleFingerprint(pageB, `http://localhost:3012${p}`)]);
  try {
    const [liveA, liveB] = await both("/explorer");
    if (JSON.stringify(liveA) === JSON.stringify(liveB)) fail(c, "the mutation did not change the live site, so the comparison proves nothing");
    else c.notes.push("mutation changes live pages (control)");
    const sections = Object.entries(expectations(archive)).filter(([, e]) => !e.skip).map(([k]) => k);
    for (const view of ["current", "classic"]) {
      for (const section of sections) {
        const [a, b] = await both(`/archive/${archive._id}/${section}?view=${view}`);
        if (JSON.stringify(a) !== JSON.stringify(b)) {
          const i = a.findIndex((x, k) => x !== b[k]);
          fail(c, `${section} (${view}) differs after changing the live site: element ${i}: ${a[i]} vs ${b[i]}`);
        }
      }
      c.notes.push(`${sections.length} archive pages identical in ${view === "current" ? "v2" : "Classic (v1)"} with the live theme and components changed`);
    }
  } finally {
    await Promise.all([pageA.close(), pageB.close()]);
    s1.close(); s2.close();
  }
  return c;
}

(async () => {
  const name = arg("--name");
  const frontend = (arg("--frontend") || "").replace(/\/$/, "");
  const api = (arg("--api") || "").replace(/\/$/, "");
  if (!name || !frontend || !api) throw new Error('Usage: node scripts/verify-archive.js --name "<archive>" --frontend <url> --api <url> [--uri <mongoUri> --db <name>] [--record]');
  const outDir = arg("--out", fs.mkdtempSync(path.join(os.tmpdir(), "verify-archive-")));
  fs.mkdirSync(outDir, { recursive: true });

  await mongoose.connect(arg("--uri", process.env.MONGO_URI), arg("--db") ? { dbName: arg("--db") } : {});
  console.log(`Database: ${mongoose.connection.name}   Frontend: ${frontend}   API: ${api}\n`);
  const archive = await SemesterArchive.findOne({ name }).lean();
  if (!archive) throw new Error(`No archive named "${name}"`);
  const manifestText = fs.readFileSync(path.join(REPO, "ARCHIVE-MANIFEST.md"), "utf8");

  const data = await verifyData(archive, { manifestText });
  console.log(`Compared with: ${data.comparedWith}\n`);

  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const checks = [data.checks[0]];
  try {
    checks.push(await checkPages(browser, archive, { frontend, api, outDir }));
    checks.push(await checkBrowserAccess(browser, archive, { frontend, api }));
    checks.push(await checkPublic(archive, api));
    checks.push(await checkDesignDefaults(browser, { frontend, api }));
    checks.push(await checkList(browser, { frontend, api }));
    checks.push(data.checks[1], data.checks[2]);
    checks.push(await checkIsolation(browser, archive, { api, skipBuild: flag("--skip-isolation-build"), workDir: path.join(outDir, "isolation") }));
  } finally {
    await browser.close();
  }

  for (const c of checks) {
    console.log(`${!c.passed ? "FAIL" : c.notSaved.length ? "PART" : "PASS"}  ${c.id}. ${c.name}`);
    for (const s of c.notSaved) console.log(`        ? not saved for this archive: ${s}`);
    for (const f of c.failures) console.log(`        x ${f}`);
    for (const n of c.notes) console.log(`        - ${n}`);
  }
  const passed = checks.every((c) => c.passed);
  const result = {
    at: new Date(), passed, comparedWith: data.comparedWith, frontend, api,
    // clear-current accepts this only if the live data still has this fingerprint.
    fingerprint: await sourceFingerprint(),
    checks: checks.map(({ id, name: n, passed: p, failures, notSaved }) => ({ id, name: n, passed: p, failures, ...(notSaved.length && { notSaved }) }))
  };
  fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify(result, null, 2));
  const partial = checks.filter((c) => c.notSaved.length).map((c) => c.id);
  const except = partial.length ? ` (checks ${partial.join(" and ")} in part: some figures were not saved for this archive)` : "";
  console.log(`\n${passed ? "verify-archive PASSED" : "verify-archive FAILED"}${except}   screenshots and report: ${outDir}`);

  if (flag("--record")) {
    // History is kept; `verification` is the latest run.
    await SemesterArchive.updateOne({ _id: archive._id }, { $set: { verification: result }, $push: { "adminRecord.verificationHistory": { at: result.at, passed, comparedWith: data.comparedWith } } });
    console.log("Result recorded on the archive.");
  }
  await mongoose.disconnect();
  process.exit(passed ? 0 : 1);
})().catch(async (e) => {
  console.error(e);
  await mongoose.disconnect().catch(() => {});
  process.exit(2);
});
