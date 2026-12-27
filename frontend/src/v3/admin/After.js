// After a critique: fixing what went wrong, paying bounties, and keeping order
// on the pages students post to.
import React, { useState } from "react";
import { AddressLink, TxLink } from "../../components/ChainLink";
import { cloudinaryVariant, THUMB } from "../../utils/cloudinary";
import { decodeText } from "../../utils/decodeText";
import { ADMIN_WALLET } from "../Shell";
import { Face } from "../common";
import RecategorizeDialog from "../RecategorizeDialog";
import { act, count, day, Loading, n, Table, useLoad, when } from "./parts";

export function Corrections() {
  const report = useLoad(`/admin/reconcile/${ADMIN_WALLET}`);
  const [form, setForm] = useState({ wallet: "", amount: "", note: "" });
  const [done, setDone] = useState(null);
  const field = (key) => ({ className: "field", required: true, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) });
  const submit = async (e) => {
    e.preventDefault();
    const amount = Number(form.amount);
    const student = report.data?.students.find((s) => s.wallet === form.wallet.trim().toLowerCase());
    const whose = student ? `${student.name} (${form.wallet})` : form.wallet;
    if (!window.confirm(`${amount > 0 ? "Credit" : "Debit"} ${Math.abs(amount)} CritCoin ${amount > 0 ? "to" : "from"} ${whose}?`)) return;
    setDone(null);
    const data = await act("record the adjustment", "/admin/ledger/adjust", { wallet: form.wallet.trim(), amount, note: form.note });
    if (!data) return;
    setDone(`Adjustment recorded for ${whose}. New balance: ${n(data.balance)} CritCoin.`);
    setForm({ wallet: "", amount: "", note: "" });
    report.reload();
  };
  const hashes = report.data?.transactionHashes;
  return (
    <>
      <h2 className="section">Corrections</h2>
      <h3 className="item sub">Manual adjustment</h3>
      <p className="prose">
        For mistakes that can't be fixed on the chain. It changes the student's balance on the site and never counts as an investment.
        To give out CritCoin normally, send it from your wallet instead.
      </p>
      <form className="fields" onSubmit={submit}>
        <label className="wide"><span>Student's wallet</span><input {...field("wallet")} placeholder="0x..." autoComplete="off" spellCheck="false" /></label>
        <label><span>Amount (minus to take away)</span><input {...field("amount")} type="number" step="1" /></label>
        <label><span>Note</span><input {...field("note")} /></label>
        <button type="submit" className="btn">Record adjustment</button>
      </form>
      {done && <p role="status">{done}</p>}

      <h3 className="item sub">Recategorize an investment</h3>
      <p className="prose">
        To count an adjustment as an investment, or move an investment to another project, find it in the <a href="/explorer">Explorer</a> and
        choose Recategorize, or Change project in its details.
      </p>

      <div className="table-top">
        <h3 className="item">Site and chain</h3>
        <button type="button" className="btn" onClick={report.reload} disabled={report.loading}>{report.loading ? "Loading…" : "Refresh"}</button>
      </div>
      <p className="prose">Each student's balance on the site beside their balance on the chain. This only reports differences. Nothing here changes either one.</p>
      <Loading of={report} what="the balances" />
      {report.data && (
        <>
          {!report.data.chainAvailable && <p className="flag">The chain can't be read right now, so only the site's balances are shown.</p>}
          <p className="small soft">{count(hashes.missing, "transaction")} without a hash. {count(hashes.fabricated, "old made-up hash", "old made-up hashes")}.</p>
          <Table cols={["Student", "Wallet", { label: "Site", num: true }, { label: "Chain", num: true }, { label: "Difference", num: true }]} empty="No students yet."
            rows={report.data.students.map((s) => ({
              key: s.wallet,
              cells: [
                <strong>{s.name}</strong>, <AddressLink address={s.wallet} />, n(s.dbBalance), s.chainBalance === null ? "Unavailable" : n(s.chainBalance),
                s.drift ? <strong>{n(s.drift)}</strong> : s.drift === null ? "—" : <span className="soft">0</span>
              ]
            }))} />
        </>
      )}
    </>
  );
}

const Adjustments = ({ label, list }) => <p className="small">{label}: {list.map((a) => `${a.name} ${a.amount > 0 ? "+" : ""}${n(a.amount)} "${a.note}"`).join("; ")}</p>;

export function Duplicates() {
  const list = useLoad(`/admin/duplicates/${ADMIN_WALLET}`);
  const [dialog, setDialog] = useState(null); // { mode, tx }
  const table = (rows, empty, about, mode, label) => (
    <Table cols={["Send", { label: "Amount", num: true }, "Project", "Transaction", ""]} empty={empty}
      rows={rows.map((d) => ({
        key: d._id,
        cells: [
          <><strong>{d.fromName} to {d.toName}</strong><p className="small soft">{when(d.timestamp)}</p>{about(d)}</>,
          n(d.amount), d.projectNumber ? `Project ${d.projectNumber}, ${d.projectTitle}` : "—", <TxLink hash={d.txHash} />,
          <button type="button" className="btn" onClick={() => setDialog({ mode, tx: d })}>{label}</button>
        ]
      }))} />
  );
  return (
    <>
      <h2 className="section">Duplicates</h2>
      <p className="prose">
        An investment sent twice by accident. Marking one copy keeps the record, but the site ignores it in balances, totals and the leaderboard.
        Adjustments that corrected it are removed in the same step. You see every change before confirming, and it can be undone.
      </p>
      <Loading of={list} what="the duplicates" />
      {list.data && (
        <>
          <h3 className="item sub">Suspected ({list.data.suspected.length})</h3>
          <p className="prose">Identical sends minutes apart, or a send with a matching refund. Not every pair is a mistake, so check before marking.</p>
          {table(list.data.suspected, "No suspected duplicates.", (d) => (
            <>
              <p className="small">{d.reasons.join("; ")}</p>
              {d.corrections.length ? <Adjustments label="Corrections" list={d.corrections} /> : <p className="small">No correction adjustments</p>}
            </>
          ), "duplicate", "Mark as duplicate")}
          <h3 className="item sub">Marked as duplicate ({list.data.marked.length})</h3>
          {table(list.data.marked, "None marked.", (d) => (
            <>
              <p className="small">Marked {when(d.markedAt)}</p>
              {d.removedAdjustments.length > 0 && <Adjustments label="Removed" list={d.removedAdjustments} />}
            </>
          ), "unduplicate", "Undo")}
        </>
      )}
      {dialog && <RecategorizeDialog mode={dialog.mode} tx={dialog.tx} onClose={() => setDialog(null)} onDone={() => { setDialog(null); list.reload(); }} />}
    </>
  );
}

const NO_BOUNTY = { title: "", description: "", reward: "" };
export function Bounties() {
  const list = useLoad(`/admin/bounties/${ADMIN_WALLET}`);
  const grants = useLoad(`/admin/grants/${ADMIN_WALLET}`);
  const [form, setForm] = useState(NO_BOUNTY);
  const [editing, setEditing] = useState(null);
  const bounties = list.data || [];
  const field = (key) => ({ className: "field", required: true, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) });
  const stop = () => { setEditing(null); setForm(NO_BOUNTY); };
  const submit = async (e) => {
    e.preventDefault();
    const body = { title: form.title, description: form.description, reward: Number(form.reward), ...(editing && { bountyId: editing._id }) };
    if (!await act(`${editing ? "update" : "create"} the bounty`, `/admin/bounties${editing ? "/update" : ""}`, body)) return;
    stop();
    list.reload();
  };
  const edit = (b) => {
    setEditing(b);
    setForm({ title: b.title, description: b.description, reward: String(b.reward) });
    document.getElementById("bounty-form")?.scrollIntoView({ block: "center" });
  };
  const crossOut = async (b) => {
    if (await act(`${b.crossedOut ? "restore" : "cross out"} the bounty`, "/admin/bounties/cross-out", { bountyId: b._id, crossOut: !b.crossedOut })) list.reload();
  };
  const remove = async (b) => {
    if (!window.confirm(`Are you sure you want to permanently delete the bounty "${b.title}"?\n\nThis action cannot be undone!`)) return;
    if (await act("delete the bounty", "/admin/bounties/delete", { bountyId: b._id })) list.reload();
  };
  // A tag changes only the label: a bounty payout is still an admin grant, never an investment.
  const tag = async (grant, category, bountyId) => {
    const data = await act("tag the grant", "/admin/grants/category", { transactionId: grant._id, category, bountyId: category === "bountyPayout" ? bountyId || null : null });
    if (data) grants.setData((all) => all.map((g) => (g._id === grant._id ? { ...g, category: data.grant.category, bountyId: data.grant.bountyId || null } : g)));
  };
  return (
    <>
      <h2 className="section">Bounties</h2>
      <form className="own-form" id="bounty-form" onSubmit={submit}>
        <h3 className="item">{editing ? `Edit "${editing.title}"` : "New bounty"}</h3>
        <label><span>Title</span><input {...field("title")} /></label>
        <label><span>Description</span><textarea {...field("description")} rows={3} /></label>
        <label><span>Reward in CritCoin</span><input {...field("reward")} type="number" min="1" /></label>
        <div className="row">
          <button type="submit" className="btn">{editing ? "Update" : "Create"} Bounty</button>
          {editing && <button type="button" className="btn-plain" onClick={stop}>Cancel</button>}
        </div>
      </form>
      <Loading of={list} what="the bounties" />
      {list.data && (
        <>
          <h3 className="item sub">{count(bounties.length, "bounty", "bounties")}, {bounties.filter((b) => !b.crossedOut).length} active</h3>
          <Table cols={["Bounty", { label: "Reward", num: true }, "Status", ""]} empty="No bounties yet. Create the first one above."
            rows={bounties.map((b) => ({
              key: b._id, off: b.crossedOut,
              cells: [
                <>
                  <strong className="name">{b.title}</strong><p className="small soft">{b.description}</p>
                  {(grants.data || []).filter((g) => g.category === "bountyPayout" && g.bountyId === b._id).map((g) => (
                    <p key={g._id} className="small">Paid {g.toName || g.toWallet}: {n(g.amount)} CritCoin · <TxLink hash={g.txHash} fabricated={g.hashFabricated} /></p>
                  ))}
                </>,
                n(b.reward), b.crossedOut ? "Crossed out" : <span className="status">{b.status}</span>,
                <span className="acts">
                  <button type="button" className="btn-plain" onClick={() => edit(b)}>Edit</button>
                  <button type="button" className="btn-plain" onClick={() => crossOut(b)}>{b.crossedOut ? "Restore" : "Cross Out"}</button>
                  <button type="button" className="btn-plain" onClick={() => remove(b)}>Delete</button>
                </span>
              ]
            }))} />
        </>
      )}

      <h3 className="item sub">Payouts</h3>
      <p className="prose">
        Pay a bounty by sending CritCoin from your wallet. Every send from it appears here. Tag the ones that paid a bounty, and they show on that bounty
        and in the Explorer. A payout adds to the student's balance, never to investments or the leaderboard.
      </p>
      <Loading of={grants} what="your sends" />
      {grants.data && (
        <Table cols={["To", { label: "Amount", num: true }, "Critique", "Transaction", "What it was", "Bounty"]} empty="Nothing sent from your wallet has been imported yet." first={30}
          rows={grants.data.map((g) => ({
            key: g._id,
            cells: [
              <><strong>{g.toName || <AddressLink address={g.toWallet} />}</strong><p className="small soft">{when(g.timestamp)}</p></>,
              n(g.amount), g.critiqueProject ? `Project ${g.critiqueProject}` : "—", <TxLink hash={g.txHash} fabricated={g.hashFabricated} />,
              <select className="field" aria-label="What it was" value={g.category} onChange={(e) => tag(g, e.target.value, g.bountyId)}>
                <option value="distribution">Distribution</option>
                <option value="bountyPayout">Bounty payout</option>
              </select>,
              g.category !== "bountyPayout" ? "—" : (
                <select className="field" aria-label="Bounty" value={g.bountyId || ""} onChange={(e) => tag(g, "bountyPayout", e.target.value)}>
                  <option value="">No bounty linked</option>
                  {g.bountyId && list.data && !bounties.some((b) => b._id === g.bountyId) && <option value={g.bountyId}>Deleted bounty</option>}
                  {bounties.map((b) => <option key={b._id} value={b._id}>{b.title} ({n(b.reward)})</option>)}
                </select>
              )
            ]
          }))} />
      )}
    </>
  );
}

export function Profiles() {
  const list = useLoad(`/admin/profiles/${ADMIN_WALLET}`);
  const archive = async (p) => {
    if (await act(`${p.archived ? "restore" : "archive"} ${p.name}'s profile`, "/admin/profiles/archive", { wallet: p.wallet, archive: !p.archived })) list.reload();
  };
  const all = list.data || [];
  const archived = all.filter((p) => p.archived).length;
  return (
    <>
      <h2 className="section">Profiles</h2>
      <p className="prose">Archiving a profile takes it off the site without deleting it.</p>
      <Loading of={list} what="the profiles" />
      {list.data && (
        <>
          <h3 className="item sub">{all.length - archived} active, {archived} archived</h3>
          <Table cols={["Student", "Star sign", "Wallet", "Status", ""]} empty="No profiles yet."
            rows={all.map((p) => ({
              key: p._id, off: p.archived,
              cells: [
                <span className="author"><Face src={p.photo} name={p.name} /><strong className="name">{p.name}</strong></span>, p.starSign || "—", <AddressLink address={p.wallet} />,
                p.archived ? "Archived" : "Active",
                <button type="button" className="btn-plain" onClick={() => archive(p)}>{p.archived ? "Restore" : "Archive"}</button>
              ]
            }))} />
        </>
      )}
    </>
  );
}

export function Projects() {
  const list = useLoad(`/admin/projects/${ADMIN_WALLET}`);
  const archive = async (p) => {
    if (await act(`${p.archived ? "restore" : "archive"} "${p.title}"`, "/admin/projects/archive", { projectId: p._id, archive: !p.archived })) list.reload();
  };
  const all = list.data || [];
  const archived = all.filter((p) => p.archived).length;
  return (
    <>
      <h2 className="section">Projects</h2>
      <p className="prose">Archiving a submission takes it off the site without deleting it.</p>
      <Loading of={list} what="the projects" />
      {list.data && (
        <>
          <h3 className="item sub">{all.length - archived} active, {archived} archived</h3>
          <Table cols={["Work", "Project", { label: "Received", num: true }, "Status", ""]} empty="No projects submitted yet." first={30}
            rows={all.map((p) => ({
              key: p._id, off: p.archived,
              cells: [
                <><strong className="name">{p.title}</strong><p className="small">{p.authorName}, {day(p.createdAt)}</p><p className="small soft">{p.description}</p></>,
                `Project ${p.projectNumber}`, n(p.totalReceived), p.archived ? "Archived" : "Active",
                <button type="button" className="btn-plain" onClick={() => archive(p)}>{p.archived ? "Restore" : "Archive"}</button>
              ]
            }))} />
        </>
      )}
    </>
  );
}

export function Posts() {
  const list = useLoad(`/admin/posts/${ADMIN_WALLET}`);
  const hide = async (p) => {
    if (await act(`${p.hidden ? "show" : "hide"} the post`, "/admin/posts/hide", { postId: p._id, hide: !p.hidden })) list.reload();
  };
  const all = list.data || [];
  return (
    <>
      <h2 className="section">Forum posts</h2>
      <Loading of={list} what="the posts" />
      {list.data && (
        <>
          <h3 className="item sub">{count(all.length, "post")}, {all.filter((p) => p.hidden).length} hidden</h3>
          <Table cols={["Post", "Status", ""]} empty="Nobody has posted yet." first={30}
            rows={all.map((p) => ({
              key: p._id, off: p.hidden,
              cells: [
                <><strong>{p.authorName}</strong> <span className="small soft">{day(p.createdAt)}</span><p className="name clip">{decodeText(p.content)}</p></>,
                p.hidden ? "Hidden" : "Visible",
                <button type="button" className="btn-plain" onClick={() => hide(p)}>{p.hidden ? "Show" : "Hide"}</button>
              ]
            }))} />
        </>
      )}
    </>
  );
}

export function FeedPosts() {
  const feed = useLoad(`/admin/feed/${ADMIN_WALLET}`);
  const [changed, setChanged] = useState({}); // what's typed but not saved
  const { config, quotas, posts } = feed.data || {};
  const form = config && { runStart: config.runStart || "", runDays: config.runDays, dailyTarget: config.dailyTarget, timeZone: config.timeZone || "", ...changed };
  const field = (key) => ({ className: "field", value: form[key], onChange: (e) => setChanged({ ...changed, [key]: e.target.value }) });
  const save = async (e) => {
    e.preventDefault();
    if (await act("save the feed settings", "/admin/feed/settings", form)) { await feed.reload(); setChanged({}); }
  };
  const hide = async (p) => {
    if (await act(`${p.hidden ? "show" : "hide"} the feed post`, "/admin/feed/hide", { postId: p._id, hide: !p.hidden })) feed.reload();
  };
  return (
    <>
      <h2 className="section">Feed</h2>
      <p className="prose">Students see the feed without names. This screen, the database and the archive keep who posted what.</p>
      <Loading of={feed} what="the feed" />
      {feed.data && (
        <>
          <form className="fields" onSubmit={save}>
            <label><span>First day</span><input {...field("runStart")} type="date" /></label>
            <label><span>Days</span><input {...field("runDays")} type="number" min="1" /></label>
            <label><span>Posts a day</span><input {...field("dailyTarget")} type="number" min="1" /></label>
            <label><span>Time zone for "today"</span><input {...field("timeZone")} placeholder="America/New_York" /></label>
            <button type="submit" className="btn">Save</button>
          </form>
          <h3 className="item sub">Posts by student</h3>
          <Table cols={["Student", "Wallet", { label: "Today", num: true }, { label: config.runStart ? "This run" : "Total", num: true }]} empty="Nobody has posted yet."
            rows={quotas.map((q) => ({
              key: q.authorWallet,
              cells: [
                <strong>{q.authorName}</strong>, <AddressLink address={q.authorWallet} />,
                q.today >= q.dailyTarget ? <strong>{q.today} / {q.dailyTarget}</strong> : `${q.today} / ${q.dailyTarget}`,
                q.runStatus === "unscheduled" ? q.run : `${q.run} / ${q.dailyTarget * q.runDays}`
              ]
            }))} />
          <h3 className="item sub">{count(posts.length, "post")}</h3>
          <Table cols={["Post", ""]} empty="Nobody has posted yet." first={30}
            rows={posts.map((p) => ({
              key: p._id, off: p.hidden,
              cells: [
                <div className="feed-row">
                  {p.images?.[0] && <img src={cloudinaryVariant(p.images[0].url, THUMB)} alt="" loading="lazy" />}
                  <div>
                    <strong>{p.authorName}</strong> <span className="small soft">{when(p.createdAt)}{p.hidden ? ", hidden" : ""}</span>
                    <p className="name clip">{p.text}</p>
                    {p.images?.length > 1 && <p className="small soft">{p.images.length} images</p>}
                  </div>
                </div>,
                <button type="button" className="btn-plain" onClick={() => hide(p)}>{p.hidden ? "Show" : "Hide"}</button>
              ]
            }))} />
        </>
      )}
    </>
  );
}
