// A project's picture among its lines, and the investments that thicken them.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { cloudinaryVariant, isCloudinaryUrl, projectImageUrl } from "../utils/cloudinary";
import { BASE } from "./common";
import Work from "./Work";

const POLL_MS = 15 * 1000;
const RECENT_MS = 60 * 60 * 1000;

// Every counted investment, by project: { projectId: [{ key, amount }] }. While
// a critique is open, new ones are looked for and `onNew` runs when there are.
export function useInvestments(ready, critiqueOpen, onNew) {
  const [byProject, setByProject] = useState(null); // null until loaded
  const rows = useRef(new Map());
  const changed = useRef(onNew);
  changed.current = onNew;

  const load = useCallback(async (since) => {
    try {
      const recent = since ? `&from=${new Date(Date.now() - since).toISOString()}` : "";
      const res = await fetch(`${BASE}/explorer/transactions?type=project_tip&limit=5000${recent}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { transactions } = await res.json();
      if (!since) rows.current = new Map();
      const before = rows.current.size;
      for (const t of transactions) if (!t.duplicate) rows.current.set(t._id, t);
      if (since && rows.current.size === before) return;
      const grouped = {};
      for (const t of [...rows.current.values()].sort((a, b) => (a.timestamp < b.timestamp ? -1 : 1))) {
        (grouped[t.relatedId] = grouped[t.relatedId] || []).push({ key: t.txHash || t._id, amount: t.amount });
      }
      setByProject(grouped);
      if (since) changed.current();
    } catch (err) {
      console.error("Investments fetch error:", err); // the lines stay as they are
    }
  }, []);

  useEffect(() => { if (ready) load(); }, [ready, load]);
  useEffect(() => {
    if (!ready || !critiqueOpen) return undefined;
    const timer = setInterval(() => { if (!document.hidden) load(RECENT_MS); }, POLL_MS);
    return () => clearInterval(timer);
  }, [ready, critiqueOpen, load]);
  return [byProject, load];
}

export const received = (investments, total) => {
  if (!total) return "No investments yet";
  const count = investments?.length;
  return count ? `CritCoin from ${count} investment${count === 1 ? "" : "s"}` : "CritCoin received";
};

// The picture, turned if its author turned it, at a size worth sending to a phone.
export default function Picture({ project, investments, sizes }) {
  const url = project.image;
  const turn = Number(project.rotation) ? `a_${project.rotation}/` : "";
  const at = (width) => cloudinaryVariant(url, `${turn}c_limit,w_${width},f_auto,q_auto`);
  const cloud = isCloudinaryUrl(url);
  return (
    <Work id={project._id}
      src={cloud ? at(1000) : projectImageUrl(project)}
      srcSet={cloud ? [500, 1000, 1600].map((n) => `${at(n)} ${n}w`).join(", ") : undefined}
      sizes={sizes} alt={project.title}
      investments={investments && (investments[project._id] || [])}
    />
  );
}
