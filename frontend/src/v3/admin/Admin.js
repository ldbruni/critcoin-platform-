// Admin, arranged by when things are used: before, during and after a critique,
// with the once-a-semester things kept apart. The plate at the top is always there.
// It is one page, so a deploy keeps running while you look at another screen.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { connectAccount, quietFetch, signIn, useSession } from "../../utils/session";
import { ADMIN_WALLET } from "../Shell";
import { BASE } from "../common";
import { act, ago, clock, n, post } from "./parts";
import { useSends } from "./sends";
import { Deploy, Gas, Predictions, SyncChain, Whitelist } from "./Before";
import During from "./During";
import { Bounties, Corrections, Duplicates, FeedPosts, Posts, Profiles, Projects } from "./After";
import { Archive, Clear, Pages } from "./Semester";

const POLL_MS = 10 * 1000;
const MOMENTS = {
  before: ["Before", {
    whitelist: ["Whitelist", Whitelist], gas: ["Gas", Gas], deploy: ["Deploy CritCoin", Deploy],
    predictions: ["Predictions", Predictions], sync: ["Sync from Chain", SyncChain]
  }],
  during: ["During", {}],
  after: ["After", {
    corrections: ["Corrections", Corrections], duplicates: ["Duplicates", Duplicates], bounties: ["Bounties", Bounties],
    profiles: ["Profiles", Profiles], projects: ["Projects", Projects], posts: ["Forum posts", Posts], feed: ["Feed", FeedPosts]
  }],
  semester: ["Semester", { pages: ["Page visibility", Pages], archive: ["Archive", Archive], clear: ["Clear the site", Clear] }]
};
const pathOf = (moment, screen) => `/admin/${moment}${screen ? `/${screen}` : ""}`;
// /admin/before/deploy. Anything unknown opens what's happening now.
function placeOf(pathname) {
  const [, , moment, screen] = pathname.split("/");
  if (!Object.hasOwn(MOMENTS, moment || "")) return { moment: "during" };
  const screens = MOMENTS[moment][1];
  return { moment, screen: Object.hasOwn(screens, screen || "") ? screen : Object.keys(screens)[0] };
}

// A link to another Admin screen, without loading the page again.
const To = ({ go, moment, screen, children, ...rest }) => (
  <a href={pathOf(moment, screen)} {...rest} onClick={(e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return; // a new tab
    e.preventDefault();
    go(moment, screen);
  }}>{children}</a>
);

function Rules({ dashboard: { critique, activeCritique, critiqueLimit }, now }) {
  return (
    <>
      {critique.open
        ? `Opened ${ago(critique.openedAt, now)}. Each student can invest up to ${n(critiqueLimit)} until you end it.`
        : "Students can send without a limit."}{" "}
      Investments are credited to {activeCritique.project ? `Project ${activeCritique.project}` : "no project yet"}.
    </>
  );
}

// Always visible: is a critique open, for which project, when did the chain last sync.
function Plate({ dashboard, live, now, onEnd, ending, endLabel, go, onSync, syncing, syncNote, stale }) {
  const { critique, activeCritique, chainSyncOn } = dashboard;
  const last = live?.sync?.last;
  return (
    <div className="plate">
      <div className="wrap">
        <div>
          <h1>{critique.open ? <>Critique open: <span className="nowrap">Project {critique.project}</span></> : "No critique open"}</h1>
          <p className="plate-detail"><Rules dashboard={dashboard} now={now} /></p>
        </div>
        <div className="plate-sync">
          <p aria-live="polite">
            <strong>{!chainSyncOn ? "Automatic sync is off" : last?.error ? "Last sync failed" : last ? `Synced ${ago(last.at, now)}` : "Not synced yet"}</strong>
            {syncNote || (last?.error ? last.error : chainSyncOn ? "Runs every 5 minutes" : "Nothing sent outside the site is counted")}
          </p>
          <button type="button" className="btn" onClick={onSync} disabled={syncing || !chainSyncOn}>{syncing ? "Syncing…" : "Sync now"}</button>
        </div>
        {critique.open
          ? <button type="button" className="btn end" onClick={onEnd} disabled={ending}>{endLabel}</button>
          : <button type="button" className="btn end" onClick={() => go("before", "deploy")}>Open a critique</button>}
        {critique.open && critique.project !== activeCritique.project && (
          <p className="flag">The open critique and the project being credited don't match. <To go={go} moment="before" screen="sync">Fix it in Sync from Chain</To>.</p>
        )}
        {critique.open && !chainSyncOn && (
          <p className="flag">Automatic sync is off, so homepage investments aren't being credited. <To go={go} moment="before" screen="sync">Confirm a sync once in Sync from Chain</To>.</p>
        )}
        {stale && <p className="flag" role="alert">Can't reach the server. What's below is from {clock(stale)}.</p>}
      </div>
    </div>
  );
}

export default function Admin() {
  const { wallet, session } = useSession();
  const [checked, setChecked] = useState(false); // MetaMask has said who is connected
  const [unlocked, setUnlocked] = useState(false); // stays up if the sign-in expires
  const [data, setData] = useState(null); // { dashboard, live, at }
  const [stale, setStale] = useState(null);
  const [error, setError] = useState(null);
  const [ending, setEnding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState(null);
  const [now, setNow] = useState(Date.now());
  const isAdmin = wallet === ADMIN_WALLET;

  const connect = () => connectAccount().catch((err) => console.error("Wallet connect error:", err)).finally(() => setChecked(true));
  useEffect(() => { if (window.ethereum) connect(); else setChecked(true); }, []);
  useEffect(() => {
    if (!isAdmin || unlocked) return;
    if (session) setUnlocked(true);
    else signIn().catch(() => {}); // the sign-in bar shows what happens
  }, [isAdmin, session, unlocked]);

  // A change made here is newer than any answer already on its way.
  const changes = useRef(0);
  const setDashboard = useCallback((change) => {
    changes.current += 1;
    setData((d) => d && { ...d, dashboard: change(d.dashboard) });
  }, []);
  const load = useCallback(async () => {
    setNow(Date.now());
    const before = changes.current;
    try {
      const answers = await Promise.all([`/admin/dashboard/${ADMIN_WALLET}`, "/admin/critique/live"].map((path) => quietFetch(BASE + path)));
      if (answers.some((res) => !res)) return; // signed out: the bar at the top says so
      if (answers.some((res) => !res.ok)) throw new Error(`HTTP ${answers.map((res) => res.status).join(", ")}`);
      const [dashboard, live] = await Promise.all(answers.map((res) => res.json()));
      if (changes.current === before) setData({ dashboard, live, at: Date.now() });
      setStale(null); setError(null);
    } catch (err) {
      console.error("Admin load error:", err);
      setError(err);
      setData((d) => { if (d) setStale(d.at); return d; });
    }
  }, []);
  useEffect(() => {
    if (!isAdmin || !unlocked) return undefined;
    load();
    const whenSeen = () => { if (!document.hidden) load(); };
    const timer = setInterval(whenSeen, POLL_MS);
    document.addEventListener("visibilitychange", whenSeen);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", whenSeen); };
  }, [isAdmin, unlocked, session, load]);

  const [place, setPlace] = useState(() => placeOf(window.location.pathname));
  const top = useRef(null);
  const go = (moment, screen) => {
    const next = placeOf(pathOf(moment, screen));
    window.history.pushState(null, "", pathOf(next.moment, next.screen));
    setPlace(next);
    top.current?.scrollIntoView({ block: "start" });
  };
  useEffect(() => {
    const back = () => setPlace(placeOf(window.location.pathname));
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const sends = useSends(data?.dashboard || {}, setDashboard);

  const endCritique = async () => {
    const { critique, critiqueLimit } = data.dashboard;
    if (!window.confirm(`End the Project ${critique.project} critique?\n\nStudents can then send without a limit. Opening it again later starts a new critique, with a fresh ${n(critiqueLimit)} for everyone.`)) return;
    setEnding(true);
    const answer = await act("end the critique", "/admin/critique/end");
    if (answer) { setDashboard((d) => ({ ...d, critique: answer.critique, overLimit: answer.overLimit })); load(); }
    setEnding(false);
  };
  // The same import the server runs every 5 minutes, now.
  const syncNow = async () => {
    setSyncing(true);
    try {
      const res = await post("/admin/chain-sync/run");
      const answer = await res.json().catch(() => ({}));
      setSyncNote(res.ok ? `You synced at ${clock(Date.now())}: ${answer.imported} new` : answer.error || `Sync failed (${res.status})`);
      await load();
    } catch (err) {
      console.error("Sync error:", err);
      setSyncNote("The sync couldn't be started. Try again.");
    } finally {
      setSyncing(false);
    }
  };

  if (!isAdmin || !unlocked) {
    return (
      <main className="wrap page">
        <h1 className="title">Admin</h1>
        <div className="blank">
          {!checked ? <p role="status" className="soft">Checking your wallet…</p> : !wallet ? (
            <div><button type="button" className="btn" onClick={connect}>Connect Wallet</button></div>
          ) : !isAdmin ? (
            <>
              <p><strong>Access Denied</strong></p>
              <p>This page is only for the instructor. You're connected as {wallet}, and the instructor's wallet is {ADMIN_WALLET}.</p>
              <p><a href="/">Go to Home</a></p>
            </>
          ) : (
            <>
              <p>Sign in with your wallet to open this page.</p>
              <div><button type="button" className="btn" onClick={() => signIn().catch(() => {})}>Sign in</button></div>
            </>
          )}
        </div>
      </main>
    );
  }
  if (!data) {
    return (
      <main className="wrap page">
        <h1 className="title">Admin</h1>
        {error
          ? <div className="blank"><div className="flag" role="alert"><p>Couldn't load Admin. Check your connection.</p><button type="button" className="btn" onClick={load}>Retry</button></div></div>
          : <p className="blank soft" role="status">Loading Admin…</p>}
      </main>
    );
  }

  const { dashboard, live } = data;
  const [, screens] = MOMENTS[place.moment];
  const Screen = place.screen && screens[place.screen][1];
  return (
    <main>
      <Plate {...{ dashboard, live, now, go, syncing, syncNote, stale }} ending={ending || sends.deploy.running} endLabel={ending ? "Ending…" : "End critique"} onEnd={endCritique} onSync={syncNow} />
      <div className="wrap admin" ref={top}>
        <nav className="moments" aria-label="Admin">
          {Object.entries(MOMENTS).map(([id, [label]]) => (
            <To key={id} go={go} moment={id} className={id === "semester" ? "apart" : undefined} aria-current={place.moment === id ? "true" : undefined}>{label}</To>
          ))}
        </nav>
        {place.screen && (
          <nav className="screens" aria-label={MOMENTS[place.moment][0]}>
            {Object.entries(screens).map(([id, [label]]) => (
              <To key={id} go={go} moment={place.moment} screen={id} aria-current={place.screen === id ? "page" : undefined}>{label}</To>
            ))}
          </nav>
        )}
        {!Screen && <p className="plate-more small soft"><Rules dashboard={dashboard} now={now} /></p>}
        {sends.busy && place.screen !== "deploy" && place.screen !== "gas" && (
          <p className="flag running" role="status">{sends.deploy.running ? sends.deploy.message?.text : sends.gas.message?.text}</p>
        )}
        {Screen
          ? <div className="screen" key={place.screen}><Screen sends={sends} setDashboard={setDashboard} /></div>
          : <During dashboard={dashboard} live={live} now={now} go={go} />}
      </div>
    </main>
  );
}
