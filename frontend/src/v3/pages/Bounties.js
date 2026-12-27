// Bounties: tasks from the instructor, and what each one pays.
import React, { useEffect, useState } from "react";
import useAccount from "../account";
import { BASE, Connect, LoadFailed, Page, Who } from "../common";
import { TxLink } from "../../components/ChainLink";

const day = (date) => new Date(date).toLocaleDateString();

export default function Bounties() {
  const { wallet, profile, balance, ready, connect } = useAccount();
  const [bounties, setBounties] = useState(null); // null while loading
  const [failed, setFailed] = useState(false);

  const load = async () => {
    setFailed(false);
    try {
      const res = await fetch(`${BASE}/admin/public/bounties`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setBounties(await res.json());
    } catch (err) {
      console.error("Bounties fetch error:", err);
      setFailed(true);
    }
  };
  useEffect(() => {
    if (window.ethereum) connect();
    load();
  }, []);

  return (
    <Page title="Bounties" aside={wallet && <Who wallet={wallet} name={profile?.name} balance={balance} />}>
      {!wallet && <Connect onConnect={connect}>Connect your wallet to view your profile and participate in bounties.</Connect>}
      {wallet && ready && !profile && (
        <p className="blank"><span><a href="/profiles">Create a profile</a> to participate in bounties.</span></p>
      )}

      {failed ? <LoadFailed what="the bounties" onRetry={load} /> : (
        <section className="round">
          <h2 className="numbered">{bounties ? `${bounties.length} active ${bounties.length === 1 ? "bounty" : "bounties"}` : "Loading bounties…"}</h2>
          {bounties?.length > 0 && wallet && profile && <p className="after">Contact your instructor when you complete one to claim the reward.</p>}
          {bounties?.length === 0 && <p className="blank">Check back later for new bounties from your instructor.</p>}
          {bounties?.length > 0 && (
            <ul className="lines">
              {bounties.map((b) => (
                <li key={b._id} className="bounty">
                  <div>
                    <h3 className="item">{b.title}</h3>
                    <p className="small soft">Created {day(b.createdAt)}{b.status !== "active" && ` · ${b.status}`}</p>
                    <p className="prose">{b.description}</p>
                    {b.payouts?.length > 0 && (
                      <div className="paid">
                        <p className="small soft">Paid out</p>
                        <ul>
                          {b.payouts.map((p, i) => (
                            <li key={p.txHash || i}><span>{p.name}</span> <span><strong>{p.amount.toLocaleString()}</strong> CritCoin, <TxLink hash={p.txHash} /></span></li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {b.completedBy && <p><strong>Completed by {b.completedBy}</strong>{b.completedAt && ` on ${day(b.completedAt)}`}</p>}
                  </div>
                  <p className="value"><b>{b.reward.toLocaleString()}</b><span>CritCoin reward</span></p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="round">
        <h2 className="section">How bounties work</h2>
        <ol className="steps">
          <li>Your instructor creates a bounty: a special task with a reward.</li>
          <li>Complete the task it describes. You need a profile to participate.</li>
          <li>Contact your instructor to verify it and claim your CritCoin.</li>
        </ol>
      </section>
    </Page>
  );
}
