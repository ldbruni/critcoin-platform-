// Archived Explorer: the stats panel and every transaction, paged.
// Part of the frozen v2 archive design; renders in v1 (Classic) and v2.
import React, { useMemo, useState } from "react";

const PAGE_SIZE = 50;

const card = {
  backgroundColor: "var(--surface-muted, #f8f9fa)",
  padding: "1rem",
  borderRadius: "8px",
  border: "1px solid var(--surface-card-border, #dee2e6)"
};
const cardTitle = { color: "var(--text-body, #333)", margin: "0 0 0.5rem 0" };
const COLUMNS = "110px minmax(90px, 1fr) minmax(90px, 1fr) 90px minmax(110px, 1fr) 150px";

export default function Explorer({ archive, getTypeColor, getTypeIcon, formatDateTime }) {
  const [type, setType] = useState("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const all = useMemo(() => archive.transactions || [], [archive.transactions]);
  const stats = archive.explorerStats;
  const types = useMemo(() => [...new Set(all.map((t) => t.type))].sort(), [all]);

  // Newest first, like the live Explorer.
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...all]
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
      .filter((t) => type === "all" || t.type === type)
      .filter((t) => !q || [t.fromName, t.toName, t.fromWallet, t.toWallet, t.txHash, t.projectTitle]
        .some((v) => (v || "").toLowerCase().includes(q)));
  }, [all, type, query]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const label = (t) => (t.category === "bountyPayout" ? "bounty payout" : t.type === "project_tip" ? "invest" : (t.type?.replace("_", " ") || "transfer"));

  return (
    <div>
      <h1>CritCoin Explorer</h1>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "1rem", marginBottom: "2rem" }}>
        <div style={card}>
          <h4 style={cardTitle}>Total Transactions</h4>
          <p style={{ fontSize: "1.5rem", margin: 0, color: "var(--status-info, #007bff)" }}>
            {(stats?.totalTransactions ?? archive.stats?.totalTransactions ?? 0).toLocaleString()}
          </p>
        </div>
        <div style={card}>
          <h4 style={cardTitle}>Total Volume</h4>
          <p style={{ fontSize: "1.5rem", margin: 0, color: "var(--status-positive, #28a745)" }}>
            {(stats?.totalVolume ?? archive.stats?.totalCritCoinTransferred ?? 0).toLocaleString()} CC
          </p>
        </div>
        {stats?.last24h && (
          <div style={card}>
            <h4 style={cardTitle}>Last 24h before archiving</h4>
            <p style={{ fontSize: "1.5rem", margin: 0, color: "var(--status-info, #007bff)" }}>
              {stats.last24h.transactions} <span style={{ fontSize: "1rem" }}>investments, {stats.last24h.volume.toLocaleString()} CC</span>
            </p>
          </div>
        )}
      </div>

      {stats?.typeDistribution?.length > 0 && (
        <div style={{ ...card, marginBottom: "2rem" }}>
          <h4 style={cardTitle}>By type</h4>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem" }}>
            {stats.typeDistribution.map((d) => (
              <span key={d.type} style={{ color: getTypeColor(d.type), fontWeight: "bold", fontSize: "0.9rem" }}>
                {getTypeIcon(d.type)} {d.type.replace("_", " ")}: {d.count} ({d.volume.toLocaleString()} CC)
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", marginBottom: "1rem", alignItems: "center" }}>
        <select value={type} onChange={(e) => { setType(e.target.value); setPage(0); }} aria-label="Filter by type">
          <option value="all">All types</option>
          {types.map((t) => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
        </select>
        <input
          type="search"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setPage(0); }}
          placeholder="Search name, wallet, hash, project"
          aria-label="Search transactions"
          style={{ flex: "1 1 220px", minWidth: 0 }}
        />
        <span style={{ color: "var(--text-muted, #666)", fontSize: "0.9rem" }}>
          {rows.length} of {all.length} transactions
        </span>
      </div>

      <div style={{ overflowX: "auto", backgroundColor: "var(--surface-card, white)", borderRadius: "8px", border: "1px solid var(--surface-card-border, #dee2e6)" }}>
        <div style={{ minWidth: "760px" }}>
          <div style={{ padding: "1rem", borderBottom: "1px solid var(--surface-card-border, #dee2e6)", backgroundColor: "var(--surface-muted, #f8f9fa)", fontWeight: "bold" }}>
            <div style={{ display: "grid", gridTemplateColumns: COLUMNS, gap: "1rem" }}>
              <span>Type</span><span>From</span><span>To</span><span>Amount</span><span>Project</span><span>Time</span>
            </div>
          </div>

          {shown.length === 0 ? (
            <div style={{ padding: "2rem", textAlign: "center", color: "var(--text-muted, #666)" }}>
              {all.length === 0 ? "No transactions recorded this semester." : "No transactions match."}
            </div>
          ) : shown.map((tx, index) => (
            <div key={`${current}-${index}`} style={{
              padding: "1rem",
              borderBottom: index < shown.length - 1 ? "1px solid var(--surface-card-border, #e9ecef)" : "none",
              backgroundColor: index % 2 === 0 ? "var(--surface-card, #ffffff)" : "var(--surface-muted, #f8f9fa)"
            }}>
              <div style={{ display: "grid", gridTemplateColumns: COLUMNS, gap: "1rem", alignItems: "center" }}>
                <span style={{ color: getTypeColor(tx.type), fontWeight: "bold", fontSize: "0.85rem" }}>
                  {getTypeIcon(tx.type)} {label(tx)}
                  {tx.offChain && <div style={{ fontWeight: "normal", fontSize: "0.75rem", color: "var(--text-muted, #6c757d)" }}>recorded by admin</div>}
                  {tx.duplicate && <div style={{ fontWeight: "normal", fontSize: "0.75rem", color: "var(--text-muted, #6c757d)" }}>duplicate (ignored)</div>}
                </span>
                <span style={{ color: "var(--text-body, #333)", overflowWrap: "anywhere" }} title={tx.fromWallet}>
                  {tx.fromName && tx.fromName !== "Unknown" ? tx.fromName : (tx.fromWallet?.slice(0, 8) + "...")}
                </span>
                <span style={{ color: "var(--text-body, #333)", overflowWrap: "anywhere" }} title={tx.toWallet}>
                  {tx.toName && tx.toName !== "Unknown" ? tx.toName : (tx.toWallet?.slice(0, 8) + "...")}
                </span>
                <span style={{ fontWeight: "bold", color: "var(--status-positive, #28a745)" }}>{tx.amount} CC</span>
                <span style={{ color: "var(--text-muted, #6c757d)", fontSize: "0.85rem", overflowWrap: "anywhere" }}>
                  {tx.projectNumber ? `P${tx.projectNumber} ${tx.projectTitle || ""}` : tx.bountyTitle || ""}
                </span>
                <span style={{ fontSize: "0.85rem", color: "var(--text-muted, #6c757d)" }}>
                  {formatDateTime(tx.timestamp)}
                  {tx.txHash && (
                    <div>
                      <a href={`https://sepolia.etherscan.io/tx/${tx.txHash}`} target="_blank" rel="noopener noreferrer" style={{ fontSize: "0.75rem" }}>
                        {tx.txHash.slice(0, 10)}...
                      </a>
                    </div>
                  )}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {pages > 1 && (
        <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: "1rem", marginTop: "1rem" }}>
          <button className="artistic-btn" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous</button>
          <span style={{ color: "var(--text-muted, #666)" }}>Page {current + 1} of {pages}</span>
          <button className="artistic-btn" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
