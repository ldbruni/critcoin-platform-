// src/pages/Explorer.js
import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AddressLink, TxLink } from "../components/ChainLink";
import RecategorizeDialog from "../components/RecategorizeDialog";
import { authorizedFetch } from "../utils/session";

const ADMIN_WALLET = process.env.REACT_APP_ADMIN_WALLET?.toLowerCase() || "0xc69c361d300aeaad0aee95bd1c753e62298f92e9";

const API = {
  explorer: process.env.REACT_APP_API_URL ? `${process.env.REACT_APP_API_URL}/api/explorer` : "http://localhost:3001/api/explorer",
  profiles: process.env.REACT_APP_API_URL ? `${process.env.REACT_APP_API_URL}/api/profiles` : "http://localhost:3001/api/profiles"
};

export default function Explorer() {
  const [transactions, setTransactions] = useState([]);
  const [stats, setStats] = useState({});
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({});
  const [currentPage, setCurrentPage] = useState(1);
  const [filters, setFilters] = useState({
    wallet: "",
    type: "",
    from: "",
    to: ""
  });
  const [selectedTransaction, setSelectedTransaction] = useState(null);
  // Admin-only dialog: { mode: "recategorize" | "undo" | "move" | "duplicate" | "unduplicate", tx }
  const [dialog, setDialog] = useState(null);
  const [connectedWallet, setConnectedWallet] = useState(null);
  const isAdmin = connectedWallet === ADMIN_WALLET;

  // Read the connected account without prompting; only the admin gets controls.
  useEffect(() => {
    if (!window.ethereum) return;
    const update = (accounts) => setConnectedWallet(accounts?.[0]?.toLowerCase() || null);
    window.ethereum.request({ method: "eth_accounts" }).then(update).catch(() => {});
    window.ethereum.on?.("accountsChanged", update);
    return () => window.ethereum.removeListener?.("accountsChanged", update);
  }, []);

  const afterDialog = () => {
    setDialog(null);
    setSelectedTransaction(null);
    fetchTransactions();
    fetchStats();
  };

  useEffect(() => {
    fetchTransactions();
    fetchStats();
  }, [currentPage]);

  useEffect(() => {
    setCurrentPage(1);
    fetchTransactions();
  }, [filters]);

  const fetchTransactions = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: currentPage,
        limit: 25
      });

      if (filters.wallet) params.append('wallet', filters.wallet);
      if (filters.type) params.append('type', filters.type);
      if (filters.from) params.append('from', filters.from);
      if (filters.to) params.append('to', filters.to);

      console.log("Fetching transactions from:", `${API.explorer}/transactions?${params}`);
      const res = await fetch(`${API.explorer}/transactions?${params}`);
      if (res.ok) {
        const data = await res.json();
        console.log("Transaction data received:", data);
        setTransactions(data.transactions);
        setPagination(data.pagination);
      } else {
        console.error("Failed to fetch transactions, status:", res.status);
        const errorText = await res.text();
        console.error("Error response:", errorText);
      }
    } catch (err) {
      console.error("Network error fetching transactions:", err);
    } finally {
      setLoading(false);
    }
  };

  const fetchStats = async () => {
    try {
      const res = await fetch(`${API.explorer}/stats`);
      if (res.ok) {
        const data = await res.json();
        setStats(data);
      }
    } catch (err) {
      console.error("Error fetching stats:", err);
    }
  };

  const fetchTransactionDetails = async (txId) => {
    try {
      const res = await fetch(`${API.explorer}/transaction/${txId}`);
      if (res.ok) {
        const data = await res.json();
        setSelectedTransaction(data);
      }
    } catch (err) {
      console.error("Error fetching transaction details:", err);
    }
  };

  const handleFilterChange = (e) => {
    const { name, value } = e.target;
    setFilters(prev => ({ ...prev, [name]: value }));
  };

  const clearFilters = () => {
    setFilters({
      wallet: "",
      type: "",
      from: "",
      to: ""
    });
  };

  const createSampleData = async () => {
    try {
      const res = await authorizedFetch(`${API.explorer}/sample-data`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      
      if (res.ok) {
        const data = await res.json();
        alert(data.message);
        // Refresh the data
        fetchTransactions();
        fetchStats();
      } else {
        const error = await res.text();
        alert(`Error: ${error}`);
      }
    } catch (err) {
      console.error("Error creating sample data:", err);
      alert("Error creating sample data. Check console for details.");
    }
  };

  const formatDate = (dateString) => {
    return new Date(dateString).toLocaleString();
  };

  const formatAddress = (address) => {
    return `${address.slice(0, 6)}...${address.slice(-4)}`;
  };

  const getTypeColor = (type) => {
    const colors = {
      'project_tip': 'var(--status-positive)',
      'transfer': 'var(--primary-blue)',
      'forum_reward': 'var(--status-warning)',
      'system': 'var(--text-muted)',
      'mint': 'var(--primary-blue-lighter)',
      'burn': 'var(--status-negative)'
    };
    return colors[type] || 'var(--text-muted)';
  };

  // Map a stored transaction `type` to its human-readable display label. Stored
  // values are never renamed — archived semesters and existing rows keep
  // `project_tip` (and legacy `tip`); the "invest" wording is applied only
  // here at render time.
  const getTypeLabel = (type) => {
    const labels = {
      'project_tip': 'Invest',
      'tip': 'Invest', // legacy stored value from archived semesters
      'transfer': 'Transfer',
      'forum_reward': 'Forum reward',
      'system': 'System',
      'mint': 'Mint',
      'burn': 'Burn',
      'adminGrant': 'Admin grant',
      'manualAdjustment': 'Manual adjustment'
    };
    return labels[type] || type.replace(/_/g, ' ');
  };

  // An adminGrant the admin tagged as a bounty payout. Still a grant: balance
  // only, never an investment.
  // A duplicate the admin marked stays listed (the transfer happened on chain) but counts nowhere.
  const getTxLabel = (tx) =>
    tx.duplicate ? 'Duplicate (ignored)'
      : tx.type === 'adminGrant' && tx.category === 'bountyPayout' ? 'Bounty payout' : getTypeLabel(tx.type);

  // The tip flow stores descriptions like "Tip for project: <title>". Rename only
  // the generated prefix at render time — the project title is left untouched so a
  // title that itself contains "tip" is never mangled, and stored data is unchanged.
  const formatDescription = (description) =>
    (description || '').replace(/^Tip for project:/, 'Investment in project:');

  // Shared column template for the transaction table's header and rows so the two
  // grids always stay aligned. Human-readable columns (Type, Amount, Time) get
  // enough room to show their values in full; the per-column min widths give the
  // grid an intrinsic width (~TX_TABLE_MIN_WIDTH) that scrolls horizontally on
  // narrow screens instead of crushing or clipping the cells. See Change 3.
  const TX_GRID_COLUMNS =
    "minmax(150px, 0.9fr) minmax(150px, 1.2fr) minmax(150px, 1.2fr) 100px minmax(160px, 1fr) 70px";
  const TX_TABLE_MIN_WIDTH = "870px";

  return (
    <div className="artistic-container" style={{ padding: "2rem", maxWidth: "1400px", margin: "0 auto" }}>
      <div className="v2-masthead">
        <div className="v2-kicker">CritCoin · Explorer</div>
        <h1 className="gothic-title gothic-text">CritCoin Explorer</h1>
      </div>

      {/* Statistics Dashboard */}
      <div style={{ 
        display: "grid", 
        gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", 
        gap: "1rem", 
        marginBottom: "2rem" 
      }}>
        <div style={{ 
          backgroundColor: "var(--surface-muted)", 
          padding: "1rem", 
          borderRadius: "8px", 
          border: "1px solid var(--surface-card-border)" 
        }}>
          <h4>Total Transactions</h4>
          <p style={{ fontSize: "1.5rem", margin: 0, fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color: "var(--primary-blue)" }}>
            {stats.totalTransactions?.toLocaleString() || 0}
          </p>
        </div>
        
        <div style={{ 
          backgroundColor: "var(--surface-muted)", 
          padding: "1rem", 
          borderRadius: "8px", 
          border: "1px solid var(--surface-card-border)" 
        }}>
          <h4>Total Volume</h4>
          <p style={{ fontSize: "1.5rem", margin: 0, fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color: "var(--status-positive)" }}>
            {stats.totalVolume?.toLocaleString() || 0} CC
          </p>
        </div>
        
        <div style={{ 
          backgroundColor: "var(--surface-muted)", 
          padding: "1rem", 
          borderRadius: "8px", 
          border: "1px solid var(--surface-card-border)" 
        }}>
          <h4>24h Transactions</h4>
          <p style={{ fontSize: "1.5rem", margin: 0, fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color: "var(--status-warning)" }}>
            {stats.last24h?.transactions || 0}
          </p>
        </div>
        
        <div style={{ 
          backgroundColor: "var(--surface-muted)", 
          padding: "1rem", 
          borderRadius: "8px", 
          border: "1px solid var(--surface-card-border)" 
        }}>
          <h4>24h Volume</h4>
          <p style={{ fontSize: "1.5rem", margin: 0, fontFamily: "var(--font-mono)", fontVariantNumeric: "tabular-nums", color: "var(--status-negative)" }}>
            {stats.last24h?.volume || 0} CC
          </p>
        </div>
      </div>

      {/* Filters */}
      <div style={{ 
        backgroundColor: "var(--surface-muted)", 
        padding: "1rem", 
        borderRadius: "8px", 
        marginBottom: "2rem",
        border: "1px solid var(--surface-card-border)"
      }}>
        <h4>Filters</h4>
        <div style={{ 
          display: "grid", 
          gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", 
          gap: "1rem" 
        }}>
          <input
            type="text"
            name="wallet"
            placeholder="Wallet Address"
            value={filters.wallet}
            onChange={handleFilterChange}
            style={{ padding: "0.5rem", background: "var(--panel-2)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: "2px" }}
          />
          
          <select
            name="type"
            value={filters.type}
            onChange={handleFilterChange}
            style={{ padding: "0.5rem", background: "var(--panel-2)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: "2px" }}
          >
            <option value="">All Types</option>
            <option value="project_tip">Invest</option>
            <option value="transfer">Transfers</option>
            <option value="forum_reward">Forum Rewards</option>
            <option value="system">System</option>
            <option value="mint">Mint</option>
            <option value="burn">Burn</option>
            <option value="adminGrant">Admin Grant</option>
            <option value="manualAdjustment">Manual Adjustment</option>
          </select>
          
          <input
            type="date"
            name="from"
            value={filters.from}
            onChange={handleFilterChange}
            style={{ padding: "0.5rem", background: "var(--panel-2)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: "2px" }}
          />
          
          <input
            type="date"
            name="to"
            value={filters.to}
            onChange={handleFilterChange}
            style={{ padding: "0.5rem", background: "var(--panel-2)", color: "var(--text)", border: "1px solid var(--line)", borderRadius: "2px" }}
          />
        </div>
        
        <button 
          onClick={clearFilters}
          style={{
            marginTop: "1rem",
            padding: "0.5rem 1rem",
            backgroundColor: "var(--text-muted)",
            color: "white",
            border: "none",
            borderRadius: "4px",
            cursor: "pointer"
          }}
        >
          Clear Filters
        </button>
      </div>

      {/* Transaction List — scrolls horizontally as one unit on narrow screens so
          the header and rows stay aligned and no cell is silently clipped. */}
      <div className="explorer-table" style={{ backgroundColor: "var(--surface-card)", borderRadius: "8px", border: "1px solid var(--surface-card-border)", overflowX: "auto" }}>
       <div style={{ minWidth: TX_TABLE_MIN_WIDTH }}>
        <div style={{
          padding: "1rem",
          borderBottom: "1px solid var(--surface-card-border)",
          backgroundColor: "var(--surface-muted)",
          fontWeight: "bold"
        }}>
          <div style={{ display: "grid", gridTemplateColumns: TX_GRID_COLUMNS, gap: "1rem" }}>
            <span>Type</span>
            <span>From</span>
            <span>To</span>
            <span>Amount</span>
            <span>Time</span>
            <span>Details</span>
          </div>
        </div>

        {loading ? (
          <div style={{ padding: "2rem", textAlign: "center" }}>Loading transactions...</div>
        ) : transactions.length === 0 ? (
          <div style={{ padding: "2rem", textAlign: "center" }}>
            <div style={{ marginBottom: "1rem" }}>
              <h3>No transactions found</h3>
              <p>The explorer will show data when:</p>
              <ul style={{ textAlign: "left", display: "inline-block" }}>
                <li>Students invest in projects</li>
                <li>Admin deploys CritCoin</li>
                <li>Users transfer CritCoin to each other</li>
                <li>Forum rewards are distributed</li>
              </ul>
            </div>
            <button
              onClick={createSampleData}
              style={{
                padding: "0.75rem 1.5rem",
                backgroundColor: "var(--primary-blue)",
                color: "white",
                border: "none",
                borderRadius: "4px",
                cursor: "pointer",
                fontSize: "1rem"
              }}
            >
              Create Sample Data (Development)
            </button>
          </div>
        ) : (
          transactions.map((tx, index) => (
            <div 
              key={tx._id}
              style={{ 
                padding: "1rem", 
                borderBottom: index < transactions.length - 1 ? "1px solid var(--surface-card-border)" : "none",
                backgroundColor: index % 2 === 0 ? "var(--surface-card)" : "var(--surface-muted)"
              }}
            >
              <div style={{ display: "grid", gridTemplateColumns: TX_GRID_COLUMNS, gap: "1rem", alignItems: "center" }}>
                <span style={{ 
                  color: getTypeColor(tx.type),
                  fontWeight: "bold"
                }}>
                  {getTxLabel(tx)}
                  {tx.offChain && (
                    <div style={{ fontWeight: "normal", fontSize: "0.75rem", color: "var(--text-muted)" }}>Recorded by admin</div>
                  )}
                  {isAdmin && tx.type === 'manualAdjustment' && (
                    <button
                      onClick={() => setDialog({ mode: "recategorize", tx })}
                      style={{ display: "block", marginTop: "0.25rem", padding: "0.15rem 0.4rem", fontSize: "0.7rem", fontWeight: "normal", background: "none", color: "var(--primary-blue)", border: "1px solid var(--primary-blue)", borderRadius: "3px", cursor: "pointer" }}
                    >
                      Recategorize as investment
                    </button>
                  )}
                </span>
                
                <div style={{ display: "flex", alignItems: "center", minWidth: 0 }}>
                  {tx.fromPhoto && (
                    <img
                      src={`${API.profiles}/photo/${tx.fromPhoto}`}
                      alt="Profile"
                      style={{
                        width: "20px",
                        height: "20px",
                        borderRadius: "50%",
                        marginRight: "0.5rem"
                      }}
                    />
                  )}
                  <AddressLink
                    address={tx.fromWallet}
                    label={tx.fromName && tx.fromName !== tx.fromWallet ? tx.fromName : formatAddress(tx.fromWallet)}
                  />
                </div>
                
                <div style={{ display: "flex", alignItems: "center", minWidth: 0 }}>
                  {tx.toPhoto && (
                    <img
                      src={`${API.profiles}/photo/${tx.toPhoto}`}
                      alt="Profile"
                      style={{
                        width: "20px",
                        height: "20px",
                        borderRadius: "50%",
                        marginRight: "0.5rem"
                      }}
                    />
                  )}
                  <AddressLink
                    address={tx.toWallet}
                    label={tx.toName && tx.toName !== tx.toWallet ? tx.toName : formatAddress(tx.toWallet)}
                  />
                </div>
                
                <span style={{ fontWeight: "bold", color: "var(--status-positive)" }}>
                  {tx.amount} CC
                </span>
                
                <span style={{ fontSize: "0.9rem", color: "var(--text-muted)" }}>
                  {formatDate(tx.timestamp)}
                </span>
                
                <button
                  onClick={() => fetchTransactionDetails(tx._id)}
                  style={{
                    padding: "0.25rem 0.5rem",
                    backgroundColor: "var(--primary-blue)",
                    color: "white",
                    border: "none",
                    borderRadius: "4px",
                    cursor: "pointer",
                    fontSize: "0.8rem"
                  }}
                >
                  View
                </button>
              </div>
            </div>
          ))
        )}
       </div>
      </div>

      {/* Pagination */}
      {pagination.total > 1 && (
        <div style={{ 
          display: "flex", 
          justifyContent: "center", 
          alignItems: "center", 
          gap: "1rem", 
          marginTop: "2rem" 
        }}>
          <button
            onClick={() => setCurrentPage(currentPage - 1)}
            disabled={!pagination.hasPrev}
            style={{
              padding: "0.5rem 1rem",
              backgroundColor: pagination.hasPrev ? "var(--primary-blue)" : "var(--text-muted)",
              color: "white",
              border: "none",
              borderRadius: "4px",
              cursor: pagination.hasPrev ? "pointer" : "not-allowed"
            }}
          >
            Previous
          </button>
          
          <span>Page {pagination.current} of {pagination.total}</span>
          
          <button
            onClick={() => setCurrentPage(currentPage + 1)}
            disabled={!pagination.hasNext}
            style={{
              padding: "0.5rem 1rem",
              backgroundColor: pagination.hasNext ? "var(--primary-blue)" : "var(--text-muted)",
              color: "white",
              border: "none",
              borderRadius: "4px",
              cursor: pagination.hasNext ? "pointer" : "not-allowed"
            }}
          >
            Next
          </button>
        </div>
      )}

      {/* Transaction Details Modal */}
      {selectedTransaction && (
        <div style={{
          position: "fixed",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "rgba(0,0,0,0.5)",
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          zIndex: 1000
        }}>
          <div style={{
            backgroundColor: "var(--surface-card)",
            padding: "2rem",
            borderRadius: "8px",
            maxWidth: "600px",
            width: "90%",
            maxHeight: "80vh",
            overflow: "auto"
          }}>
            <h3>Transaction Details</h3>
            <div style={{ marginBottom: "1rem" }}>
              <strong>Transaction ID:</strong><br />
              <code style={{ fontSize: "0.9rem", backgroundColor: "var(--surface-muted)", padding: "0.25rem", wordBreak: "break-all" }}>
                {selectedTransaction._id}
              </code>
            </div>
            
            <div style={{ marginBottom: "1rem" }}>
              <strong>Transaction Hash:</strong><br />
              <span style={{ fontSize: "0.9rem", wordBreak: "break-all", overflowWrap: "anywhere" }}>
                {selectedTransaction.offChain ? (
                  <span style={{ opacity: 0.65, fontStyle: "italic" }}>Recorded by admin (no on-chain transaction)</span>
                ) : (
                  <TxLink
                    hash={selectedTransaction.txHash}
                    fabricated={selectedTransaction.hashFabricated}
                    short={false}
                  />
                )}
              </span>
            </div>
            
            <div style={{ marginBottom: "1rem" }}>
              <strong>Type:</strong> 
              <span style={{ 
                color: getTypeColor(selectedTransaction.type),
                marginLeft: "0.5rem",
                fontWeight: "bold"
              }}>
                {getTxLabel(selectedTransaction)}
              </span>
            </div>
            
            <div style={{ marginBottom: "1rem" }}>
              <strong>From:</strong> {selectedTransaction.fromName}<br />
              <span style={{ fontSize: "0.8rem", wordBreak: "break-all", overflowWrap: "anywhere" }}>
                <AddressLink address={selectedTransaction.fromWallet} short={false} />
              </span>
            </div>

            <div style={{ marginBottom: "1rem" }}>
              <strong>To:</strong> {selectedTransaction.toName}<br />
              <span style={{ fontSize: "0.8rem", wordBreak: "break-all", overflowWrap: "anywhere" }}>
                <AddressLink address={selectedTransaction.toWallet} short={false} />
              </span>
            </div>
            
            <div style={{ marginBottom: "1rem" }}>
              <strong>Amount:</strong> 
              <span style={{ fontSize: "1.2rem", color: "var(--status-positive)", marginLeft: "0.5rem" }}>
                {selectedTransaction.amount} CritCoin
              </span>
            </div>
            
            <div style={{ marginBottom: "1rem" }}>
              <strong>Timestamp:</strong> {formatDate(selectedTransaction.timestamp)}
            </div>
            
            {selectedTransaction.description && (
              <div style={{ marginBottom: "1rem" }}>
                <strong>Description:</strong> {formatDescription(selectedTransaction.description)}
              </div>
            )}
            
            <div style={{ marginBottom: "1rem" }}>
              <strong>Status:</strong> 
              <span style={{ 
                color: selectedTransaction.status === 'completed' ? 'var(--status-positive)' : 'var(--status-warning)',
                marginLeft: "0.5rem",
                fontWeight: "bold"
              }}>
                {selectedTransaction.status}
              </span>
            </div>
            
            {isAdmin && selectedTransaction.recategorized && (
              <div style={{ marginBottom: "1rem", padding: "0.75rem", background: "var(--surface-muted)", border: "1px solid var(--surface-card-border)", borderRadius: "6px", fontSize: "0.9rem" }}>
                <strong>Recategorized</strong> from {selectedTransaction.recategorized.fromType} on{" "}
                {formatDate(selectedTransaction.recategorized.at)}
                {(selectedTransaction.recategorized.originalIds || []).map((id, i) => (
                  <div key={id} style={{ fontSize: "0.8rem", marginTop: "0.25rem" }}>
                    <code>{id}</code> · {selectedTransaction.recategorized.originalNotes?.[i]}
                  </div>
                ))}
                <button
                  onClick={() => setDialog({ mode: "undo", tx: selectedTransaction })}
                  style={{ marginTop: "0.5rem", padding: "0.35rem 0.75rem", backgroundColor: "var(--status-negative)", color: "white", border: "none", borderRadius: "4px", cursor: "pointer" }}
                >
                  Undo recategorization
                </button>
              </div>
            )}

            {isAdmin && selectedTransaction.projectMoves?.length > 0 && (
              <div style={{ marginBottom: "1rem", padding: "0.75rem", background: "var(--surface-muted)", border: "1px solid var(--surface-card-border)", borderRadius: "6px", fontSize: "0.9rem" }}>
                <strong>Project changed</strong>
                {selectedTransaction.projectMoves.map((m, i) => (
                  <div key={i} style={{ fontSize: "0.85rem", marginTop: "0.25rem" }}>
                    Project {m.fromProjectNumber} “{m.fromTitle}” → Project {m.toProjectNumber} “{m.toTitle}” on {formatDate(m.at)}
                  </div>
                ))}
              </div>
            )}

            {isAdmin && selectedTransaction.duplicate && (
              <div style={{ marginBottom: "1rem", padding: "0.75rem", background: "var(--surface-muted)", border: "1px solid var(--surface-card-border)", borderRadius: "6px", fontSize: "0.9rem" }}>
                <strong>Duplicate (ignored)</strong> · marked {formatDate(selectedTransaction.duplicateAudit?.at)}
                <div style={{ fontSize: "0.8rem", marginTop: "0.25rem" }}>
                  Not counted in balances, the project total, the leaderboard or stats.
                  {(selectedTransaction.duplicateAudit?.removedAdjustments || []).length > 0 &&
                    ` Removed ${selectedTransaction.duplicateAudit.removedAdjustments.length} correction adjustment(s).`}
                </div>
                <button
                  onClick={() => setDialog({ mode: "unduplicate", tx: selectedTransaction })}
                  style={{ marginTop: "0.5rem", padding: "0.35rem 0.75rem", backgroundColor: "var(--status-negative)", color: "white", border: "none", borderRadius: "4px", cursor: "pointer" }}
                >
                  Undo duplicate
                </button>
              </div>
            )}

            {isAdmin && selectedTransaction.type === 'project_tip' && !selectedTransaction.offChain && selectedTransaction.txHash && !selectedTransaction.duplicate && (
              <button
                onClick={() => setDialog({ mode: "duplicate", tx: selectedTransaction })}
                style={{ marginRight: "0.5rem", padding: "0.5rem 1rem", backgroundColor: "var(--status-negative)", color: "white", border: "none", borderRadius: "4px", cursor: "pointer" }}
              >
                Mark as duplicate
              </button>
            )}

            {isAdmin && selectedTransaction.type === 'project_tip' && !selectedTransaction.duplicate && (
              <button
                onClick={() => setDialog({ mode: "move", tx: selectedTransaction })}
                style={{ marginRight: "0.5rem", padding: "0.5rem 1rem", backgroundColor: "var(--primary-blue)", color: "white", border: "none", borderRadius: "4px", cursor: "pointer" }}
              >
                Change project
              </button>
            )}

            {isAdmin && selectedTransaction.type === 'manualAdjustment' && (
              <button
                onClick={() => setDialog({ mode: "recategorize", tx: selectedTransaction })}
                style={{ marginRight: "0.5rem", padding: "0.5rem 1rem", backgroundColor: "var(--primary-blue)", color: "white", border: "none", borderRadius: "4px", cursor: "pointer" }}
              >
                Recategorize as investment
              </button>
            )}

            <button
              onClick={() => setSelectedTransaction(null)}
              style={{
                padding: "0.5rem 1rem",
                backgroundColor: "var(--text-muted)",
                color: "white",
                border: "none",
                borderRadius: "4px",
                cursor: "pointer"
              }}
            >
              Close
            </button>
          </div>
        </div>
      )}

      {isAdmin && dialog && (
        <RecategorizeDialog
          mode={dialog.mode}
          tx={dialog.tx}
          onClose={() => setDialog(null)}
          onDone={afterDialog}
        />
      )}
    </div>
  );
}