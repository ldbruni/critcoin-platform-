// Projects: every submission on its grid, filled in by its investments.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { fetchBalance } from "../../utils/balance";
import { cloudinaryVariant, isCloudinaryUrl, projectImageUrl } from "../../utils/cloudinary";
import { useCritiqueSend } from "../../components/CritiqueLimit";
import { authorizedFetch, connectAccount, SignInStopped } from "../../utils/session";
import { ADMIN_WALLET } from "../Shell";
import Drift from "../Drift";
import Work from "../Work";
import { FULL } from "../squares";
import SendForm, { Budget } from "../SendForm";

const BASE = `${process.env.REACT_APP_API_URL || "http://localhost:3001"}/api`;
const API = { profiles: `${BASE}/profiles`, projects: `${BASE}/projects`, explorer: `${BASE}/explorer` };
const POLL_MS = 15 * 1000;
const RECENT_MS = 60 * 60 * 1000;

// Every counted investment, by project: { projectId: [{ key, amount }] }. While
// a critique is open, new ones are looked for and `onNew` runs when there are.
function useInvestments(wallet, critiqueOpen, onNew) {
  const [byProject, setByProject] = useState(null); // null until loaded
  const rows = useRef(new Map());
  const changed = useRef(onNew);
  changed.current = onNew;

  const load = useCallback(async (since) => {
    try {
      const recent = since ? `&from=${new Date(Date.now() - since).toISOString()}` : "";
      const res = await fetch(`${API.explorer}/transactions?type=project_tip&limit=5000${recent}`);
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
      console.error("Investments fetch error:", err); // the grids stay as they are
    }
  }, []);

  useEffect(() => { if (wallet) load(); }, [wallet, load]);
  useEffect(() => {
    if (!wallet || !critiqueOpen) return undefined;
    const timer = setInterval(() => { if (!document.hidden) load(RECENT_MS); }, POLL_MS);
    return () => clearInterval(timer);
  }, [wallet, critiqueOpen, load]);
  return [byProject, load];
}

const received = (investments, total) => {
  if (!total) return "No investments yet";
  const count = investments?.length;
  return count ? `CritCoin from ${count} investment${count === 1 ? "" : "s"}` : "CritCoin received";
};

// The picture, turned if its author turned it, at a size worth sending to a phone.
function Picture({ project, investments, sizes }) {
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

const Address = ({ wallet, children }) => (
  <div className="address"><span title="The author's wallet address">{wallet}</span>{children}</div>
);
const RotateButton = ({ onClick }) => (
  <button type="button" className="btn-plain" onClick={onClick} aria-label="Rotate image 90° clockwise">Rotate image</button>
);

export default function Projects() {
  const [wallet, setWallet] = useState(null);
  const [profile, setProfile] = useState(null);
  const [balance, setBalance] = useState(0);
  const [activeProject, setActiveProject] = useState(1);
  const [projects, setProjects] = useState(null); // null while loading
  const [userSubmission, setUserSubmission] = useState(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ title: "", description: "" });
  const [selectedImage, setSelectedImage] = useState(null);
  const [imagePreview, setImagePreview] = useState(null);
  const [sendAmounts, setSendAmounts] = useState({});
  const [invested24h, setInvested24h] = useState(null);
  const critiqueLimit = useCritiqueSend(wallet);
  // Every investment so far, for the grids. New ones arrive during a critique.
  const [investments, refreshInvestments] = useInvestments(wallet, Boolean(critiqueLimit.status?.open), () => fetchProjects());
  const shown = useRef(activeProject);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (window.ethereum) connectWallet();
  }, []);

  useEffect(() => {
    fetchInvested24h();
  }, [wallet]);

  useEffect(() => {
    shown.current = activeProject;
    setProjects(null);
    if (wallet) {
      fetchProjects();
      fetchUserSubmission();
    }
  }, [activeProject, wallet]);

  // A send was confirmed: the project's total and your balance have changed.
  useEffect(() => {
    if (!critiqueLimit.confirmedKey) return;
    fetchProjects();
    refreshInvestments();
    fetchInvested24h();
    fetchBalance(wallet).then(setBalance);
  }, [critiqueLimit.confirmedKey]);

  const connectWallet = async (event) => {
    try {
      const addr = await connectAccount(event);
      setWallet(addr);

      // Balance comes from the database ledger, not the chain.
      setBalance(await fetchBalance(addr));

      // Load user's profile
      try {
        const res = await fetch(`${API.profiles}/${addr}`);
        if (res.ok) {
          const prof = await res.json();
          setProfile(prof);
        } else {
          setProfile(null);
        }
      } catch (err) {
        console.error("Profile fetch error:", err);
        setProfile(null);
      }
    } catch (err) {
      console.error("Wallet connect error:", err);
    }
  };

  // Invested in the last 24 hours and what's left of the daily allowance,
  // computed server-side from the ledger (Projects-page sends and chain imports).
  const fetchInvested24h = async () => {
    if (!wallet) return setInvested24h(null);
    try {
      const res = await fetch(`${API.explorer}/invested-24h/${wallet}`);
      setInvested24h(res.ok ? await res.json() : null);
    } catch (err) {
      console.error("24h investment fetch error:", err);
      setInvested24h(null);
    }
  };

  const fetchProjects = async () => {
    const wanted = shown.current;
    try {
      const res = await fetch(`${API.projects}/${wanted}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (wanted === shown.current) { setProjects(data); setLoadFailed(false); }
    } catch (err) {
      console.error("Error fetching projects:", err);
      if (wanted === shown.current) setLoadFailed(true);
    }
  };

  const fetchUserSubmission = async () => {
    if (!wallet) return;
    
    try {
      const res = await fetch(`${API.projects}/${activeProject}/${wallet}`);
      if (res.ok) {
        const submission = await res.json();
        setUserSubmission(submission);
        setForm({
          title: submission.title || "",
          description: submission.description || ""
        });
      } else if (res.status === 404) {
        setUserSubmission(null);
        setForm({ title: "", description: "" });
      }
    } catch (err) {
      console.error("Error fetching user submission:", err);
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      if (!file.type.startsWith('image/')) {
        alert('Please select an image file');
        return;
      }
      
      setSelectedImage(file);
      
      // Create preview
      const reader = new FileReader();
      reader.onload = (e) => setImagePreview(e.target.result);
      reader.readAsDataURL(file);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!wallet || !profile) {
      alert("You need a profile to submit projects");
      return;
    }

    if (!form.title || (!selectedImage && !userSubmission)) {
      alert("Title and image are required");
      return;
    }

    try {
      const formData = new FormData();
      formData.append('wallet', wallet);
      formData.append('projectNumber', activeProject);
      formData.append('title', form.title);
      formData.append('description', form.description);
      // No balance field: the server computes it from the ledger itself.

      if (selectedImage) {
        formData.append('image', selectedImage);
      } else if (userSubmission) {
        // For updates without new image, we'll need to handle this differently
        // For now, require new image
        alert("Please select an image");
        return;
      }

      const res = await authorizedFetch(API.projects, {
        method: "POST",
        body: formData
      });

      if (res.ok) {
        setEditing(false);
        setSelectedImage(null);
        setImagePreview(null);
        fetchProjects();
        fetchUserSubmission();
      } else {
        const errorText = await res.text();
        alert("Submission failed: " + errorText);
      }
    } catch (err) {
      if (err instanceof SignInStopped) return; // the sign-in bar says why
      console.error("Submission error:", err);
      alert("Error submitting project. Check console.");
    }
  };

  const isAdmin = wallet?.toLowerCase() === ADMIN_WALLET;
  const canRotate = (project) =>
    Boolean(wallet) && (isAdmin || project.authorWallet?.toLowerCase() === wallet.toLowerCase());

  // Turn the image 90° clockwise: update the screen at once, then save.
  const handleRotate = async (project) => {
    const previous = Number(project.rotation) || 0;
    const rotation = (previous + 90) % 360;
    const apply = (value) => {
      setProjects(prev => prev && prev.map(p => (p._id === project._id ? { ...p, rotation: value } : p)));
      setUserSubmission(prev => (prev && prev._id === project._id ? { ...prev, rotation: value } : prev));
    };
    apply(rotation);

    try {
      const res = await authorizedFetch(`${API.projects}/${project._id}/rotation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet, rotation })
      });
      if (!res.ok) throw new Error(await res.text());
    } catch (err) {
      apply(previous);
      if (err instanceof SignInStopped) return; // the sign-in bar says why
      console.error("Rotate error:", err);
      alert(`Couldn't save the rotation: ${err.message || "Unknown error"}`);
    }
  };

  const handleSendCoin = async (project) => {
    const amount = sendAmounts[project._id] || "";

    if (!profile && !isAdmin) {
      alert("Create a profile before investing, so your investment can be counted.");
      return;
    }

    if (!wallet || !amount || Number(amount) <= 0) {
      alert("Please enter a valid amount");
      return;
    }

    if (Number(amount) > Number(balance)) {
      alert("Insufficient balance");
      return;
    }

    if (project.authorWallet.toLowerCase() === wallet.toLowerCase()) {
      alert("You cannot send CritCoin to yourself");
      return;
    }

    try {
      // A real blockchain transfer. Checks the sign-in and the critique limit
      // before MetaMask opens. Once it's sent, the form shows it as confirming
      // until the server has found it on the blockchain (SendProgress).
      await critiqueLimit.send(project._id, {
        to: project.authorWallet,
        toName: project.authorName,
        amount,
        projectId: project._id,
        onSubmitted: () => setSendAmounts(prev => ({ ...prev, [project._id]: "" }))
      });
    } catch (err) {
      console.error("Send coin error:", err);
      if (err.code === 4001 || err.cancelled) {
        alert("Transaction cancelled by user");
      } else if (err.submittedHash) {
        return; // it was sent; the form shows it as confirming
      } else if (err.message?.includes("Not enough tokens")) {
        // The displayed balance is the ledger's, but the tip is a real on-chain
        // transfer. If the wallet holds fewer tokens on Sepolia than the ledger
        // credits, the contract reverts here. That gap is real and is reported
        // in the admin reconciliation view - it is not corrected automatically.
        alert(
          "Your on-chain CritCoin balance is lower than your CritCoin balance shown here, " +
          "so the transfer was rejected by the contract.\n\n" +
          "Let your instructor know - they can check the reconciliation report."
        );
      } else if (err.code === -32603 || err.message?.includes("insufficient funds")) {
        alert("Insufficient funds for transaction (including gas fees)");
      } else {
        alert(`Error sending CritCoin: ${err.message || "Unknown error"}`);
      }
    }
  };

  const closeForm = () => { setEditing(false); setSelectedImage(null); setImagePreview(null); };
  const rotatable = (project) => canRotate(project) && isCloudinaryUrl(project.image);

  return (
    <main>
      <Drift />
      <Budget limit={critiqueLimit} />
      <div className="wrap page">
      <div className="page-top">
        <h1 className="title">Projects</h1>
        {wallet && <p><strong>{profile?.name || wallet}</strong> — {balance.toLocaleString()} CritCoin</p>}
      </div>

      {!wallet ? (
        <div className="blank">
          <p>Connect the wallet your instructor added to the class to see everyone's work and invest in it.</p>
          <div><button type="button" className="btn" onClick={connectWallet}>Connect Wallet</button></div>
        </div>
      ) : (
        <>
          <div className="picker" role="group" aria-label="Select project">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" aria-pressed={activeProject === n} aria-label={`Project ${n}`} onClick={() => setActiveProject(n)}>
                <span className="picker-word">Project </span>{n}
              </button>
            ))}
          </div>

          <section className="own">
            <h2 className="section">Your submission</h2>
            {!profile ? (
              <p className="blank"><span><a href="/profiles">Create a profile</a> to submit projects.</span></p>
            ) : userSubmission && !editing ? (
              <div className="own-work">
                <Picture key={userSubmission._id} project={userSubmission} investments={investments} sizes="(max-width: 719px) 112px, 260px" />
                <div>
                  <h4>{userSubmission.title}</h4>
                  {userSubmission.description && <p className="soft">{userSubmission.description}</p>}
                  <p>Total received: <strong>{(userSubmission.totalReceived || 0).toLocaleString()}</strong> CritCoin</p>
                  <div className="row">
                    <button type="button" className="btn" onClick={() => setEditing(true)}>Edit Submission</button>
                    {rotatable(userSubmission) && <RotateButton onClick={() => handleRotate(userSubmission)} />}
                  </div>
                </div>
              </div>
            ) : (
              <form className="own-form" onSubmit={handleSubmit}>
                <label>
                  <span>Project image</span>
                  Phone photos welcome, 10MB at most.
                  <input type="file" accept="image/*" onChange={handleImageChange} required={!userSubmission} />
                </label>
                {(imagePreview || userSubmission?.image) && (
                  <img src={imagePreview || projectImageUrl(userSubmission)} alt="Preview" />
                )}
                <label>
                  <span>Project title</span>
                  <input className="field" name="title" value={form.title} onChange={handleChange} required />
                </label>
                <label>
                  <span>Materials (optional)</span>
                  <textarea className="field" name="description" value={form.description} onChange={handleChange} rows={3} />
                </label>
                <div className="row">
                  <button className="btn" type="submit">{userSubmission ? "Update" : "Submit"} Project</button>
                  {editing && <button className="btn-plain" type="button" onClick={closeForm}>Cancel</button>}
                </div>
              </form>
            )}
          </section>

          <section className="all">
            <h2 className="section">All submissions</h2>
            {projects?.length > 0 && <p className="soft">Every investment fills in more of the grid around a work. At {FULL.toLocaleString()} CritCoin it's solid.</p>}
            {/* During a critique each send form shows the critique limit instead. */}
            {invested24h && critiqueLimit.status && !critiqueLimit.status.open && (
              <div>
                <p>
                  {invested24h.invested.toLocaleString()} invested in the last 24 hours, {invested24h.remaining.toLocaleString()} remaining
                </p>
                <p className="small soft">Investments made outside this page may take a few minutes to appear.</p>
              </div>
            )}
            {loadFailed && (
              <div className="flag" role="alert">
                <p>Couldn't load the submissions. Check your connection.</p>
                <button type="button" className="btn" onClick={fetchProjects}>Retry</button>
              </div>
            )}
            {!projects ? !loadFailed && <p role="status" className="blank soft">Loading submissions…</p> : projects.length === 0 ? (
              <div className="blank">
                <Work investments={[]} />
                <p>Nobody has submitted Project {activeProject} yet. Each submission starts on an empty grid like this one, and every investment fills in more of it.</p>
              </div>
            ) : (
              <ul className="entries">
                {projects.map((project) => (
                  <li key={project._id}>
                    <div className="entry">
                      <Picture project={project} investments={investments} sizes="(max-width: 719px) 90vw, 560px" />
                      <div className="legend">
                        <div>
                          <h4>{project.title}</h4>
                          <p className="maker">
                            {project.authorPhoto && (
                              <img src={cloudinaryVariant(project.authorPhoto, "c_fill,w_84,h_84,f_auto,q_auto")} alt="" loading="lazy" onError={(e) => { e.target.style.display = "none"; }} />
                            )}
                            <span>{project.authorName}</span>
                          </p>
                        </div>
                        <p className="value">
                          <b>{(project.totalReceived || 0).toLocaleString()}</b>
                          <span>{received(investments?.[project._id], project.totalReceived)}</span>
                        </p>
                      </div>
                      {project.description && <p className="soft about">{project.description}</p>}
                      <Address wallet={project.authorWallet}>
                        {rotatable(project) && <RotateButton onClick={() => handleRotate(project)} />}
                      </Address>
                      {project.authorWallet.toLowerCase() !== wallet.toLowerCase() && (
                        <SendForm
                          limit={critiqueLimit} project={project} max={balance}
                          amount={sendAmounts[project._id] || ""}
                          onAmount={(value) => setSendAmounts((prev) => ({ ...prev, [project._id]: value }))}
                          onSend={() => handleSendCoin(project)}
                        />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      </div>
    </main>
  );
}
