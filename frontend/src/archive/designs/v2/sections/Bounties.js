// Archived Bounties: the bounty board as it stood when the semester was
// archived, with the payouts made against each bounty. Part of the frozen v2
// archive design; renders in v1 and v2.
import React from "react";

const STATUS = {
  active: { label: "Open", color: "var(--status-info, #007bff)" },
  completed: { label: "Completed", color: "var(--status-positive, #28a745)" },
  cancelled: { label: "Cancelled", color: "var(--text-muted, #6c757d)" },
  crossed_out: { label: "Crossed out", color: "var(--text-muted, #6c757d)" }
};

export default function Bounties({ archive, formatDate }) {
  const bounties = archive.bounties || [];
  // Payouts are adminGrant rows tagged bountyPayout and linked by bountyId.
  const payouts = {};
  for (const t of archive.transactions || []) {
    if (t.category !== "bountyPayout" || !t.bountyId) continue;
    (payouts[t.bountyId] = payouts[t.bountyId] || []).push(t);
  }

  return (
    <div>
      <h2 className="copper-text" style={{ fontFamily: "Cinzel, serif", marginBottom: "1.5rem" }}>Bounties ({bounties.length})</h2>
      {bounties.length === 0 ? (
        <p style={{ textAlign: "center", color: "var(--text-faint, #999)", fontStyle: "italic" }}>No bounties this semester.</p>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "1rem" }}>
          {bounties.map((b, i) => {
            const status = STATUS[b.status] || STATUS.active;
            const paid = payouts[b.bountyId] || [];
            return (
              <div key={b.bountyId || i} className="artistic-card" style={{ opacity: b.status === "crossed_out" ? 0.7 : 1 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "baseline" }}>
                  <h4 style={{ margin: 0, color: "var(--text-body, #333)", textDecoration: b.status === "crossed_out" ? "line-through" : "none", overflowWrap: "anywhere" }}>
                    {b.title}
                  </h4>
                  <span style={{ fontWeight: "bold", color: "var(--status-positive, #28a745)", whiteSpace: "nowrap" }}>{b.reward} CC</span>
                </div>
                <p style={{ color: "var(--text-muted, #666)", fontSize: "0.9rem", margin: "0.5rem 0", overflowWrap: "anywhere" }}>{b.description}</p>
                <div style={{ fontSize: "0.85rem", color: status.color, fontWeight: 600 }}>
                  {status.label}
                  {b.completedByName && <span style={{ color: "var(--text-muted, #666)", fontWeight: "normal" }}> by {b.completedByName}</span>}
                  {b.completedAt && <span style={{ color: "var(--text-muted, #666)", fontWeight: "normal" }}>, {formatDate(b.completedAt)}</span>}
                </div>
                {paid.length > 0 && (
                  <div style={{ marginTop: "0.5rem", fontSize: "0.8rem", color: "var(--text-muted, #666)" }}>
                    Paid out: {paid.map((t) => `${t.toName || t.toWallet?.slice(0, 8)} ${t.amount} CC`).join(", ")}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
