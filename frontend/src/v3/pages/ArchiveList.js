// Archive: every past semester, newest first. Each entry is dressed as the design
// its semester ran on, and opening one steps into it. The semester pages
// themselves are a separate, frozen application (src/archive/); nothing here is
// shared with it, so what an entry borrows is copied into v3.css (".period").
import React, { useEffect, useRef, useState } from "react";
import { BASE, LoadFailed, Page } from "../common";

const STEP_MS = 380;
const DESIGNS = ["v1", "v2"]; // the periods v3.css can dress; anything else is shown as v3
const periodOf = ({ designVersion }) => `period period-${DESIGNS.includes(designVersion) ? designVersion : "v3"}`;
const count = (n, one) => `${(n || 0).toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
const day = (date) => new Date(date).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

// The entry's own background grows until it is the whole screen, then the
// semester opens on the same color. Leaves every other kind of click alone.
function stepInto(event, href, curtain) {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (!event.currentTarget.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  event.preventDefault();
  if (curtain.current) return; // already on the way
  const from = event.currentTarget.getBoundingClientRect();
  const el = document.createElement("div");
  el.className = `${event.currentTarget.className} curtain`;
  document.body.appendChild(el);
  curtain.current = el;
  const { innerWidth: w, innerHeight: h } = window;
  const inset = `inset(${Math.max(0, from.top)}px ${Math.max(0, w - from.right)}px ${Math.max(0, h - from.bottom)}px ${Math.max(0, from.left)}px)`;
  el.animate([{ clipPath: inset }, { clipPath: "inset(0px 0px 0px 0px)" }], { duration: STEP_MS, easing: "cubic-bezier(.2,.7,.2,1)", fill: "both" });
  setTimeout(() => { window.location.href = href; }, STEP_MS);
}

export default function ArchiveList() {
  const [archives, setArchives] = useState(null); // null until loaded
  const [failed, setFailed] = useState(false);
  const curtain = useRef(null);

  const load = async () => {
    setFailed(false);
    try {
      const res = await fetch(`${BASE}/archive`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setArchives(await res.json());
    } catch (err) {
      console.error("Archives fetch error:", err);
      setFailed(true);
    }
  };
  useEffect(() => { load(); }, []);

  // Coming back with the browser's Back button can restore this page as it was
  // left, with the curtain still drawn.
  useEffect(() => {
    const clear = () => { curtain.current?.remove(); curtain.current = null; };
    window.addEventListener("pageshow", clear);
    return () => { window.removeEventListener("pageshow", clear); clear(); };
  }, []);

  return (
    <Page title="Archive" aside={<p>Past semesters, each kept in the design it ran on.</p>}>
      {failed ? <LoadFailed what="the past semesters" onRetry={load} />
        : !archives ? <p className="blank soft" role="status">Loading past semesters…</p>
        : !archives.length ? <p className="blank">No semester has been archived yet. When this one ends, it's kept here.</p>
        : (
          <ul className="periods">
            {archives.map((a) => {
              const { totalProfiles, totalProjects, totalCritCoinTransferred: moved } = a.stats || {};
              const href = `/archive/${a._id}`;
              return (
                <li key={a._id}>
                  <a className={periodOf(a)} href={href} onClick={(e) => stepInto(e, href, curtain)}>
                    <h2>{a.name}</h2>
                    {a.description && <p className="period-about">{a.description}</p>}
                    <p className="period-facts">
                      <span>{count(totalProfiles, "profile")}</span>
                      <span>{count(totalProjects, "project")}</span>
                      {moved > 0 && <span>{moved.toLocaleString()} CritCoin moved</span>}
                    </p>
                    <p className="period-foot"><span className="period-open">Open {a.name}</span> <span>Archived {day(a.archivedAt)}</span></p>
                  </a>
                </li>
              );
            })}
          </ul>
        )}
    </Page>
  );
}
