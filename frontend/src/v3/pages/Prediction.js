// Prediction: who will earn the most in each project. One final pick each.
import React, { useEffect, useState } from "react";
import useAccount from "../account";
import { ADMIN_WALLET } from "../Shell";
import { BASE, Connect, Face, LoadFailed, NeedsProfile, Page, Who } from "../common";
import { authorizedFetch, quietFetch, sessionHeaders, SignInStopped, useSession } from "../../utils/session";

const API = `${BASE}/predictions`;
const PROJECTS = [2, 3, 4, 5];
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

function Round({ project, enabled, mine, predictions, profiles, account, onSubmitted }) {
  const [pick, setPick] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { wallet, profile, profileState } = account;

  const submit = async (e) => {
    e.preventDefault();
    if (!wallet || !profile) {
      alert("Please connect wallet and ensure you have a profile");
      return;
    }
    if (!pick) {
      alert("Please select a profile to predict");
      return;
    }
    const name = profiles.find((p) => same(p.wallet, pick))?.name || pick;
    if (!window.confirm(
      `Are you sure you want to predict ${name} for Project ${project}?\n\n` +
      `WARNING: This prediction CANNOT be changed once submitted!`
    )) return;

    setSubmitting(true);
    try {
      const res = await authorizedFetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ predictorWallet: wallet, predictedWallet: pick, projectNumber: project })
      });
      if (res.ok) {
        onSubmitted(await res.json());
        setPick("");
      } else {
        const error = await res.json();
        alert("Failed to submit: " + (error.error || "Unknown error"));
      }
    } catch (err) {
      if (err instanceof SignInStopped) return; // the sign-in bar says why
      console.error("Prediction submission error:", err);
      alert("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const received = {};
  predictions.forEach((p) => { const key = p.predictedWallet.toLowerCase(); received[key] = (received[key] || 0) + 1; });

  return (
    <section className="round">
      <div className="ask-row">
        <div>
          <h2 className="numbered">Project {project}</h2>
          <p className="after">Who will earn the most CritCoin in Project {project}?</p>
        </div>
        <p className="value"><b>1,000</b><span>CritCoin if you're right</span></p>
      </div>

      <div className="pick">
        {!enabled && <p><strong>Predictions are currently closed</strong></p>}
        {wallet && profileState === "ready" && !profile ? (
          <p><a href="/profiles">Create a profile</a> to make predictions.</p>
        ) : mine ? (
          <div className="maker picked">
            <Face src={mine.predictedPhoto} name={mine.predictedName} size={56} />
            <div>
              <p className="small soft">Your prediction is locked in</p>
              <p className="item">{mine.predictedName}</p>
              <p className="small soft">Predicted on {new Date(mine.createdAt).toLocaleDateString()}</p>
            </div>
          </div>
        ) : wallet && same(wallet, ADMIN_WALLET) ? <p className="soft">Students predict here. As the instructor you don't.</p>
        : wallet && profile && enabled && (
          <form onSubmit={submit}>
            <label>
              <span>Your prediction</span>
              <select className="field" value={pick} onChange={(e) => setPick(e.target.value)} required>
                <option value="">Choose who will earn the most CritCoin</option>
                {profiles.map((p) => <option key={p.wallet} value={p.wallet}>{p.name} ({p.wallet.slice(0, 8)}...)</option>)}
              </select>
            </label>
            <div className="row">
              <button type="submit" className="btn" disabled={submitting || !pick}>{submitting ? "Submitting…" : "Submit Prediction (Final!)"}</button>
              <p>Once submitted, your prediction can't be changed.</p>
            </div>
          </form>
        )}
      </div>

      {profiles.length > 0 && (
        <table className="count guesses">
          <caption>{predictions.length} of {profiles.length} submitted</caption>
          <thead><tr><th scope="col">Student</th><th scope="col">Predicts</th><th scope="col">Picked by</th></tr></thead>
          <tbody>
            {profiles.map((p) => {
              const votes = received[p.wallet.toLowerCase()] || 0;
              const guess = predictions.find((g) => same(g.predictorWallet, p.wallet));
              return (
                <tr key={p._id}>
                  <td><span className="maker"><Face src={p.photo} name={p.name} size={36} /><span><strong>{p.name}</strong><span className="small soft sign">{p.starSign}</span></span></span></td>
                  <td>{guess ? guess.predictedName : <span className="soft">{enabled ? "No prediction yet" : "No prediction"}</span>}</td>
                  <td className="votes" aria-label={`${votes} prediction${votes === 1 ? "" : "s"} received`}><span>{votes}</span><i style={{ width: votes * 12 }} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function Prediction() {
  const account = useAccount();
  const { wallet, profileState, connect } = account;
  const [data, setData] = useState(null); // { profiles, predictions, enabled } once loaded
  const [mine, setMine] = useState({}); // keyed by project number
  const [failed, setFailed] = useState(false);

  const token = useSession().session?.token;
  useEffect(() => { load(); }, [token]);
  useEffect(() => { if (wallet && token) loadMine(); }, [wallet, token]);

  const load = async () => {
    setFailed(false);
    try {
      const [profilesRes, settingsRes, ...rounds] = await Promise.all([
        fetch(`${BASE}/profiles`),
        fetch(`${API}/settings`, { headers: sessionHeaders() }),
        ...PROJECTS.map((p) => fetch(`${API}?project=${p}`, { headers: sessionHeaders() }))
      ]);
      const bad = [profilesRes, settingsRes, ...rounds].find((r) => !r.ok);
      if (bad) throw new Error(`HTTP ${bad.status}`); // never shown as "nobody has predicted"
      const [profiles, settings, ...lists] = await Promise.all([profilesRes, settingsRes, ...rounds].map((r) => r.json()));
      setData({
        // The students. The instructor neither predicts nor can be picked.
        profiles: profiles.filter((p) => !same(p.wallet, ADMIN_WALLET)),
        predictions: Object.fromEntries(PROJECTS.map((p, i) => [p, lists[i].filter((g) => !same(g.predictorWallet, ADMIN_WALLET))])),
        enabled: Object.fromEntries(PROJECTS.map((p) => [p, settings[`predictionEnabled${p}`] !== false]))
      });
    } catch (err) {
      console.error("Error fetching predictions:", err);
      setFailed(true);
    }
  };

  const loadMine = async () => {
    try {
      const results = await Promise.all(PROJECTS.map((p) => quietFetch(`${API}/mine?project=${p}`).then((r) => r?.json())));
      setMine(Object.fromEntries(PROJECTS.map((p, i) => [p, results[i]?.hasPrediction ? results[i].prediction : null])));
    } catch (err) {
      console.error("Error checking predictions:", err);
    }
  };

  return (
    <Page title="Prediction" aside={wallet && <Who account={account} />}>
      {!wallet && <Connect onConnect={connect}>Connect your wallet to make predictions and see your picks.</Connect>}
      {wallet && profileState === "failed" && <NeedsProfile account={account} />}
      {failed ? <LoadFailed what="the predictions" onRetry={load} />
        : !data ? <p className="blank" role="status">Loading predictions…</p>
        : PROJECTS.map((p) => (
          <Round
            key={p} project={p} account={account} mine={mine[p]}
            enabled={data.enabled[p]} predictions={data.predictions[p]} profiles={data.profiles}
            onSubmitted={(prediction) => { setMine((m) => ({ ...m, [p]: prediction })); load(); }}
          />
        ))}
      {data && !data.profiles.length && <p className="round">Nobody has a profile yet. Once classmates make theirs, you can pick from them here.</p>}
    </Page>
  );
}
