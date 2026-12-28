// What the Admin screens share: requests as the signed-in admin, and tables.
import React, { useCallback, useEffect, useState } from "react";
import { authorizedFetch } from "../../utils/session";
import { BASE, LoadFailed } from "../common";

export const n = (value) => Number(value || 0).toLocaleString();
export const count = (value, one, many = `${one}s`) => `${n(value)} ${value === 1 ? one : many}`;
export const when = (t) => new Date(t).toLocaleString();
export const day = (t) => new Date(t).toLocaleDateString();
export const clock = (t) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export function ago(t, now) {
  const minutes = Math.floor((now - new Date(t)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return new Date(t).toDateString() === new Date(now).toDateString() ? `at ${clock(t)}` : new Date(t).toLocaleString();
}

export const get = (path) => authorizedFetch(BASE + path);
export const post = (path, body = {}) => authorizedFetch(BASE + path, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
});
const answer = async (res) => {
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { error: text }; }
};

// Change something. Gives back the server's answer, or null after saying what went wrong.
export async function act(what, path, body) {
  try {
    const res = await post(path, body);
    const data = await answer(res);
    if (res.ok) return data || {};
    alert(`Couldn't ${what}: ${data?.error || res.status}`);
  } catch (err) {
    console.error(`Couldn't ${what}:`, err);
    alert(`Couldn't ${what}. Check your connection and that you're signed in.`);
  }
  return null;
}

// Load something when a screen opens. What's on screen stays while it reloads.
export function useLoad(path) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const reload = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const res = await get(path);
      const data = await answer(res);
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
      setState({ data, error: null, loading: false });
      return data;
    } catch (err) {
      console.error(`Couldn't load ${path}:`, err);
      setState((s) => ({ ...s, error: err, loading: false }));
      return null;
    }
  }, [path]);
  useEffect(() => { reload(); }, [reload]);
  const setData = useCallback((change) => setState((s) => ({ ...s, data: change(s.data) })), []);
  return { ...state, reload, setData };
}

// The wait, or what went wrong. Nothing once there is something to show.
export function Loading({ of, what }) {
  if (of.error) return <LoadFailed what={what} onRetry={of.reload} />;
  return of.data ? null : <p className="soft" role="status">Loading {what}…</p>;
}

// Columns are a heading, or { label, head, num } for numbers and sortable ones.
// On a phone each row becomes a block, with its headings beside the values.
// `first` shows only that many rows until asked for the rest.
export function Table({ cols, rows: all, empty, first = Infinity }) {
  const [open, setOpen] = useState(false);
  const rows = open ? all : all.slice(0, first);
  const columns = cols.map((c) => (typeof c === "string" ? { label: c } : c));
  if (!rows.length) return <p className="soft none-yet">{empty}</p>;
  return (
    <>
      <table className="count sheet">
        <thead>
          <tr>{columns.map((c, i) => <th key={i} scope="col" className={c.num ? "num" : undefined} aria-sort={c.sort}>{c.head || c.label || <span className="visually-hidden">Actions</span>}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={r.off ? "off" : undefined}>
              {r.cells.map((cell, i) => (
                <td key={i} data-label={columns[i].label || undefined} className={columns[i].num ? "num" : undefined}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {all.length > first && <div><button type="button" className="btn-plain" onClick={() => setOpen(!open)}>{open ? `Show the first ${first}` : `Show all ${all.length}`}</button></div>}
    </>
  );
}

// How a message from a long-running send reads: problems get the heavy rule.
export const Said = ({ message }) => message && (
  <p className={message.tone === "negative" || message.tone === "warning" ? "flag" : undefined} role={message.tone === "negative" ? "alert" : "status"}>{message.text}</p>
);

// Why a balance on the site differs from the chain, when the ledger knows.
export const driftNote = (r) => [
  r.adminRecorded ? `Includes admin-recorded investments (${r.adminRecorded > 0 ? "+" : ""}${n(r.adminRecorded)} CritCoin on the site, not on the chain).` : "",
  r.duplicateIgnored ? `Includes duplicate sends ignored by admin (${r.duplicateIgnored > 0 ? "+" : ""}${n(r.duplicateIgnored)} CritCoin).` : ""
].filter(Boolean).join(" ");
