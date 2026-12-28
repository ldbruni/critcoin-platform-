// Once a semester: which pages students see, the archive, and clearing the site.
// Clearing sits on a screen of its own, away from everything used during a term.
import React, { useEffect, useState } from "react";
import { fetchPageVisibility } from "../../utils/pageVisibility";
import { ADMIN_WALLET } from "../Shell";
import { LoadFailed } from "../common";
import { act, count, day, get, Loading, n, Table, useLoad } from "./parts";

export function Pages() {
  const [pages, setPages] = useState(null); // { pages, visibility }
  const [failed, setFailed] = useState(false);
  const load = () => { setFailed(false); fetchPageVisibility().then(setPages).catch((err) => { console.error("Page visibility error:", err); setFailed(true); }); };
  useEffect(load, []);
  const toggle = async (page, label, visible) => {
    const data = await act(`${visible ? "hide" : "show"} ${label}`, "/admin/page-visibility", { page, visible: !visible });
    if (data) setPages((p) => ({ ...p, visibility: data.visibility }));
  };
  return (
    <>
      <h2 className="section">Page visibility</h2>
      <p className="prose">
        Hide a page until it's introduced in class. Students can't open a hidden page or see it in the menu. You still can. Nothing is deleted, and
        archived semesters ignore this.
      </p>
      {failed ? <LoadFailed what="the pages" onRetry={load} /> : !pages ? <p className="soft" role="status">Loading the pages…</p> : (
        <ul className="lines switches">
          {Object.entries(pages.pages).map(([page, label]) => {
            const visible = pages.visibility[page] !== false;
            return (
              <li key={page}>
                <p><strong className="item">{label}</strong> {visible ? "Students can see it" : "Hidden from students"}</p>
                <button type="button" className="btn" onClick={() => toggle(page, label, visible)}>{visible ? `Hide ${label} from Students` : `Show ${label} to Students`}</button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

const Names = ({ form, setForm }) => (
  <>
    <label><span>Semester name</span><input className="field" required placeholder="Fall 2026" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
    <label><span>Description (optional)</span><input className="field" placeholder="Introduction to Digital Art" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
  </>
);
const COUNTED = [["profiles", "profile"], ["projects", "project"], ["posts", "post"], ["comments", "comment"], ["transactions", "transaction"], ["bounties", "bounty", "bounties"], ["predictions", "prediction"], ["feedPosts", "feed post"]];

function Archived({ archive, reload }) {
  const [form, setForm] = useState(null); // while editing
  const save = async (e) => {
    e.preventDefault();
    if (!await act("update the archive", "/archive/update", { archiveId: archive._id, ...form })) return;
    setForm(null);
    reload();
  };
  const remove = async () => {
    if (!window.confirm(`Are you sure you want to permanently delete the archive "${archive.name}"?\n\nThis action cannot be undone!`)) return;
    if (await act("delete the archive", "/archive/delete", { archiveId: archive._id })) reload();
  };
  const { totalProfiles, totalProjects, totalPosts } = archive.stats || {};
  return (
    <li>
      {form ? (
        <form className="fields" onSubmit={save}>
          <Names form={form} setForm={setForm} />
          <button type="submit" className="btn" disabled={!form.name.trim()}>Update Archive</button>
          <button type="button" className="btn-plain" onClick={() => setForm(null)}>Cancel Edit</button>
        </form>
      ) : (
        <>
          <h4 className="item">{archive.name}</h4>
          {archive.description && <p>{archive.description}</p>}
          <p className="small soft">{count(totalProfiles || 0, "profile")}, {count(totalProjects || 0, "project")}, {count(totalPosts || 0, "post")}. Archived {day(archive.archivedAt)}.</p>
          <div className="row">
            <a href={`/archive/${archive._id}`}>View</a>
            <button type="button" className="btn-plain" onClick={() => setForm({ name: archive.name, description: archive.description || "" })}>Edit</button>
            <button type="button" className="btn-plain" onClick={remove}>Delete this archive</button>
          </div>
        </>
      )}
    </li>
  );
}

export function Archive() {
  const archives = useLoad("/archive");
  // Refused until the design this semester runs on has a frozen archive version.
  const status = useLoad(`/archive/admin/${ADMIN_WALLET}/create-status`);
  const [form, setForm] = useState({ name: "", description: "" });
  const [preview, setPreview] = useState(null); // { counts } once asked to confirm
  // The admin's statement that the suspected double sends were reviewed and
  // left unchanged; stored in the archive's admin record.
  const [reviewed, setReviewed] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setDone(null);
    if (!preview) {
      let counts = null;
      try { const res = await get("/archive/preview"); if (res.ok) counts = await res.json(); } catch (err) { console.error("Archive preview error:", err); }
      setPreview({ counts });
    } else {
      const data = await act("archive the semester", "/archive/create", { ...form, duplicatesReviewed: reviewed, duplicatesNote: note });
      if (data) {
        const s = data.archive.stats;
        setDone(`"${data.archive.name}" is archived: ${count(s.totalProfiles, "profile")}, ${count(s.totalProjects, "project")}, ${count(s.totalPosts, "post")}, ${count(s.totalTransactions, "transaction")}.`);
        setForm({ name: "", description: "" }); setPreview(null);
        archives.reload();
      }
    }
    setBusy(false);
  };
  return (
    <>
      <h2 className="section">Archive</h2>
      <p className="prose">Saves a copy of this semester's profiles, projects, posts and transactions. Do this before clearing the site for a new class.</p>
      <Loading of={status} what="whether the semester can be archived" />
      {status.data && !status.data.ok && <p className="flag"><strong>Archiving is blocked:</strong> {status.data.reason}</p>}
      {status.data?.ok && <form onSubmit={submit}>
        <div className="fields">
          <Names form={form} setForm={setForm} />
          {!preview && <button type="submit" className="btn" disabled={busy || !form.name.trim()}>{busy ? "Counting…" : "Archive Current Semester"}</button>}
        </div>
        {preview && (
          <div className="part">
            <h3 className="item">Archive "{form.name}"?</h3>
            {preview.counts
              ? <p>It will hold {COUNTED.map(([key, one, many]) => count(preview.counts[key] || 0, one, many)).join(", ")}.</p>
              : <p className="flag">Couldn't count what's on the site. You can still archive it, but check your connection first.</p>}
            <label className="check">
              <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
              <span>I reviewed the suspected double sends (After, Duplicates) and left the unmarked ones unchanged</span>
            </label>
            {reviewed && <label><span>Note for the archive record (optional)</span><input className="field" value={note} onChange={(e) => setNote(e.target.value)} /></label>}
            <div className="row">
              <button type="submit" className="btn" disabled={busy || !form.name.trim()}>{busy ? "Archiving…" : "Yes, Create Archive"}</button>
              <button type="button" className="btn-plain" onClick={() => setPreview(null)}>Cancel</button>
            </div>
          </div>
        )}
      </form>}
      {done && <p role="status" className="part">{done}</p>}
      <h3 className="item sub">Existing archives</h3>
      <Loading of={archives} what="the archives" />
      {archives.data && (archives.data.length
        ? <ul className="lines">{archives.data.map((a) => <Archived key={a._id} archive={a} reload={archives.reload} />)}</ul>
        : <p className="soft none-yet">No semester has been archived yet.</p>)}
    </>
  );
}

export function Clear() {
  // Whether clearing would run now: it needs a verified archive of the current data.
  const status = useLoad(`/archive/admin/${ADMIN_WALLET}/clear-status`);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const clear = async () => {
    setBusy(true);
    const data = await act("clear the site", "/archive/clear-current", { confirmed: true });
    setBusy(false);
    if (!data) return;
    setDone(data); setSure(false);
    status.reload();
  };
  return (
    <>
      <h2 className="section">Clear the site</h2>
      <p className="prose">
        Permanently deletes every profile except yours, and all projects, posts, comments, transactions, predictions and feed posts, ready for a new class.
        Bounties and the whitelist are kept. This can't be undone. It only runs once verify-archive has passed on an archive of exactly the current data.
      </p>
      <Loading of={status} what="whether the site can be cleared" />
      {done && (
        <div className="part" role="status">
          <h3 className="item">The site is cleared</h3>
          <p>The archive "{done.archive}" was verified first. Deleted:</p>
          <Table cols={["What", { label: "Deleted", num: true }]} rows={Object.entries(done.deleted).map(([what, total]) => ({ key: what, cells: [what === "feedPosts" ? "feed posts" : what, n(total)] }))} />
        </div>
      )}
      {status.data && (
        <div className="part">
          {status.data.ok
            ? <p><strong>Clearing is allowed.</strong> "{status.data.archive?.name}" is a verified archive of the current data.</p>
            : <p className="flag"><strong>Clearing is blocked:</strong> {status.data.reason}</p>}
          {!sure
            ? <div><button type="button" className="btn" onClick={() => setSure(true)} disabled={!status.data.ok}>Clear All Current Data</button></div>
            : (
              <div className="flag">
                <p><strong>Are you absolutely sure?</strong> Everything listed above is deleted from the live site, and it can't be undone.</p>
                <div className="row">
                  <button type="button" className="btn" onClick={clear} disabled={busy}>{busy ? "Clearing…" : "Yes, Delete Everything"}</button>
                  <button type="button" className="btn-plain" onClick={() => setSure(false)} disabled={busy}>Cancel</button>
                </div>
              </div>
            )}
        </div>
      )}
    </>
  );
}
