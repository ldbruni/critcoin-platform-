// Admin while a critique is running: who has invested, what they have left, and
// anything that went wrong. Reads GET /api/admin/critique/live every few seconds.
import React, { useCallback, useEffect, useState } from "react";
import { TxLink } from "../../components/ChainLink";
import { authorizedFetch, connectAccount, quietFetch, signIn, useSession } from "../../utils/session";
import { ADMIN_WALLET } from "../Shell";

const API = `${process.env.REACT_APP_API_URL || "http://localhost:3001"}/api/admin`;
const POLL_MS = 10 * 1000;
const LATEST = 12;
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const n = (value) => value.toLocaleString();
function ago(t, now) {
  const minutes = Math.floor((now - new Date(t)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return new Date(t).toDateString() === new Date(now).toDateString() ? `at ${clock(t)}` : new Date(t).toLocaleString();
}

const TROUBLE = {
  missing: "never reached the blockchain. The coins are probably still in their wallet. Ask them to check MetaMask's activity before sending again.",
  failed: "was cancelled or failed after it was sent. No CritCoin moved, and the amount is available to them again.",
  refused: "doesn't match the blockchain, so it isn't counted",
  uncounted: "arrived, but isn't counted as an investment"
};
const WAITING = { confirming: "confirming on the blockchain", wallet: "open in MetaMask, not sent yet" };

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
function Plate({ dashboard, live, now, onEnd, ending, onSync, syncing, syncNote, stale }) {
  const { critique, activeCritique, chainSyncOn } = dashboard;
  const last = live?.sync?.last;
  return (
    <div className="plate">
      <div className="wrap">
        <div>
          <h1>{critique.open ? `Critique open: Project\u00a0${critique.project}` : "No critique open"}</h1>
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
          ? <button type="button" className="btn end" onClick={onEnd} disabled={ending}>{ending ? "Ending…" : "End critique"}</button>
          : <a className="btn end" href="/admin">Open a critique</a>}
        {critique.open && critique.project !== activeCritique.project && (
          <p className="flag">The open critique and the project being credited don't match. <a href="/admin">Fix it in Sync from Chain</a>.</p>
        )}
        {critique.open && !chainSyncOn && (
          <p className="flag">Automatic sync is off, so homepage investments aren't being credited. <a href="/admin">Confirm a sync once in Sync from Chain</a>.</p>
        )}
        {stale && <p className="flag" role="alert">Can't reach the server. What's below is from {clock(stale)}.</p>}
      </div>
    </div>
  );
}

function Needs({ dashboard, live }) {
  const trouble = live.sends.filter((s) => TROUBLE[s.status]);
  if (!dashboard.overLimit.length && !trouble.length) return null;
  return (
    <section className="needs">
      {dashboard.overLimit.length > 0 && (
        <div>
          <h2>Over the limit</h2>
          <p className="small soft">Each student can invest {n(dashboard.critiqueLimit)}. These were sent straight from MetaMask. Recorded as normal; nothing was changed.</p>
          <ul>
            {dashboard.overLimit.map((f) => (
              <li key={`${f.critiqueId}:${f.wallet}`}>
                <strong>{f.name}</strong> is <strong>{n(f.over)} over</strong> in the Project {f.project} critique
                of {new Date(f.openedAt).toLocaleDateString()} ({n(f.total)} invested)
                {f.transactions.map((t) => (
                  <p key={t._id} className="small">
                    {n(t.amount)} to {t.toName}, {new Date(t.timestamp).toLocaleString()} · {t.txHash ? <TxLink hash={t.txHash} /> : "recorded by admin"}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </div>
      )}
      {trouble.length > 0 && (
        <div>
          <h2>Failed sends</h2>
          <ul>
            {trouble.map((s) => (
              <li key={s.key}>
                <strong>{s.fromName}</strong>: {n(s.amount)} to {s.toName} {TROUBLE[s.status]}{s.reason ? ` (${s.reason}).` : ""}
                <p className="small">{clock(s.at)} · <TxLink hash={s.txHash} /></p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Students({ live }) {
  // Whoever hasn't invested comes first: they are who to call on.
  const students = [...live.students].sort((a, b) => a.invested - b.invested || a.name.localeCompare(b.name));
  const done = students.filter((s) => s.invested > 0);
  const total = students.reduce((sum, s) => sum + s.invested, 0);
  if (!students.length) return <p>No students have a profile yet. They'll be listed here once they do.</p>;
  return (
    <>
      <p className="lead">{done.length} of {students.length}</p>
      <p>students have invested, {n(total)} CritCoin in all.</p>
      <table className="count">
        <thead><tr><th scope="col">Student</th><th scope="col" className="num">Invested</th><th scope="col" className="num">Left</th></tr></thead>
        <tbody>
          {students.map((s) => (
            <tr key={s.wallet} className={s.invested ? "" : "none"}>
              <td>
                {s.name}
                <span className="gauge" aria-hidden="true"><i style={{ width: `${Math.min(100, (s.invested / live.limit) * 100)}%` }} /></span>
              </td>
              <td className="num">{n(s.invested)}</td>
              <td className="num">{s.invested > live.limit ? `${n(s.invested - live.limit)} over` : n(s.remaining)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function During() {
  const { wallet, session } = useSession();
  const [checked, setChecked] = useState(false); // MetaMask has said who is connected
  const [unlocked, setUnlocked] = useState(false); // stays up if the sign-in expires
  const [data, setData] = useState(null); // { dashboard, live, at }
  const [stale, setStale] = useState(null);
  const [error, setError] = useState(null);
  const [ending, setEnding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [now, setNow] = useState(Date.now());
  const isAdmin = wallet === ADMIN_WALLET;

  const connect = () => connectAccount().catch((err) => console.error("Wallet connect error:", err)).finally(() => setChecked(true));
  useEffect(() => { if (window.ethereum) connect(); else setChecked(true); }, []);
  useEffect(() => {
    if (!isAdmin || unlocked) return;
    if (session) setUnlocked(true);
    else signIn().catch(() => {}); // the sign-in bar shows what happens
  }, [isAdmin, session, unlocked]);

  const load = useCallback(async () => {
    setNow(Date.now());
    try {
      const answers = await Promise.all([`/dashboard/${ADMIN_WALLET}`, "/critique/live"].map((path) => quietFetch(API + path)));
      if (answers.some((res) => !res)) return; // signed out: the bar at the top says so
      if (answers.some((res) => !res.ok)) throw new Error(`HTTP ${answers.map((res) => res.status).join(", ")}`);
      const [dashboard, live] = await Promise.all(answers.map((res) => res.json()));
      setData({ dashboard, live, at: Date.now() });
      setStale(null); setError(null);
    } catch (err) {
      console.error("Live critique error:", err);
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

  const post = (path) => authorizedFetch(API + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  const endCritique = async () => {
    const { critique, critiqueLimit } = data.dashboard;
    if (!window.confirm(`End the Project ${critique.project} critique?\n\nStudents can then send without a limit. Opening it again later starts a new critique, with a fresh ${n(critiqueLimit)} for everyone.`)) return;
    setEnding(true);
    try {
      const res = await post("/critique/end");
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) return alert(`Couldn't end the critique: ${answer.error || res.status}`);
      await load();
    } catch (err) {
      console.error("End critique error:", err);
      alert("Couldn't end the critique. Please check your wallet connection.");
    } finally {
      setEnding(false);
    }
  };
  // The same import the server runs every 5 minutes, now.
  const syncNow = async () => {
    setSyncing(true);
    try {
      const res = await post("/chain-sync/run");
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
          ? <div className="blank"><div className="flag" role="alert"><p>Couldn't load the critique. Check your connection.</p><button type="button" className="btn" onClick={load}>Retry</button></div></div>
          : <p className="blank soft" role="status">Loading the critique…</p>}
      </main>
    );
  }

  const { dashboard, live } = data;
  const waiting = live.sends.filter((s) => WAITING[s.status]);
  return (
    <main>
      <Plate {...{ dashboard, live, now, ending, syncing, syncNote, stale }} onEnd={endCritique} onSync={syncNow} />
      <div className="wrap">
        <nav className="moments" aria-label="Admin">
          <a href="/admin">Before</a>
          <a href="/admin/during" aria-current="page">During</a>
          <a href="/admin">After</a>
          <a href="/admin" className="apart">Semester</a>
        </nav>
        <p className="plate-more small soft"><Rules dashboard={dashboard} now={now} /></p>
        <Needs dashboard={dashboard} live={live} />
        {!live.critique ? (
          <div className="blank">
            <p>No critique has been opened this semester. Once one is, this page shows who has invested, what each student has left, and any send that fails.</p>
          </div>
        ) : (
          <div className="floor">
            <section>
              {!live.critique.open && <h2>Project {live.critique.project} critique, ended {ago(live.critique.closedAt, now)}</h2>}
              <Students live={live} />
            </section>
            <div className="floor-side">
              {waiting.length > 0 && (
                <section>
                  <h2>In progress</h2>
                  <ul className="log">
                    {waiting.map((s) => (
                      <li key={s.key}>
                        <span>{s.fromName} to {s.toName}</span><b>{n(s.amount)}</b>
                        <span className="small soft">{clock(s.at)}, {WAITING[s.status]}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <section>
                <h2>Investments</h2>
                {live.investments.length === 0 ? <p className="soft">None recorded yet.</p> : (
                  <ul className="log">
                    {(showAll ? live.investments : live.investments.slice(0, LATEST)).map((t) => (
                      <li key={t._id}>
                        <span>{t.fromName} to {t.toName}</span><b>{n(t.amount)}</b>
                        <span className="small soft">{clock(t.timestamp)} · {t.txHash ? <TxLink hash={t.txHash} /> : "recorded by admin"}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {live.investments.length > LATEST && (
                  <button type="button" className="btn-plain" onClick={() => setShowAll(!showAll)}>
                    {showAll ? `Show the latest ${LATEST}` : `Show all ${live.investments.length}`}
                  </button>
                )}
                {live.cancelled > 0 && (
                  <p className="small soft">{live.cancelled} {live.cancelled === 1 ? "send was" : "sends were"} cancelled before leaving MetaMask. No CritCoin moved.</p>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
