// Admin while a critique is running: who has invested, what they have left, and
// anything that went wrong. Reads GET /api/admin/critique/live every few seconds.
import React, { useState } from "react";
import { TxLink } from "../../components/ChainLink";
import { ago, clock, n } from "./parts";

const LATEST = 12;
const TROUBLE = {
  missing: "never reached the blockchain. The coins are probably still in their wallet. Ask them to check MetaMask's activity before sending again.",
  failed: "was cancelled or failed after it was sent. No CritCoin moved, and the amount is available to them again.",
  refused: "doesn't match the blockchain, so it isn't counted",
  uncounted: "arrived, but isn't counted as an investment"
};
const WAITING = { confirming: "confirming on the blockchain", wallet: "open in MetaMask, not sent yet" };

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

// With nothing running, what to do next is what matters here.
const Ready = ({ go }) => (
  <section className="ready">
    <h2>Before the next critique</h2>
    <div className="row">
      <button type="button" className="btn" onClick={() => go("before", "whitelist")}>Whitelist</button>
      <button type="button" className="btn" onClick={() => go("before", "gas")}>Send gas</button>
      <button type="button" className="btn" onClick={() => go("before", "deploy")}>Deploy CritCoin</button>
    </div>
  </section>
);

export default function During({ dashboard, live, now, go }) {
  const [showAll, setShowAll] = useState(false);
  const waiting = live.sends.filter((s) => WAITING[s.status]);
  return (
    <>
      <Needs dashboard={dashboard} live={live} />
      {!dashboard.critique.open && <Ready go={go} />}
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
    </>
  );
}
