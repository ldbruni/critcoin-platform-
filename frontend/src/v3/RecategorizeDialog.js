// Admin-only corrections to one transaction: recategorize manual adjustment(s) as
// an investment, undo it, change which project an investment is credited to, or
// mark an accidental double send.
// Rendered by the Explorer only when the admin wallet is connected; the backend
// refuses anyone else (requireAdmin in backend/lib/session.js).
//
// Nothing is written until the admin has seen the preview and pressed Confirm.
// Changing any field discards the preview.

import React, { useEffect, useMemo, useState } from "react";
import { authorizedFetch } from "../utils/session";
import Dialog from "./Dialog";

const BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";
const API = {
  admin: `${BASE}/api/admin`,
  explorer: `${BASE}/api/explorer`,
  profiles: `${BASE}/api/profiles`
};

async function adminPost(path, data) {
  const res = await authorizedFetch(`${API.admin}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

const signed = (tx) => (tx.toWallet === "system" ? -tx.amount : tx.amount);
const walletOf = (tx) => (tx.toWallet === "system" ? tx.fromWallet : tx.toWallet);
const noteOf = (tx) => (tx.description || "").replace(/^Manual adjustment:\s*/, "");
const nameOf = (tx) => (tx.toWallet === "system" ? tx.fromName : tx.toName);
const fmtSigned = (n) => `${n > 0 ? "+" : ""}${n.toLocaleString()}`;
const fmtDate = (d) => new Date(d).toLocaleString();
const PAIR_WINDOW_MS = 10 * 60 * 1000;

const Hint = ({ children }) => <p className="small soft">{children}</p>;
const Warnings = ({ list }) => list.map((w) => <p key={w} className="flag">{w}</p>);

// What each student or project has now, and would have after.
function Changes({ what, rows }) {
  return (
    <div className="scroll">
      <table className="count">
        <thead><tr><th scope="col">{what}</th><th scope="col" className="num">Now</th><th scope="col" className="num">Change</th><th scope="col" className="num">After</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.name}</td>
              <td className="num">{r.before.toLocaleString()}</td>
              <td className="num">{r.change ? <strong>{fmtSigned(r.change)}</strong> : "no change"}</td>
              <td className="num">{r.after.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
const balances = (preview) => preview.balanceChanges.map((c) => ({ ...c, key: c.wallet }));
const ProjectTotal = ({ project }) => (project ? (
  <p>
    <strong>Project total</strong> (Project {project.projectNumber} “{project.title}”):{" "}
    {project.before.toLocaleString()} → {project.after.toLocaleString()} CritCoin
  </p>
) : null);

// Preview first; Confirm stays off until there is one.
const Buttons = ({ busy, preview, ready = true, canConfirm = Boolean(preview), confirm, onClose, run, previewPath, commitPath }) => (
  <div className="row dialog-end">
    <button type="button" className="btn" disabled={!ready || busy} onClick={() => run(previewPath)}>{busy && !preview ? "Working…" : "Preview"}</button>
    <button type="button" className="btn" disabled={!canConfirm || busy} onClick={() => run(commitPath)}>{confirm}</button>
    <button type="button" className="btn-plain" onClick={onClose} disabled={busy}>Cancel</button>
  </div>
);

function Preview({ preview, undo }) {
  const inv = preview.investment;
  const rows = preview.removed || preview.restored || [];
  return (
    <div className="preview">
      <div>
        <h3 className="item">{undo ? "This investment will be removed" : "Resulting investment"}</h3>
        <p>
          {inv.fromName} → {inv.toName}: <strong>{inv.amount.toLocaleString()} CritCoin</strong>
          {inv.projectNumber && <>, Project {inv.projectNumber} “{inv.projectTitle}”</>}
        </p>
        <Hint>Dated {fmtDate(inv.timestamp)}, recorded by admin, no transaction hash</Hint>
      </div>
      <div>
        <h3 className="item">{undo ? "Manual adjustments restored" : "Manual adjustments replaced"}</h3>
        {rows.map((r) => <p key={r._id}>{r.name} {fmtSigned(r.amount)} CritCoin, “{r.note}”, {fmtDate(r.timestamp)}</p>)}
      </div>
      <Changes what="Balance" rows={balances(preview)} />
      <ProjectTotal project={preview.project} />
      <Warnings list={preview.warnings} />
    </div>
  );
}

function RecategorizeForm({ tx, onClose, onDone }) {
  const [profiles, setProfiles] = useState([]);
  const [adjustments, setAdjustments] = useState([]);
  const [pairId, setPairId] = useState("");
  const [investor, setInvestor] = useState(tx.toWallet === "system" ? tx.fromWallet : "");
  const [recipient, setRecipient] = useState(tx.toWallet === "system" ? "" : tx.toWallet);
  const [project, setProject] = useState("");
  const [amount, setAmount] = useState(String(tx.amount));
  const [suggested, setSuggested] = useState(false);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isMinus = signed(tx) < 0;

  useEffect(() => {
    (async () => {
      try {
        const [p, a] = await Promise.all([
          fetch(API.profiles).then((r) => r.json()),
          fetch(`${API.explorer}/transactions?type=manualAdjustment&limit=500`).then((r) => r.json())
        ]);
        const list = p.map((x) => ({ wallet: x.wallet.toLowerCase(), name: x.name })).sort((x, y) => x.name.localeCompare(y.name));
        setProfiles(list);
        setAdjustments(a.transactions || []);

        // A single +X note often names the investor ("Manual adjustment: Nijah").
        // Offer that student as a suggestion when exactly one first name matches.
        if (!isMinus) {
          const note = noteOf(tx).trim().toLowerCase();
          const matches = list.filter((x) => x.name.split(/\s+/)[0].toLowerCase() === note);
          if (matches.length === 1 && matches[0].wallet !== tx.toWallet) {
            setInvestor(matches[0].wallet);
            setSuggested(true);
          }
        }
      } catch (err) {
        setError(`Couldn't load students: ${err.message}`);
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Opposite sign, same amount, closest in time first.
  const candidates = useMemo(() => adjustments
    .filter((a) => a._id !== tx._id && signed(a) === -signed(tx))
    .map((a) => ({ ...a, gap: Math.abs(new Date(a.timestamp) - new Date(tx.timestamp)) }))
    .sort((a, b) => a.gap - b.gap), [adjustments, tx]);

  const change = (setter) => (e) => {
    setter(e.target.value);
    setPreview(null);
    setError("");
  };

  const choosePair = (e) => {
    const id = e.target.value;
    setPairId(id);
    setPreview(null);
    setError("");
    const other = candidates.find((c) => c._id === id);
    if (other) {
      const [plus, minus] = isMinus ? [other, tx] : [tx, other];
      setInvestor(walletOf(minus));
      setRecipient(walletOf(plus));
      setSuggested(false);
    }
  };

  const body = () => ({ ids: [tx._id, pairId].filter(Boolean), investor, recipient, project, amount });

  const run = async (path) => {
    setBusy(true);
    setError("");
    try {
      const result = await adminPost(`recategorize/${path}`, body());
      if (path === "commit") onDone();
      else setPreview(result);
    } catch (err) {
      if (err.code !== 4001) setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const ready = investor && recipient && amount && (!isMinus || pairId);

  const students = profiles.map((p) => <option key={p.wallet} value={p.wallet}>{p.name}</option>);
  return (
    <>
      <p>{nameOf(tx)} <strong>{fmtSigned(signed(tx))} CritCoin</strong>, “{noteOf(tx)}”, {fmtDate(tx.timestamp)}</p>
      <label>
        <span>Pair with the matching {isMinus ? "+X" : "−X"} adjustment</span>
        <select className="field" value={pairId} onChange={choosePair}>
          <option value="">{isMinus ? "Choose the +X adjustment" : "None: single +X (the investor's balance goes down)"}</option>
          {candidates.map((c) => (
            <option key={c._id} value={c._id}>
              {c.gap <= PAIR_WINDOW_MS ? "Likely pair: " : ""}{nameOf(c)} {fmtSigned(signed(c))}, “{noteOf(c)}”, {fmtDate(c.timestamp)}
            </option>
          ))}
        </select>
      </label>
      <Hint>
        {isMinus
          ? "A −X adjustment can only be recategorized together with its +X."
          : "A merged pair moves the amount from investor to recipient, so neither balance changes."}
      </Hint>
      <label>
        <span>Investor</span>
        <select className="field" value={investor} onChange={(e) => { setSuggested(false); change(setInvestor)(e); }}>
          <option value="">Choose a student</option>{students}
        </select>
      </label>
      {suggested && <Hint>Suggested from the adjustment's note. Check it before confirming.</Hint>}
      <label>
        <span>Recipient</span>
        <select className="field" value={recipient} onChange={change(setRecipient)}>
          <option value="">Choose a student</option>{students}
        </select>
      </label>
      <label>
        <span>Project</span>
        <select className="field" value={project} onChange={change(setProject)}>
          <option value="">Active critique project</option>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Project {n}</option>)}
        </select>
      </label>
      <Hint>Credited to the recipient's submission for this project.</Hint>
      <label>
        <span>Amount (CritCoin)</span>
        <input className="field" type="number" min="1" step="1" value={amount} onChange={change(setAmount)} />
      </label>
      {preview && <Preview preview={preview} />}
      {error && <p className="flag" role="alert">{error}</p>}
      <Buttons busy={busy} preview={preview} ready={ready} confirm="Confirm: recategorize it" onClose={onClose} run={run} previewPath="preview" commitPath="commit" />
    </>
  );
}

function UndoForm({ tx, onClose, onDone }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (path) => {
    setBusy(true);
    setError("");
    try {
      const result = await adminPost(`recategorize/${path}`, { transactionId: tx._id });
      if (path === "undo/commit") onDone();
      else setPreview(result);
    } catch (err) {
      if (err.code !== 4001) setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p>
        Removes this admin-recorded investment and restores the original manual adjustment(s), with their
        original notes and dates.
      </p>
      {preview && <Preview preview={preview} undo />}
      {error && <p className="flag" role="alert">{error}</p>}
      <Buttons busy={busy} preview={preview} confirm="Confirm undo" onClose={onClose} run={run} previewPath="undo/preview" commitPath="undo/commit" />
    </>
  );
}

// Re-point an investment at the recipient's submission for another project.
// Balances never change; only the two project totals.
function MoveForm({ tx, onClose, onDone }) {
  const [project, setProject] = useState("");
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (path) => {
    setBusy(true);
    setError("");
    try {
      const result = await adminPost(`investments/move/${path}`, { transactionId: tx._id, projectNumber: Number(project) });
      if (path === "commit") onDone();
      else setPreview(result);
    } catch (err) {
      if (err.code !== 4001) setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const move = preview?.moves[0];
  const skip = preview?.skipped[0];

  return (
    <>
      <p>{tx.fromName} → {tx.toName}: <strong>{tx.amount.toLocaleString()} CritCoin</strong>, {fmtDate(tx.timestamp)}</p>
      <Hint>{tx.description}</Hint>
      <label>
        <span>Credit to</span>
        <select className="field" value={project} onChange={(e) => { setProject(e.target.value); setPreview(null); setError(""); }}>
          <option value="">Choose a project</option>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Project {n}</option>)}
        </select>
      </label>
      <Hint>Credited to {tx.toName}'s submission for that project. No balance changes.</Hint>
      {move && (
        <div className="preview">
          <p>Project {move.from.projectNumber} “{move.from.title}” → <strong>Project {move.to.projectNumber} “{move.to.title}”</strong></p>
          <Changes what="Project total" rows={preview.projects.map((p) => ({ ...p, key: p._id, name: `Project ${p.projectNumber} “${p.title}”` }))} />
        </div>
      )}
      {skip && <p className="flag">Can't move: {skip.reason}.</p>}
      {error && <p className="flag" role="alert">{error}</p>}
      <Buttons busy={busy} preview={preview} ready={Boolean(project)} canConfirm={Boolean(move)} confirm="Confirm: change project" onClose={onClose} run={run} previewPath="preview" commitPath="commit" />
    </>
  );
}

// Mark an imported investment as an accidental double send, or undo that.
// The row stays (the transfer happened) but the site ignores it; matching
// correction adjustments are removed in the same step.
function DuplicateForm({ tx, onClose, onDone, undo }) {
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState(null); // adjustment ids; null = suggested
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const base = undo ? "duplicates/undo" : "duplicates";

  const run = async (path, ids = selected) => {
    setBusy(true);
    setError("");
    try {
      const body = { transactionId: tx._id };
      if (!undo && ids) body.adjustmentIds = ids;
      const result = await adminPost(`${base}/${path}`, body);
      if (path === "commit") onDone();
      else {
        setPreview(result);
        if (!undo) setSelected(result.candidates.filter((c) => c.selected).map((c) => c._id));
      }
    } catch (err) {
      if (err.code !== 4001) setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id) => {
    const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    setSelected(next);
    run("preview", next);
  };

  const dup = preview?.duplicate;
  const adjustments = undo ? preview?.restoredAdjustments : preview?.removedAdjustments;

  return (
    <>
      <p>{tx.fromName} → {tx.toName}: <strong>{tx.amount.toLocaleString()} CritCoin</strong>, {fmtDate(tx.timestamp)}</p>
      <p>
        {undo
          ? "Counts this investment again and restores the correction adjustments removed when it was marked."
          : "The record stays (the on-chain transfer happened), but the site ignores it: balances, project total, leaderboard and stats. Matching correction adjustments are removed so balances aren't corrected twice."}
      </p>
      {preview && !undo && (
        <fieldset>
          <legend className="item">Correction adjustments to remove</legend>
          {preview.candidates.length === 0 && <Hint>None found near this send.</Hint>}
          {preview.candidates.map((c) => (
            <label key={c._id} className="check">
              <input type="checkbox" checked={selected.includes(c._id)} onChange={() => toggle(c._id)} disabled={busy} />
              {c.name} {fmtSigned(c.amount)} CritCoin, “{c.note}”, {fmtDate(c.timestamp)}{c.suggested ? ", suggested" : ""}
            </label>
          ))}
        </fieldset>
      )}
      {preview && (
        <div className="preview">
          {undo && adjustments.length > 0 && (
            <div>
              <h3 className="item">Adjustments restored</h3>
              {adjustments.map((a) => <p key={a._id}>{a.name} {fmtSigned(a.amount)} CritCoin, “{a.note}”, {fmtDate(a.timestamp)}</p>)}
            </div>
          )}
          <Changes what="Balance" rows={balances(preview)} />
          <ProjectTotal project={preview.project} />
          {dup && <Hint>Transaction {dup.txHash}</Hint>}
          <Warnings list={preview.warnings} />
        </div>
      )}
      {error && <p className="flag" role="alert">{error}</p>}
      <Buttons busy={busy} preview={preview} confirm={undo ? "Confirm undo" : "Confirm: mark as duplicate"} onClose={onClose} run={run} previewPath="preview" commitPath="commit" />
    </>
  );
}

const MODES = {
  recategorize: ["Recategorize as investment", RecategorizeForm],
  undo: ["Undo recategorization", UndoForm],
  move: ["Change project", MoveForm],
  duplicate: ["Mark as duplicate", DuplicateForm],
  unduplicate: ["Undo duplicate", DuplicateForm]
};

export default function RecategorizeDialog({ mode, tx, onClose, onDone }) {
  const [title, Form] = MODES[mode];
  return <Dialog title={title} onClose={onClose}><Form tx={tx} onClose={onClose} onDone={onDone} undo={mode === "unduplicate"} /></Dialog>;
}
