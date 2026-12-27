// Before a critique: who is let in, gas for their wallets, their CritCoin,
// predictions, and which project investments are credited to.
import React, { useEffect, useState } from "react";
import { ethers } from "ethers";
import { AddressLink, TxLink, shortenHex } from "../../components/ChainLink";
import { formatEth, parseEthOrNull } from "./sends";
import { act, clock, count, day, driftNote, get, Loading, n, Said, Table, useLoad, when } from "./parts";
import { ADMIN_WALLET } from "../Shell";

export function Whitelist() {
  const list = useLoad(`/admin/whitelist/${ADMIN_WALLET}`);
  const [form, setForm] = useState({ wallet: "", label: "", notes: "" });
  const field = (key) => ({ className: "field", value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) });
  const add = async (e) => {
    e.preventDefault();
    if (!await act("add that wallet to the whitelist", "/admin/whitelist/add", form)) return;
    setForm({ wallet: "", label: "", notes: "" });
    list.reload();
  };
  const remove = async (entry) => {
    if (!window.confirm(`Are you sure you want to remove ${entry.label ? `${entry.label} (${entry.wallet})` : entry.wallet} from the whitelist?`)) return;
    if (await act("remove that wallet from the whitelist", "/admin/whitelist/remove", { wallet: entry.wallet })) list.reload();
  };
  return (
    <>
      <h2 className="section">Whitelist</h2>
      <p className="prose">Only wallets on this list can create a profile or post.</p>
      <form className="fields" onSubmit={add}>
        <label className="wide"><span>Wallet address</span><input {...field("wallet")} placeholder="0x..." required autoComplete="off" spellCheck="false" /></label>
        <label><span>Student name (optional)</span><input {...field("label")} placeholder="Name on the roster" /></label>
        <label><span>Notes (optional)</span><input {...field("notes")} placeholder="Reason for whitelisting" /></label>
        <button type="submit" className="btn">Add to Whitelist</button>
      </form>
      <Loading of={list} what="the whitelist" />
      {list.data && (
        <>
          <h3 className="item sub">{count(list.data.length, "wallet")} on the list</h3>
          <Table cols={["Student", "Wallet", "Notes", "Added", ""]} empty="No wallets yet. Add each student's address above, and they can create a profile."
            rows={list.data.map((e) => ({
              key: e._id,
              cells: [
                <strong>{e.label || "No name"}</strong>, <span className="hex">{e.wallet}</span>, e.notes || <span className="soft">None</span>, day(e.addedAt),
                <button type="button" className="btn-plain" onClick={() => remove(e)}>Remove</button>
              ]
            }))} />
        </>
      )}
    </>
  );
}

// A student's tick box, with their name as its label.
const Tick = ({ s, selected, setSelected, disabled }) => (
  <label className="check">
    <input type="checkbox" checked={Boolean(selected[s.wallet])} disabled={s.isAdmin || disabled}
      onChange={(e) => { const { checked } = e.target; setSelected((prev) => ({ ...prev, [s.wallet]: checked })); }} />
    <strong>{s.name}</strong>
  </label>
);
const STATES = { waiting: "Waiting", sending: "Sending…", sent: "Sent", rejected: "Rejected in MetaMask", failed: "Failed" };
const Status = ({ row }) => !row ? <span className="soft">Not sent</span> : (
  <div className={row.state === "failed" || row.state === "rejected" ? "flag" : undefined}>
    <strong>{STATES[row.state]}</strong>{row.hash && <> · <TxLink hash={row.hash} /></>}
    {row.error && <p className="small">{row.error}</p>}
  </div>
);
const NoStudents = () => <p className="none-yet">No active profiles yet. Students appear here once they've created one.</p>;

export function Gas({ sends }) {
  const { gas, students, busy, open } = sends;
  useEffect(() => { open(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const low = parseEthOrNull(gas.low);
  const total = gas.topUps.reduce((sum, s) => sum.add(s.topUp), ethers.BigNumber.from(0));
  return (
    <>
      <h2 className="section">Gas</h2>
      <p className="prose">
        Students pay for their own sends with Sepolia ETH. This tops each checked student up to the target from your MetaMask wallet,
        one at a time, sending only the difference. Gas isn't CritCoin and never enters the ledger.
      </p>
      <div className="fields">
        <label><span>Low below (ETH)</span><input className="field" type="number" min="0" step="0.001" value={gas.low} onChange={(e) => gas.setLow(e.target.value)} disabled={busy} /></label>
        <label><span>Top up to (ETH)</span><input className="field" type="number" min="0" step="0.001" value={gas.target} onChange={(e) => gas.setTarget(e.target.value)} disabled={busy} /></label>
        <button type="button" className="btn" onClick={gas.refresh} disabled={busy || !students}>Refresh ETH</button>
      </div>
      <div className="go">
        <p><strong>{parseEthOrNull(gas.target) ? `Send ${ethers.utils.formatEther(total)} ETH total to ${count(gas.topUps.length, "student")}.` : "Enter a positive target amount."}</strong></p>
        <button type="button" className="btn" onClick={gas.run} disabled={busy || gas.topUps.length === 0}>{gas.running ? "Sending gas…" : "Send gas"}</button>
        <Said message={gas.message} />
      </div>
      {!students ? <p className="soft" role="status">Loading the students…</p> : !students.length ? <NoStudents /> : (
        <Table cols={["Student", "Wallet", { label: "ETH", num: true }, "Gas status"]}
          rows={students.map((s) => {
            const eth = gas.balances[s.wallet];
            const isLow = Boolean(eth && low && !s.isAdmin && eth.lt(low));
            return {
              key: s.wallet,
              cells: [
                <Tick s={s} selected={gas.selected} setSelected={gas.setSelected} disabled={busy} />, <AddressLink address={s.wallet} />,
                eth ? isLow ? <strong>{formatEth(eth)}, low</strong> : formatEth(eth) : "—",
                s.isAdmin ? <span className="soft">Your wallet</span> : <Status row={gas.status[s.wallet]} />
              ]
            };
          })} />
      )}
    </>
  );
}

export function Deploy({ sends }) {
  const { deploy, students, busy, open } = sends;
  const balances = useLoad(`/admin/deploy/balances/${ADMIN_WALLET}`);
  const [sort, setSort] = useState(null); // { key: "dbBalance" | "chainBalance", dir: 1 | -1 }
  useEffect(() => { open(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const all = students || [];
  const checked = all.filter((s) => !s.isAdmin && deploy.selected[s.wallet]).length;
  const amount = Number(deploy.amount);
  const amountValid = Number.isSafeInteger(amount) && amount > 0;
  // While a critique is open it's the default, so a top-up changes nothing.
  // With none open there is no default: opening one resets every limit.
  const { current, project, opening } = deploy.critique;
  const selectAll = (value) => deploy.setSelected(Object.fromEntries(all.map((s) => [s.wallet, value && !s.isAdmin])));

  const check = balances.data;
  const chainError = check ? !check.chainAvailable && check.chainError : balances.error?.message;
  const balanceOf = new Map((check?.rows || []).map((r) => [r.wallet, r]));
  const mismatches = (check?.rows || []).filter((r) => r.drift).length;
  // Rows without a figure (the admin wallet, chain unavailable) sort last.
  const rows = !sort ? all : [...all].sort((a, b) => {
    const [x, y] = [a, b].map((s) => balanceOf.get(s.wallet)?.[sort.key]).map((v) => (typeof v === "number" ? v : null));
    if (x === null || y === null) return (x === null) - (y === null);
    return (x - y) * sort.dir;
  });
  const sortable = (label, key) => ({
    label, num: true, sort: sort?.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined,
    head: (
      <button type="button" className="btn-plain" title={`Sort by ${label.toLowerCase()}`} onClick={() => setSort((prev) => ({ key, dir: prev?.key === key ? -prev.dir : -1 }))}>
        {label}{sort?.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    )
  });

  return (
    <>
      <h2 className="section">Deploy CritCoin</h2>
      <p className="prose">
        Sends CritCoin from your MetaMask wallet to each checked student, one transfer at a time. Afterwards the sync records them as admin grants.
        Choosing a project and confirming opens its critique.
      </p>
      <div className="fields">
        <label><span>Amount per student</span><input className="field" type="number" min="1" step="1" value={deploy.amount} onChange={(e) => deploy.setAmount(e.target.value)} disabled={busy} /></label>
        <label>
          <span>Critique for</span>
          <select className="field" value={project ?? ""} onChange={(e) => deploy.setProject(Number(e.target.value))} disabled={busy}>
            {project === null && <option value="">Choose</option>}
            {!current && <option value={0}>No critique (no limit)</option>}
            {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>Project {p}</option>)}
          </select>
        </label>
        {opening && <p className="flag">{current ? `Ends Project ${current} and resets every limit` : "Opens a new critique"}</p>}
      </div>
      <div className="go">
        <p><strong>
          {amountValid
            ? `Deploy ${n(amount)} to ${count(checked, "student")} = ${n(amount * checked)} CritCoin total` +
              (opening ? ` and open the Project ${project} critique.`
                : current ? `. The Project ${current} critique stays open.`
                  : project === null ? ". Choose which critique it's for." : ". No critique is opened.")
            : "Enter a positive whole number amount."}
        </strong></p>
        <div className="row">
          <button type="button" className="btn btn-move" onClick={deploy.run} disabled={busy || !amountValid || !checked || project === null}>{deploy.running ? "Deploying…" : "🚀 Deploy"}</button>
          {!busy && Object.keys(deploy.status).length > 0 && <button type="button" className="btn" onClick={deploy.sync}>Sync now</button>}
        </div>
        <Said message={deploy.message} />
      </div>

      {!students ? <p className="soft" role="status">Loading the students…</p> : !students.length ? <NoStudents /> : (
        <>
          <div className="table-top">
            <div className="row">
              <button type="button" className="btn" onClick={() => selectAll(true)} disabled={busy}>Select all</button>
              <button type="button" className="btn" onClick={() => selectAll(false)} disabled={busy}>Select none</button>
              <button type="button" className="btn-plain" onClick={balances.reload} disabled={balances.loading}>{balances.loading ? "Loading balances…" : "Refresh balances"}</button>
            </div>
            <p className="small">
              {count(students.length, "active profile")}.{" "}
              {check?.chainAvailable && <strong>{mismatches ? `${count(mismatches, "balance doesn't match", "balances don't match")} the chain. ` : "Site and chain agree. "}</strong>}
              {check?.checkedAt && `Balances as of ${clock(check.checkedAt)}.`}
            </p>
          </div>
          {chainError && <p className="flag">On-chain balances unavailable: {chainError}</p>}
          <Table cols={["Student", "Wallet", sortable("Site balance", "dbBalance"), sortable("On-chain", "chainBalance"), { label: "Granted this semester", num: true }, "Deploy status"]}
            rows={rows.map((s) => {
              const bal = balanceOf.get(s.wallet);
              const row = deploy.status[s.wallet];
              const awaiting = row?.state === "sent" && !s.grantHashes.includes(row.hash?.toLowerCase());
              return {
                key: s.wallet,
                cells: [
                  <><Tick s={s} selected={deploy.selected} setSelected={deploy.setSelected} disabled={busy} />
                    {bal?.drift ? (
                      <p className="small flag">
                        The site is {n(Math.abs(bal.drift))} {bal.drift > 0 ? "higher" : "lower"} than the chain.{" "}
                        {driftNote(bal) || "Usually the sync hasn't imported a recent transfer yet; check again after the next sync."}
                      </p>
                    ) : null}</>,
                  <AddressLink address={s.wallet} />,
                  bal ? n(bal.dbBalance) : "—",
                  bal && bal.chainBalance !== null ? n(bal.chainBalance) : "—",
                  s.isAdmin ? <span className="soft">Your wallet</span> : s.grantCount > 0 ? `${n(s.granted)}${s.grantCount > 1 ? ` (${s.grantCount} grants)` : ""}` : <span className="soft">None</span>,
                  s.isAdmin ? "—" : <><Status row={row} />{awaiting && <p className="small">Waiting for the sync</p>}</>
                ]
              };
            })} />
        </>
      )}
    </>
  );
}

export function Predictions() {
  const settings = useLoad(`/admin/settings/${ADMIN_WALLET}`);
  const toggle = async (project, open) => {
    if (await act(`${open ? "close" : "open"} Project ${project} predictions`, "/admin/settings", { key: `predictionEnabled${project}`, value: !open })) settings.reload();
  };
  return (
    <>
      <h2 className="section">Predictions</h2>
      <p className="prose">Students guess who will earn the most in each project. While a project is closed, nobody can add a guess.</p>
      <Loading of={settings} what="the predictions" />
      {settings.data && (
        <ul className="lines switches">
          {[2, 3, 4, 5].map((p) => {
            const open = settings.data[`predictionEnabled${p}`] !== false;
            return (
              <li key={p}>
                <p><strong className="item">Project {p}</strong> {open ? "Open" : "Closed"}</p>
                <button type="button" className="btn" onClick={() => toggle(p, open)}>{open ? "Close" : "Open"} Project {p} predictions</button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

// <input type="datetime-local"> value for a Date, in local time.
const toLocalInput = (date) => {
  const d = new Date(date);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const Transfers = ({ rows, last, value }) => (
  <Table cols={["Time", "From", "To", { label: "Amount", num: true }, last]} empty="No transfers to import."
    rows={rows.map((r) => ({
      key: r.txHash + r.to,
      cells: [when(r.timestamp), r.fromName || shortenHex(r.from), r.toName || shortenHex(r.to), n(r.amount), value(r)]
    }))} />
);

export function SyncChain({ setDashboard }) {
  const status = useLoad(`/admin/chain-sync/status/${ADMIN_WALLET}`);
  const [form, setForm] = useState(null); // { project, since }
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const settings = status.data?.settings;
  useEffect(() => {
    if (settings) setForm({ project: settings.activeProject || 1, since: toLocalInput(settings.since || Date.now() - 24 * 60 * 60 * 1000) });
  }, [settings]);
  const change = (key, value) => { setForm({ ...form, [key]: value }); setPreview(null); };

  const look = async () => {
    setBusy(true); setResult(null);
    try {
      const params = new URLSearchParams({ since: new Date(form.since).toISOString(), project: form.project });
      const data = await (await get(`/admin/chain-sync/preview/${ADMIN_WALLET}?${params}`)).json();
      if (data.error) alert(data.error); else setPreview(data);
    } catch (err) {
      console.error("Chain sync preview error:", err);
      alert("Failed to preview the sync.");
    } finally {
      setBusy(false);
    }
  };
  const commit = async () => {
    setBusy(true);
    const data = await act("run the sync", "/admin/chain-sync/commit", { since: preview.since, project: preview.activeProject });
    setBusy(false);
    if (!data) return;
    setDashboard((d) => ({ ...d, activeCritique: { project: preview.activeProject, updatedAt: new Date().toISOString() }, overLimit: data.overLimit, chainSyncOn: true }));
    setResult(data); setPreview(null);
    status.reload();
  };
  const last = status.data?.lastAutoSync;
  return (
    <>
      <h2 className="section">Sync from Chain</h2>
      <p className="prose">
        Records CritCoin sent on the chain. Your sends become admin grants. Student to student sends become investments in the recipient's work for the
        project chosen here. Anything else is skipped and listed. Nothing is ever recorded twice. After the first sync, this runs by itself every 5 minutes.
      </p>
      <Loading of={status} what="the sync settings" />
      {status.data && !status.data.configured && <p className="flag">ETHERSCAN_API_KEY isn't set on the server, so the sync is unavailable.</p>}
      {status.data && (
        <p>
          {settings.since ? <>Automatic sync is on: Project {settings.activeProject}, transfers since {when(settings.since)}.</> : "Automatic sync is off until the first sync below."}
          {last && <> Last run {when(last.at)}: {last.error || `${n(last.imported)} imported, ${count(last.mismatches, "balance mismatch", "balance mismatches")}`}.</>}
        </p>
      )}
      {form && (
        <div className="fields">
          <label>
            <span>Credit investments to</span>
            <select className="field" value={form.project} onChange={(e) => change("project", Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((p) => <option key={p} value={p}>Project {p}</option>)}
            </select>
          </label>
          <label><span>Transfers since</span><input className="field" type="datetime-local" value={form.since} onChange={(e) => change("since", e.target.value)} /></label>
          <button type="button" className="btn" onClick={look} disabled={busy || !form.since}>{busy && !preview ? "Loading…" : "Preview the sync"}</button>
        </div>
      )}
      {preview && (
        <div className="part">
          <h3 className="item">Preview. Nothing has been recorded.</h3>
          <p>
            {count(preview.counts.adminGrant, "admin grant")}, {count(preview.counts.investment, `Project ${preview.activeProject} investment`)},{" "}
            {n(preview.counts.skipped)} skipped, {n(preview.counts.alreadyImported)} already imported.
          </p>
          <Transfers rows={preview.toImport} last="Recorded as" value={(r) => (r.type === "adminGrant" ? "Admin grant" : `Investment in ${r.projectTitle}`)} />
          {preview.skipped.length > 0 && <><h4 className="item sub">Skipped</h4><Transfers rows={preview.skipped} last="Reason" value={(r) => r.reason} /></>}
          <div className="go">
            <button type="button" className="btn" onClick={commit} disabled={busy || preview.toImport.length === 0}>{busy ? "Importing…" : `Confirm: import ${count(preview.toImport.length, "transfer")}`}</button>
          </div>
        </div>
      )}
      {result && (
        <div className="part" role="status">
          <h3 className="item">Imported {count(result.imported, "transfer")}</h3>
          <p>
            {count(result.counts.adminGrant, "admin grant")}, {count(result.counts.investment, "investment")},{" "}
            {n(result.counts.skipped)} skipped, {n(result.counts.alreadyImported)} already imported.
          </p>
          <h4 className="item sub">Balances: site and chain</h4>
          <Table cols={["Student", { label: "Site", num: true }, { label: "Chain", num: true }, { label: "Difference", num: true }, "Note"]} empty="Every student's balance matches the chain."
            rows={result.balances.mismatches.map((r) => ({ key: r.wallet, cells: [<strong>{r.name}</strong>, n(r.dbBalance), n(r.chainBalance), <strong>{n(r.drift)}</strong>, driftNote(r)] }))} />
        </div>
      )}
    </>
  );
}
