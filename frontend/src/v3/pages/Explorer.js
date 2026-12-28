// Explorer: every transaction in the ledger. The admin's corrections to one of
// them (recategorize, change project, mark as duplicate) also live here.
import React, { useEffect, useRef, useState } from "react";
import { AddressLink, TxLink } from "../../components/ChainLink";
import { authorizedFetch, useSession } from "../../utils/session";
import { BASE, LoadFailed, Page } from "../common";
import Dialog from "../Dialog";
import RecategorizeDialog from "../RecategorizeDialog";
import { ADMIN_WALLET } from "../Shell";

const API = { explorer: `${BASE}/explorer` };
const NO_FILTERS = { wallet: "", type: "", from: "", to: "" };
const formatDate = (date) => new Date(date).toLocaleString();
const formatAddress = (address) => `${address.slice(0, 6)}...${address.slice(-4)}`;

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

export default function Explorer() {
  const [transactions, setTransactions] = useState(null); // null until loaded
  const [stats, setStats] = useState(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0); // older answers are ignored
  const [pagination, setPagination] = useState({});
  const [currentPage, setCurrentPage] = useState(1);
  const [filters, setFilters] = useState(NO_FILTERS);
  const [selectedTransaction, setSelectedTransaction] = useState(null);
  // Admin-only dialog: { mode: "recategorize" | "undo" | "move" | "duplicate" | "unduplicate", tx }
  const [dialog, setDialog] = useState(null);
  // The connected account, read without prompting; only the admin gets controls.
  const isAdmin = useSession().wallet === ADMIN_WALLET;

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
    const request = ++latest.current;
    try {
      const params = new URLSearchParams({
        page: currentPage,
        limit: 25
      });

      if (filters.wallet) params.append('wallet', filters.wallet);
      if (filters.type) params.append('type', filters.type);
      if (filters.from) params.append('from', filters.from);
      if (filters.to) params.append('to', filters.to);

      const res = await fetch(`${API.explorer}/transactions?${params}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (request !== latest.current) return;
      setTransactions(data.transactions);
      setPagination(data.pagination);
      setFailed(false);
    } catch (err) {
      console.error("Transactions fetch error:", err);
      if (request === latest.current) setFailed(true);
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
    setFilters(NO_FILTERS);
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

  const tx = selectedTransaction;
  const person = (t, side) => {
    const wallet = t[`${side}Wallet`], name = t[`${side}Name`];
    return <AddressLink address={wallet} label={name && name !== wallet ? name : formatAddress(wallet)} />;
  };
  const tally = (n) => (stats ? (n || 0).toLocaleString() : "…");
  const filtering = Object.values(filters).some(Boolean);

  return (
    <Page title="Explorer" aside={<p>Every CritCoin transaction this semester.</p>}>
      <dl className="tallies">
        <div><dt>Transactions</dt><dd>{tally(stats?.totalTransactions)}</dd></div>
        <div><dt>CritCoin moved</dt><dd>{tally(stats?.totalVolume)}</dd></div>
        <div><dt>Transactions, last 24 hours</dt><dd>{tally(stats?.last24h?.transactions)}</dd></div>
        <div><dt>CritCoin moved, last 24 hours</dt><dd>{tally(stats?.last24h?.volume)}</dd></div>
      </dl>

      <div className="filters" role="group" aria-label="Filter transactions">
        <label className="wide"><span>Wallet address</span><input className="field" type="text" name="wallet" placeholder="0x..." autoComplete="off" spellCheck="false" value={filters.wallet} onChange={handleFilterChange} /></label>
        <label>
          <span>Type</span>
          <select className="field" name="type" value={filters.type} onChange={handleFilterChange}>
            <option value="">All types</option>
            <option value="project_tip">Invest</option>
            <option value="transfer">Transfers</option>
            <option value="forum_reward">Forum rewards</option>
            <option value="system">System</option>
            <option value="mint">Mint</option>
            <option value="burn">Burn</option>
            <option value="adminGrant">Admin grant</option>
            <option value="manualAdjustment">Manual adjustment</option>
          </select>
        </label>
        <label><span>From</span><input className="field" type="date" name="from" value={filters.from} onChange={handleFilterChange} /></label>
        <label><span>To</span><input className="field" type="date" name="to" value={filters.to} onChange={handleFilterChange} /></label>
        <button type="button" className="btn-plain" onClick={clearFilters} disabled={!filtering}>Clear filters</button>
      </div>

      {failed ? <LoadFailed what="the transactions" onRetry={() => { fetchTransactions(); fetchStats(); }} />
        : !transactions ? <p className="blank soft" role="status">Loading transactions…</p>
        : transactions.length === 0 ? (
          <div className="blank">
            {filtering ? <p>No transactions match these filters.</p>
              : <p>No transactions yet. They appear here as CritCoin is deployed to the class, invested in projects, and sent from one student to another.</p>}
            {isAdmin && process.env.NODE_ENV === "development" && !filtering && (
              <div><button type="button" className="btn" onClick={createSampleData}>Create sample data (development)</button></div>
            )}
          </div>
        ) : (
          <table className="count ledger">
            <thead><tr><th scope="col">From</th><th scope="col">To</th><th scope="col">Type</th><th scope="col">Time</th><th scope="col" className="num">CritCoin</th><th scope="col"><span className="visually-hidden">Details</span></th></tr></thead>
            <tbody>
              {transactions.map((t) => (
                <tr key={t._id} className={t.duplicate ? "ignored" : undefined}>
                  <td>{person(t, "from")}</td>
                  <td className="to">{person(t, "to")}</td>
                  <td className="kind">
                    {getTxLabel(t)}
                    {t.offChain && <span className="small soft"> Recorded by admin</span>}
                    {isAdmin && t.type === "manualAdjustment" && (
                      <button type="button" className="btn-plain small" onClick={() => setDialog({ mode: "recategorize", tx: t })}>Recategorize as investment</button>
                    )}
                  </td>
                  <td className="when small soft">{formatDate(t.timestamp)}</td>
                  <td className="num">{t.amount.toLocaleString()}</td>
                  <td className="more-cell"><button type="button" className="btn-plain" onClick={() => fetchTransactionDetails(t._id)}>Details</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

      {!failed && pagination.total > 1 && (
        <div className="row pages">
          <button type="button" className="btn" onClick={() => setCurrentPage(currentPage - 1)} disabled={!pagination.hasPrev}>Previous</button>
          <span>Page {pagination.current} of {pagination.total}</span>
          <button type="button" className="btn" onClick={() => setCurrentPage(currentPage + 1)} disabled={!pagination.hasNext}>Next</button>
        </div>
      )}

      {tx && (
        <Dialog title="Transaction" onClose={() => setSelectedTransaction(null)}>
          <p className="lead">{tx.amount.toLocaleString()} CritCoin</p>
          <dl className="facts">
            <dt>Type</dt><dd>{getTxLabel(tx)}, {tx.status}</dd>
            <dt>From</dt><dd>{tx.fromName}{tx.fromWallet !== "system" && <><br /><AddressLink address={tx.fromWallet} short={false} /></>}</dd>
            <dt>To</dt><dd>{tx.toName}{tx.toWallet !== "system" && <><br /><AddressLink address={tx.toWallet} short={false} /></>}</dd>
            <dt>Time</dt><dd>{formatDate(tx.timestamp)}</dd>
            {tx.description && <><dt>Description</dt><dd>{formatDescription(tx.description)}</dd></>}
            <dt>On the blockchain</dt>
            <dd>{tx.offChain ? "Recorded by admin (no on-chain transaction)" : <TxLink hash={tx.txHash} fabricated={tx.hashFabricated} short={false} />}</dd>
            <dt>Record</dt><dd className="small soft">{tx._id}</dd>
          </dl>

          {isAdmin && tx.recategorized && (
            <div className="preview">
              <p><strong>Recategorized</strong> from {tx.recategorized.fromType} on {formatDate(tx.recategorized.at)}</p>
              {(tx.recategorized.originalIds || []).map((id, i) => <p key={id} className="small">{id}, {tx.recategorized.originalNotes?.[i]}</p>)}
              <div><button type="button" className="btn" onClick={() => setDialog({ mode: "undo", tx })}>Undo recategorization</button></div>
            </div>
          )}
          {isAdmin && tx.projectMoves?.length > 0 && (
            <div className="preview">
              <p><strong>Project changed</strong></p>
              {tx.projectMoves.map((m, i) => (
                <p key={i} className="small">Project {m.fromProjectNumber} “{m.fromTitle}” → Project {m.toProjectNumber} “{m.toTitle}” on {formatDate(m.at)}</p>
              ))}
            </div>
          )}
          {isAdmin && tx.duplicate && (
            <div className="preview">
              <p><strong>Duplicate (ignored)</strong>, marked {formatDate(tx.duplicateAudit?.at)}</p>
              <p>
                Not counted in balances, the project total, the leaderboard or stats.
                {(tx.duplicateAudit?.removedAdjustments || []).length > 0 &&
                  ` Removed ${tx.duplicateAudit.removedAdjustments.length} correction adjustment(s).`}
              </p>
              <div><button type="button" className="btn" onClick={() => setDialog({ mode: "unduplicate", tx })}>Undo duplicate</button></div>
            </div>
          )}

          <div className="row dialog-end">
            {isAdmin && tx.type === "project_tip" && !tx.offChain && tx.txHash && !tx.duplicate && (
              <button type="button" className="btn" onClick={() => setDialog({ mode: "duplicate", tx })}>Mark as duplicate</button>
            )}
            {isAdmin && tx.type === "project_tip" && !tx.duplicate && (
              <button type="button" className="btn" onClick={() => setDialog({ mode: "move", tx })}>Change project</button>
            )}
            {isAdmin && tx.type === "manualAdjustment" && (
              <button type="button" className="btn" onClick={() => setDialog({ mode: "recategorize", tx })}>Recategorize as investment</button>
            )}
            <button type="button" className="btn" onClick={() => setSelectedTransaction(null)}>Close</button>
          </div>
        </Dialog>
      )}

      {isAdmin && dialog && <RecategorizeDialog mode={dialog.mode} tx={dialog.tx} onClose={() => setDialog(null)} onDone={afterDialog} />}
    </Page>
  );
}
