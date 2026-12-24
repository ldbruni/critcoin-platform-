// Archived Prediction Market: every student's pick for each project round, the
// project's winner (top of the archived leaderboard) and who called it.
// Part of the frozen v2 archive design; renders in v1 and v2.
import React from "react";

export default function Predictions({ archive }) {
  const predictions = archive.predictions || [];
  const rounds = [...new Set(predictions.map((p) => p.projectNumber))].sort((a, b) => a - b);
  const enabled = archive.pageSettings?.predictionEnabled;

  if (predictions.length === 0) {
    return <p style={{ textAlign: "center", color: "var(--text-faint, #999)", fontStyle: "italic" }}>No predictions this semester.</p>;
  }

  return (
    <div>
      <h2 className="copper-text" style={{ fontFamily: "Cinzel, serif", marginBottom: "1.5rem" }}>Prediction Market</h2>
      {rounds.map((n) => {
        const picks = predictions.filter((p) => p.projectNumber === n);
        const entries = archive.leaderboard?.find((g) => g.projectNumber === n)?.entries || [];
        // Ties at the top all count as winners.
        const winners = entries.filter((e) => entries.length && e.totalReceived === entries[0].totalReceived);
        const winnerWallets = new Set(winners.map((w) => w.authorWallet?.toLowerCase()));
        const tally = {};
        for (const p of picks) tally[p.predictedName] = (tally[p.predictedName] || 0) + 1;
        const correct = picks.filter((p) => winnerWallets.has(p.predictedWallet?.toLowerCase()));

        return (
          <div key={n} className="artistic-card" style={{ marginBottom: "1.5rem" }}>
            <h3 style={{ marginBottom: "0.25rem" }}>Project {n}</h3>
            <p style={{ color: "var(--text-muted, #666)", margin: "0 0 1rem 0", fontSize: "0.9rem" }}>
              {picks.length} prediction{picks.length !== 1 ? "s" : ""}
              {winners.length > 0 && <> · Winner: <strong>{winners.map((w) => w.authorName).join(" & ")}</strong> ({winners[0].totalReceived} CC)</>}
              {winners.length > 0 && <> · {correct.length} correct</>}
              {enabled && enabled[n] !== undefined && <> · round {enabled[n] ? "open" : "closed"} when archived</>}
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "0.5rem" }}>
              {picks
                .slice()
                .sort((a, b) => (a.predictorName || "").localeCompare(b.predictorName || ""))
                .map((p, i) => {
                  const right = winnerWallets.has(p.predictedWallet?.toLowerCase());
                  return (
                    <div key={i} style={{
                      padding: "0.5rem 0.75rem",
                      borderRadius: "6px",
                      border: `1px solid ${right ? "var(--status-positive, #28a745)" : "var(--surface-card-border, #ddd)"}`,
                      backgroundColor: "var(--surface-muted, #f8f9fa)",
                      color: "var(--text-body, #333)",
                      fontSize: "0.9rem",
                      overflowWrap: "anywhere"
                    }}>
                      <strong>{p.predictorName}</strong> picked {p.predictedName}
                      {right && <span style={{ color: "var(--status-positive, #28a745)", fontWeight: 600 }}> ✓</span>}
                    </div>
                  );
                })}
            </div>
            <p style={{ color: "var(--text-muted, #666)", margin: "1rem 0 0 0", fontSize: "0.85rem" }}>
              Picks received: {Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([name, c]) => `${name} ${c}`).join(", ")}
            </p>
          </div>
        );
      })}
    </div>
  );
}
