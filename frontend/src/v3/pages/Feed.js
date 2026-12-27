// Feed: a high-volume posting exercise. Posts appear without names - the feed
// API never sends an author - and each poster sees their own count against the
// daily quota. Never add a color, pattern or number here that comes from an
// author or a wallet: students could work out who is posting.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { authorizedFetch, connectAccount, quietFetch, sessionHeaders, signIn, SignInStopped, useSession } from "../../utils/session";
import { BASE, Connect, LoadFailed, Page } from "../common";
import FeedGrid, { FeedPostViewer } from "../FeedGrid";

const API = { feed: `${BASE}/feed` };
const PAGE_SIZE = 24;
const MAX_IMAGES = 4;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT = 2000;
const GIVE_UP_MS = 15000;

// A dropped connection can leave a request waiting for minutes. After this it
// counts as failed, so the page can say so. `read` includes reading the answer.
async function orGiveUp(read) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GIVE_UP_MS);
  try { return await read(controller.signal); } finally { clearTimeout(timer); }
}

// One square for each post due today, filled as you post.
function Quota({ quota, failed, onRetry, onReveal, revealing }) {
  if (!quota && failed) return <LoadFailed what="your posts and today's count" onRetry={onRetry} />;
  if (!quota) {
    return (
      <div className="row quota">
        <p>See your posts and today's count.</p>
        <button type="button" className="btn" onClick={onReveal} disabled={revealing}>{revealing ? "Loading…" : "Show my count"}</button>
      </div>
    );
  }
  const { today, run, dailyTarget, runDays, dayOfRun, runStatus, runStart } = quota;
  const runLine = {
    active: `Day ${dayOfRun} of ${runDays}`,
    upcoming: `The run starts ${runStart}`,
    ended: "The run has ended",
    unscheduled: "No run scheduled"
  }[runStatus];
  return (
    <div className="quota" aria-live="polite">
      <p className="row"><b className="lead">{today}</b> <span>of {dailyTarget}</span> <span>today</span></p>
      <div className="squares" role="progressbar" aria-valuemin={0} aria-valuemax={dailyTarget} aria-valuenow={today} aria-label="Posts today">
        {Array.from({ length: Math.min(dailyTarget, 300) }, (_, i) => <i key={i} className={i < today ? "on" : undefined} />)}
      </div>
      <p className="soft">{runLine}, {runStatus === "unscheduled" ? `${run} post${run === 1 ? "" : "s"} in total` : `${run} of ${dailyTarget * runDays} posts this run`}</p>
    </div>
  );
}

function Composer({ wallet, onPosted }) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState([]);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  const previews = useMemo(() => files.map((f) => ({ file: f, url: URL.createObjectURL(f) })), [files]);
  useEffect(() => () => previews.forEach((p) => URL.revokeObjectURL(p.url)), [previews]);

  const handleFiles = (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = "";
    const tooBig = picked.find((f) => f.size > MAX_FILE_BYTES);
    if (tooBig) {
      setError(`${tooBig.name} is over 10MB`);
      return;
    }
    const next = [...files, ...picked].slice(0, MAX_IMAGES);
    if (files.length + picked.length > MAX_IMAGES) setError(`At most ${MAX_IMAGES} images per post`);
    else setError("");
    setFiles(next);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!text.trim() && files.length === 0) return;
    setPosting(true);
    setError("");
    try {
      const form = new FormData();
      form.append("wallet", wallet);
      form.append("text", text.trim());
      files.forEach((f) => form.append("images", f));
      const res = await authorizedFetch(API.feed, { method: "POST", body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Post failed");
      setText("");
      setFiles([]);
      onPosted(body.post);
    } catch (err) {
      setError(err instanceof SignInStopped ? "Not posted yet: sign in, then press Post again." : err.message);
    } finally {
      setPosting(false);
    }
  };

  return (
    <form className="own-form compose" onSubmit={submit}>
      <label>
        <span>New post</span>
        <textarea className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Caption, prompt, or text post" maxLength={MAX_TEXT} rows={3} />
      </label>
      {previews.length > 0 && (
        <ul className="picked-images">
          {previews.map((p, i) => (
            <li key={p.url}>
              {/* Most browsers can't show HEIC; the server still converts it. */}
              <img src={p.url} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />
              <span className="small">{p.file.name}</span>
              <button type="button" className="btn-plain" aria-label={`Remove ${p.file.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>Remove</button>
            </li>
          ))}
        </ul>
      )}
      <input ref={inputRef} type="file" accept="image/*,.heic,.heif" multiple onChange={handleFiles} hidden />
      <div className="row">
        <button type="submit" className="btn" disabled={posting || (!text.trim() && files.length === 0)}>{posting ? "Posting…" : "Post"}</button>
        <button type="button" className="btn-plain" onClick={() => inputRef.current?.click()} disabled={files.length >= MAX_IMAGES || posting}>Add images ({files.length}/{MAX_IMAGES})</button>
      </div>
      <p className="small soft">Phone photos welcome, up to 10MB each. Your name isn't shown on the Feed.</p>
      {error && <p role="alert" className="flag">{error}</p>}
    </form>
  );
}

export default function Feed() {
  const { wallet, session, step } = useSession();
  const token = session?.token;
  const [posts, setPosts] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingPage, setLoadingPage] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [mine, setMine] = useState(null); // { posts, quota } once signed in
  const [mineFailed, setMineFailed] = useState(false);
  const [view, setView] = useState("feed");
  const [open, setOpen] = useState(null);
  const sentinelRef = useRef(null);
  const loadingRef = useRef(false);
  const latestRef = useRef(0);

  const closeViewer = useCallback(() => setOpen(null), []);
  const mineIds = useMemo(() => new Set((mine?.posts || []).map((p) => p._id)), [mine]);

  const loadPage = useCallback(async (cursor) => {
    // Starting over always goes ahead; an older answer is then ignored.
    if (cursor && loadingRef.current) return;
    const request = ++latestRef.current;
    loadingRef.current = true;
    setLoadingPage(true);
    try {
      const params = new URLSearchParams({ limit: PAGE_SIZE });
      if (cursor) params.set("before", cursor);
      const body = await orGiveUp(async (signal) => {
        const res = await fetch(`${API.feed}?${params}`, { headers: sessionHeaders(), signal });
        if (!res.ok) throw new Error("Failed to load the feed");
        return res.json();
      });
      if (request !== latestRef.current) return;
      setPosts((prev) => {
        const base = cursor ? prev : [];
        const seen = new Set(base.map((p) => p._id));
        return [...base, ...body.posts.filter((p) => !seen.has(p._id))];
      });
      setNextCursor(body.nextCursor);
      setLoadError("");
    } catch (err) {
      if (request === latestRef.current) setLoadError(err.message);
    } finally {
      if (request === latestRef.current) {
        loadingRef.current = false;
        setLoadingPage(false);
      }
    }
  }, []);

  const loadMine = useCallback(async () => {
    setMineFailed(false);
    try {
      const body = await orGiveUp(async (signal) => {
        const res = await quietFetch(`${API.feed}/mine`, { signal });
        if (res && !res.ok) throw new Error(`HTTP ${res.status}`);
        return res && res.json(); // null: signed out meanwhile
      });
      if (body) setMine(body);
    } catch (err) {
      console.error("My posts fetch error:", err);
      setMineFailed(true);
    }
  }, []);

  // Again after signing in: a hidden Feed opens for the admin.
  useEffect(() => {
    loadPage(null);
  }, [loadPage, token]);

  useEffect(() => {
    if (token) loadMine();
    else setMine(null);
  }, [token, loadMine]);

  // Infinite scroll: fetch the next page as the end of the grid approaches.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !nextCursor || view !== "feed") return undefined;
    const observer = new IntersectionObserver(
      (entries) => { if (entries[0].isIntersecting) loadPage(nextCursor); },
      { rootMargin: "800px 0px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [nextCursor, view, loadPage]);

  const connectWallet = async (event) => {
    try {
      await connectAccount(event);
    } catch (err) {
      console.error("Wallet connect error:", err);
    }
  };

  const reveal = () => signIn().catch(() => {}); // the sign-in bar says why

  const onPosted = (post) => {
    setPosts((prev) => [post, ...prev]);
    loadMine();
  };

  const shown = view === "mine" ? (mine?.posts || []) : posts;

  return (
    <Page title="Feed" aside={<p>Everyone's posts, shown without names.</p>}>
      {!wallet ? <Connect onConnect={connectWallet} label="Connect Wallet to post">Anyone in the class can post here.</Connect> : (
        <div className="round two">
          <Composer wallet={wallet} onPosted={onPosted} />
          <Quota quota={mine?.quota} failed={mineFailed} onRetry={loadMine} onReveal={reveal} revealing={Boolean(step || session)} />
        </div>
      )}

      {wallet && (
        <div className="picker" role="group" aria-label="Whose posts to show">
          <button type="button" aria-pressed={view === "feed"} onClick={() => setView("feed")}>Everyone</button>
          <button type="button" aria-pressed={view === "mine"} onClick={() => { setView("mine"); if (!session) reveal(); }}>
            My posts{mine ? ` (${mine.posts.length})` : ""}
          </button>
        </div>
      )}

      {view === "mine" && !mine ? <p className="blank">{!session ? "Sign in to see your posts." : mineFailed ? "Your posts couldn't be loaded. Press Retry above." : "Loading your posts…"}</p>
        : shown.length === 0 && !loadingPage ? (
          loadError && view === "feed" ? <LoadFailed what="the Feed" onRetry={() => loadPage(null)} />
            : <p className="blank">{view === "mine" ? "You haven't posted yet." : "No posts yet. The first one goes here."}</p>
        ) : <FeedGrid posts={shown} mineIds={mineIds} onOpen={setOpen} />}

      {view === "feed" && (
        <div ref={sentinelRef} className="more">
          {loadingPage ? <p className="soft" role="status">Loading…</p>
            : loadError && posts.length > 0 ? <button type="button" className="btn" onClick={() => loadPage(nextCursor)}>Couldn't load more. Retry</button>
            : nextCursor ? <button type="button" className="btn" onClick={() => loadPage(nextCursor)}>Load more</button> : null}
        </div>
      )}

      <FeedPostViewer post={open} mine={open && mineIds.has(open._id)} onClose={closeViewer} />
    </Page>
  );
}
