// Admin-only: recategorize manual adjustment(s) as an investment, undo it, or
// change which project an investment is credited to.
// Rendered by the Explorer only when the admin wallet is connected; the backend
// refuses anyone else (ADMIN_WALLET signed-message check).
//
// Nothing is written until the admin has seen the preview and pressed Confirm.
// Changing any field discards the preview.

import React, { useEffect, useMemo, useState } from "react";
import { ethers } from "ethers";

const BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";
const API = {
  admin: `${BASE}/api/admin`,
  explorer: `${BASE}/api/explorer`,
  profiles: `${BASE}/api/profiles`
};

// One signature covers preview + confirm: the admin check accepts a signed
// message for 5 minutes, so reuse it for 4.
let cachedAuth = null;
async function adminAuth(wallet) {
  if (cachedAuth && cachedAuth.wallet === wallet && Date.now() - cachedAuth.at < 4 * 60 * 1000) {
    return cachedAuth;
  }
  const signer = new ethers.providers.Web3Provider(window.ethereum).getSigner();
  const at = Date.now();
  const message = JSON.stringify({ timestamp: at, action: "admin_post_/recategorize", wallet });
  cachedAuth = { wallet, at, message, signature: await signer.signMessage(message) };
  return cachedAuth;
}

async function adminPost(path, wallet, data) {
  const { message, signature } = await adminAuth(wallet);
  const res = await fetch(`${API.admin}/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...data, adminWallet: wallet, message, signature })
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

const s = {
  overlay: { position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.5)", display: "flex", justifyContent: "center", alignItems: "center", zIndex: 1100 },
  panel: { backgroundColor: "var(--surface-card)", padding: "1.5rem 2rem", borderRadius: "8px", maxWidth: "680px", width: "92%", maxHeight: "85vh", overflow: "auto" },
  label: { display: "block", fontWeight: "bold", marginTop: "0.9rem", marginBottom: "0.25rem" },
  input: { width: "100%", padding: "0.45rem", background: "var(--panel-2)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: "2px" },
  hint: { fontSize: "0.8rem", color: "var(--text-muted)", marginTop: "0.2rem" },
  table: { borderCollapse: "collapse", width: "100%", fontSize: "0.85rem", marginTop: "0.4rem" },
  cell: { padding: "0.3rem 0.5rem", borderBottom: "1px solid var(--surface-card-border)", textAlign: "left" },
  box: { marginTop: "1rem", padding: "0.75rem 1rem", background: "var(--surface-muted)", border: "1px solid var(--surface-card-border)", borderRadius: "6px" },
  error: { marginTop: "1rem", color: "var(--status-negative)" },
  warn: { marginTop: "0.5rem", color: "var(--status-warning)" },
  buttons: { display: "flex", gap: "0.5rem", marginTop: "1.25rem", justifyContent: "flex-end" },
  button: (bg, enabled = true) => ({ padding: "0.5rem 1rem", backgroundColor: enabled ? bg : "var(--text-muted)", color: "white", border: "none", borderRadius: "4px", cursor: enabled ? "pointer" : "not-allowed" })
};

function Preview({ preview, verb }) {
  const inv = preview.investment;
  const rows = preview.removed || preview.restored || [];
  return (
    <div style={s.box}>
      <strong>{verb === "undo" ? "This investment will be removed:" : "Resulting investment:"}</strong>
      <div style={{ marginTop: "0.3rem" }}>
        {inv.fromName} → {inv.toName}: <strong>{inv.amount.toLocaleString()} CC</strong>
        {inv.projectNumber && <> · Project {inv.projectNumber} “{inv.projectTitle}”</>}
        <div style={s.hint}>Dated {fmtDate(inv.timestamp)} · recorded by admin, no transaction hash</div>
      </div>

      <div style={{ marginTop: "0.75rem" }}>
        <strong>{verb === "undo" ? "Manual adjustments restored:" : "Manual adjustments replaced:"}</strong>
        {rows.map((r) => (
          <div key={r._id} style={{ fontSize: "0.85rem" }}>
            {r.name} {fmtSigned(r.amount)} CC · “{r.note}” · {fmtDate(r.timestamp)}
          </div>
        ))}
      </div>

      <div style={{ marginTop: "0.75rem" }}>
        <strong>Balance changes</strong>
        <table style={s.table}>
          <thead>
            <tr><th style={s.cell}>Student</th><th style={s.cell}>Now</th><th style={s.cell}>Change</th><th style={s.cell}>After</th></tr>
          </thead>
          <tbody>
            {preview.balanceChanges.map((c) => (
              <tr key={c.wallet}>
                <td style={s.cell}>{c.name}</td>
                <td style={s.cell}>{c.before.toLocaleString()}</td>
                <td style={{ ...s.cell, fontWeight: c.change ? "bold" : "normal", color: c.change < 0 ? "var(--status-negative)" : c.change > 0 ? "var(--status-positive)" : "inherit" }}>
                  {c.change ? fmtSigned(c.change) : "no change"}
                </td>
                <td style={s.cell}>{c.after.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {preview.project && (
        <div style={{ marginTop: "0.75rem", fontSize: "0.9rem" }}>
          <strong>Project total</strong> (Project {preview.project.projectNumber} “{preview.project.title}”):{" "}
          {preview.project.before.toLocaleString()} → {preview.project.after.toLocaleString()} CC
        </div>
      )}

      {preview.warnings.map((w) => <div key={w} style={s.warn}>⚠ {w}</div>)}
    </div>
  );
}

function RecategorizeForm({ tx, adminWallet, onClose, onDone }) {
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
      const result = await adminPost(`recategorize/${path}`, adminWallet, body());
      if (path === "commit") onDone();
      else setPreview(result);
    } catch (err) {
      if (err.code !== 4001) setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const ready = investor && recipient && amount && (!isMinus || pairId);

  return (
    <>
      <h3 style={{ marginTop: 0 }}>Recategorize as investment</h3>
      <div style={{ fontSize: "0.9rem" }}>
        {nameOf(tx)} <strong>{fmtSigned(signed(tx))} CC</strong> · “{noteOf(tx)}” · {fmtDate(tx.timestamp)}
      </div>

      <label style={s.label}>Pair with the matching {isMinus ? "+X" : "−X"} adjustment</label>
      <select style={s.input} value={pairId} onChange={choosePair}>
        <option value="">{isMinus ? "— choose the +X adjustment —" : "None: single +X (the investor's balance goes down)"}</option>
        {candidates.map((c) => (
          <option key={c._id} value={c._id}>
            {c.gap <= PAIR_WINDOW_MS ? "★ likely pair · " : ""}{nameOf(c)} {fmtSigned(signed(c))} · “{noteOf(c)}” · {fmtDate(c.timestamp)}
          </option>
        ))}
      </select>
      <div style={s.hint}>
        {isMinus
          ? "A −X adjustment can only be recategorized together with its +X."
          : "A merged pair moves the amount from investor to recipient, so neither balance changes."}
      </div>

      <label style={s.label}>Investor</label>
      <select style={s.input} value={investor} onChange={(e) => { setSuggested(false); change(setInvestor)(e); }}>
        <option value="">— choose —</option>
        {profiles.map((p) => <option key={p.wallet} value={p.wallet}>{p.name}</option>)}
      </select>
      {suggested && <div style={s.hint}>Suggested from the adjustment's note. Check it before confirming.</div>}

      <label style={s.label}>Recipient</label>
      <select style={s.input} value={recipient} onChange={change(setRecipient)}>
        <option value="">— choose —</option>
        {profiles.map((p) => <option key={p.wallet} value={p.wallet}>{p.name}</option>)}
      </select>

      <label style={s.label}>Project</label>
      <select style={s.input} value={project} onChange={change(setProject)}>
        <option value="">Active critique project</option>
        {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Project {n}</option>)}
      </select>
      <div style={s.hint}>Credited to the recipient's submission for this project.</div>

      <label style={s.label}>Amount (CC)</label>
      <input style={s.input} type="number" min="1" step="1" value={amount} onChange={change(setAmount)} />

      {preview && <Preview preview={preview} />}
      {error && <div style={s.error}>{error}</div>}

      <div style={s.buttons}>
        <button style={s.button("var(--text-muted)")} onClick={onClose} disabled={busy}>Cancel</button>
        <button style={s.button("var(--primary-blue)", ready && !busy)} disabled={!ready || busy} onClick={() => run("preview")}>
          {busy && !preview ? "Working…" : "Preview"}
        </button>
        <button style={s.button("var(--status-positive)", Boolean(preview) && !busy)} disabled={!preview || busy} onClick={() => run("commit")}>
          Confirm
        </button>
      </div>
    </>
  );
}

function UndoForm({ tx, adminWallet, onClose, onDone }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (path) => {
    setBusy(true);
    setError("");
    try {
      const result = await adminPost(`recategorize/${path}`, adminWallet, { transactionId: tx._id });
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
      <h3 style={{ marginTop: 0 }}>Undo recategorization</h3>
      <p style={{ fontSize: "0.9rem" }}>
        Removes this admin-recorded investment and restores the original manual adjustment(s), with their
        original notes and dates.
      </p>
      {preview && <Preview preview={preview} verb="undo" />}
      {error && <div style={s.error}>{error}</div>}
      <div style={s.buttons}>
        <button style={s.button("var(--text-muted)")} onClick={onClose} disabled={busy}>Cancel</button>
        <button style={s.button("var(--primary-blue)", !busy)} disabled={busy} onClick={() => run("undo/preview")}>
          {busy && !preview ? "Working…" : "Preview"}
        </button>
        <button style={s.button("var(--status-negative)", Boolean(preview) && !busy)} disabled={!preview || busy} onClick={() => run("undo/commit")}>
          Confirm undo
        </button>
      </div>
    </>
  );
}

// Re-point an investment at the recipient's submission for another project.
// Balances never change; only the two project totals.
function MoveForm({ tx, adminWallet, onClose, onDone }) {
  const [project, setProject] = useState("");
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (path) => {
    setBusy(true);
    setError("");
    try {
      const result = await adminPost(`investments/move/${path}`, adminWallet, { transactionId: tx._id, projectNumber: Number(project) });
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
      <h3 style={{ marginTop: 0 }}>Change project</h3>
      <div style={{ fontSize: "0.9rem" }}>
        {tx.fromName} → {tx.toName}: <strong>{tx.amount.toLocaleString()} CC</strong> · {fmtDate(tx.timestamp)}
        <div style={s.hint}>{tx.description}</div>
      </div>

      <label style={s.label}>Credit to</label>
      <select style={s.input} value={project} onChange={(e) => { setProject(e.target.value); setPreview(null); setError(""); }}>
        <option value="">— choose a project —</option>
        {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Project {n}</option>)}
      </select>
      <div style={s.hint}>Credited to {tx.toName}'s submission for that project. No balance changes.</div>

      {move && (
        <div style={s.box}>
          <div>
            Project {move.from.projectNumber} “{move.from.title}” → <strong>Project {move.to.projectNumber} “{move.to.title}”</strong>
          </div>
          <table style={s.table}>
            <thead>
              <tr><th style={s.cell}>Project total</th><th style={s.cell}>Now</th><th style={s.cell}>Change</th><th style={s.cell}>After</th></tr>
            </thead>
            <tbody>
              {preview.projects.map((p) => (
                <tr key={p._id}>
                  <td style={s.cell}>Project {p.projectNumber} “{p.title}”</td>
                  <td style={s.cell}>{p.before.toLocaleString()}</td>
                  <td style={{ ...s.cell, fontWeight: "bold", color: p.change < 0 ? "var(--status-negative)" : "var(--status-positive)" }}>{fmtSigned(p.change)}</td>
                  <td style={s.cell}>{p.after.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={s.hint}>Balances: no change.</div>
        </div>
      )}
      {skip && <div style={s.warn}>⚠ Can't move: {skip.reason}.</div>}
      {error && <div style={s.error}>{error}</div>}

      <div style={s.buttons}>
        <button style={s.button("var(--text-muted)")} onClick={onClose} disabled={busy}>Cancel</button>
        <button style={s.button("var(--primary-blue)", Boolean(project) && !busy)} disabled={!project || busy} onClick={() => run("preview")}>
          {busy && !preview ? "Working…" : "Preview"}
        </button>
        <button style={s.button("var(--status-positive)", Boolean(move) && !busy)} disabled={!move || busy} onClick={() => run("commit")}>
          Confirm
        </button>
      </div>
    </>
  );
}

// Mark an imported investment as an accidental double send, or undo that.
// The row stays (the transfer happened) but the site ignores it; matching
// correction adjustments are removed in the same step.
function DuplicateForm({ tx, adminWallet, onClose, onDone, undo }) {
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
      const result = await adminPost(`${base}/${path}`, adminWallet, body);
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
      <h3 style={{ marginTop: 0 }}>{undo ? "Undo duplicate" : "Mark as duplicate"}</h3>
      <div style={{ fontSize: "0.9rem" }}>
        {tx.fromName} → {tx.toName}: <strong>{tx.amount.toLocaleString()} CC</strong> · {fmtDate(tx.timestamp)}
        <div style={s.hint}>
          {undo
            ? "Counts this investment again and restores the correction adjustments removed when it was marked."
            : "The record stays (the on-chain transfer happened), but the site ignores it: balances, project total, leaderboard and stats. Matching correction adjustments are removed so balances aren't corrected twice."}
        </div>
      </div>

      {preview && !undo && (
        <div style={{ marginTop: "0.75rem" }}>
          <strong>Correction adjustments to remove</strong>
          {preview.candidates.length === 0 && <div style={s.hint}>None found near this send.</div>}
          {preview.candidates.map((c) => (
            <label key={c._id} style={{ display: "block", fontSize: "0.85rem", marginTop: "0.25rem" }}>
              <input type="checkbox" checked={selected.includes(c._id)} onChange={() => toggle(c._id)} disabled={busy} />{" "}
              {c.name} {fmtSigned(c.amount)} CC · “{c.note}” · {fmtDate(c.timestamp)}{c.suggested ? " · suggested" : ""}
            </label>
          ))}
        </div>
      )}

      {preview && (
        <div style={s.box}>
          {undo && adjustments.length > 0 && (
            <div style={{ marginBottom: "0.75rem" }}>
              <strong>Adjustments restored:</strong>
              {adjustments.map((a) => (
                <div key={a._id} style={{ fontSize: "0.85rem" }}>{a.name} {fmtSigned(a.amount)} CC · “{a.note}” · {fmtDate(a.timestamp)}</div>
              ))}
            </div>
          )}
          <strong>Balance changes</strong>
          <table style={s.table}>
            <thead>
              <tr><th style={s.cell}>Student</th><th style={s.cell}>Now</th><th style={s.cell}>Change</th><th style={s.cell}>After</th></tr>
            </thead>
            <tbody>
              {preview.balanceChanges.map((c) => (
                <tr key={c.wallet}>
                  <td style={s.cell}>{c.name}</td>
                  <td style={s.cell}>{c.before.toLocaleString()}</td>
                  <td style={{ ...s.cell, fontWeight: c.change ? "bold" : "normal", color: c.change < 0 ? "var(--status-negative)" : c.change > 0 ? "var(--status-positive)" : "inherit" }}>
                    {c.change ? fmtSigned(c.change) : "no change"}
                  </td>
                  <td style={s.cell}>{c.after.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {preview.project && (
            <div style={{ marginTop: "0.75rem", fontSize: "0.9rem" }}>
              <strong>Project total</strong> (Project {preview.project.projectNumber} “{preview.project.title}”):{" "}
              {preview.project.before.toLocaleString()} → {preview.project.after.toLocaleString()} CC
            </div>
          )}
          {dup && <div style={s.hint}>Transaction {dup.txHash}</div>}
          {preview.warnings.map((w) => <div key={w} style={s.warn}>⚠ {w}</div>)}
        </div>
      )}
      {error && <div style={s.error}>{error}</div>}

      <div style={s.buttons}>
        <button style={s.button("var(--text-muted)")} onClick={onClose} disabled={busy}>Cancel</button>
        <button style={s.button("var(--primary-blue)", !busy)} disabled={busy} onClick={() => run("preview")}>
          {busy && !preview ? "Working…" : "Preview"}
        </button>
        <button style={s.button(undo ? "var(--status-positive)" : "var(--status-negative)", Boolean(preview) && !busy)} disabled={!preview || busy} onClick={() => run("commit")}>
          {undo ? "Confirm undo" : "Confirm"}
        </button>
      </div>
    </>
  );
}

export default function RecategorizeDialog({ mode, tx, adminWallet, onClose, onDone }) {
  if (mode === "duplicate" || mode === "unduplicate") {
    return (
      <div style={s.overlay}>
        <div style={s.panel}>
          <DuplicateForm tx={tx} adminWallet={adminWallet} onClose={onClose} onDone={onDone} undo={mode === "unduplicate"} />
        </div>
      </div>
    );
  }
  const Form = mode === "undo" ? UndoForm : mode === "move" ? MoveForm : RecategorizeForm;
  return (
    <div style={s.overlay}>
      <div style={s.panel}>
        <Form tx={tx} adminWallet={adminWallet} onClose={onClose} onDone={onDone} />
      </div>
    </div>
  );
}
