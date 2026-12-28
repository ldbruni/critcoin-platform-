// Profiles: yours, then everyone's.
import React, { useEffect, useState } from "react";
import { fetchBalance } from "../../utils/balance";
import { cloudinaryVariant, THUMB, THUMB_2X } from "../../utils/cloudinary";
import { authorizedFetch, connectAccount, sessionHeaders, SignInStopped } from "../../utils/session";
import { BASE, Connect, LoadFailed, Page, Who } from "../common";

const API = { profiles: `${BASE}/profiles` };
const SIGNS = [
  "Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo",
  "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"
];

// Their photo filling a square, or the first letter of their name.
function Portrait({ src, name }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [src]);
  return (
    <div className="portrait">
      {src && !broken
        ? <img src={cloudinaryVariant(src, THUMB)} srcSet={cloudinaryVariant(src, THUMB) === src ? undefined : `${cloudinaryVariant(src, THUMB)} 400w, ${cloudinaryVariant(src, THUMB_2X)} 800w`} sizes="(max-width: 719px) 46vw, 270px" alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
        : <span aria-hidden="true">{(name || "?").trim().charAt(0)}</span>}
    </div>
  );
}

export default function Profiles() {
  const [wallet, setWallet] = useState(null);
  const [balance, setBalance] = useState({ balance: null, balanceState: "loading" });
  const [profile, setProfile] = useState(null);
  const [checked, setChecked] = useState(false); // false, true once the server has said if there's a profile, or "failed"
  const [publicProfiles, setPublicProfiles] = useState(null); // null until loaded
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState({ name: "", birthday: "", starSign: "" });
  const [editing, setEditing] = useState(false);
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState(null);

  // Copy wallet address to clipboard
  const copyWalletAddress = async (address) => {
    try {
      await navigator.clipboard.writeText(address);
      alert('Wallet address copied to clipboard!');
    } catch (err) {
      console.error('Failed to copy wallet address:', err);
      // Fallback for older browsers
      const textArea = document.createElement('textarea');
      textArea.value = address;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      alert('Wallet address copied to clipboard!');
    }
  };

  // From the database ledger, not the chain.
  const loadBalance = async (addr) => {
    setBalance({ balance: null, balanceState: "loading" });
    const value = await fetchBalance(addr);
    setBalance({ balance: value, balanceState: value === null ? "failed" : "ready" });
  };

  const connectWallet = async (event) => {
    try {
      const addr = await connectAccount(event);
      
      // Check network
      const chainId = await window.ethereum.request({ method: 'eth_chainId' });
      const sepoliaChainId = '0xaa36a7';
      
      if (chainId !== sepoliaChainId) {
        try {
          await window.ethereum.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: sepoliaChainId }],
          });
        } catch (switchError) {
          console.error("Failed to switch network:", switchError);
          alert("Please switch to Sepolia network in MetaMask");
          return;
        }
      }
      
      setWallet(addr);

      loadBalance(addr);

      const res = await fetch(`${API.profiles}/${addr}`, { headers: sessionHeaders() });
      if (res.ok) {
        const data = await res.json();
        setProfile(data);
        setChecked(true);
        setForm({
          name: data.name || "",
          // The API never sends birthdays; editing keeps the one on file
          // unless a new one is entered.
          birthday: "",
          starSign: data.starSign || ""
        });
      } else if (res.status === 404) {
        setProfile(null);
        setChecked(true);
      } else {
        setChecked("failed");
        console.error("Profile fetch error:", await res.text());
      }
    } catch (err) {
      setChecked("failed");
      console.error("Wallet connect error:", err);
    }
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const handlePhotoChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      // Validate file type
      if (!file.type.startsWith('image/')) {
        alert('Please select an image file (JPG, PNG, etc.)');
        return;
      }
      
      // Check file size (updated to 5MB limit)
      const maxSize = 5 * 1024 * 1024; // 5MB
      if (file.size > maxSize) {
        alert('Photo file is too large. Please select a file smaller than 5MB.');
        return;
      }
      
      // Enhanced file type validation
      const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
      if (!allowedTypes.includes(file.type)) {
        alert('Please select a valid image file (JPEG, PNG, GIF, or WebP).');
        return;
      }
      
      setSelectedPhoto(file);
      
      // Create preview with error handling
      const reader = new FileReader();
      reader.onload = (e) => {
        setPhotoPreview(e.target.result);
      };
      reader.onerror = (e) => {
        console.error("Photo preview failed:", e);
        alert("Failed to load photo preview. You can still submit the form.");
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!wallet) return;

    // Frontend validation to match backend requirements
    if (!form.name.trim() || form.name.trim().length < 1 || form.name.trim().length > 50) {
      alert("Name must be 1-50 characters long");
      return;
    }

    // A birthday is required to create a profile; when editing, blank keeps
    // the one on file.
    if ((!profile || form.birthday) && !form.birthday.match(/^\d{4}-\d{2}-\d{2}$/)) {
      alert("Please enter a valid date in YYYY-MM-DD format");
      return;
    }

    if (!SIGNS.includes(form.starSign)) {
      alert("Please select a valid star sign");
      return;
    }

    // No balance gate on profile creation, and no joining credit: roster
    // membership is the only requirement, and the server enforces it.
    const endpoint = profile ? `${API.profiles}/update` : API.profiles;

    try {
      const formData = new FormData();
      formData.append('wallet', wallet);
      formData.append('name', form.name);
      if (form.birthday) formData.append('birthday', form.birthday);
      formData.append('starSign', form.starSign);
      // No balance field: the server computes it from the ledger itself.

      if (selectedPhoto) {
        formData.append('photo', selectedPhoto);
      }

      const res = await authorizedFetch(endpoint, {
        method: "POST",
        body: formData // Don't set Content-Type header, let browser set it
      });

      if (res.ok) {
        const data = await res.json();
        setProfile(data);
        setEditing(false);
        setSelectedPhoto(null);
        setPhotoPreview(null);
        // Refresh public profiles to show updated profile
        fetchPublicProfiles();
        alert(`✅ Profile ${profile ? 'updated' : 'created'} successfully!`);
      } else {
        const error = await res.json().catch(async () => ({ error: await res.text() }));
        console.error("Save failed:", error);
        
        if (error.errors && Array.isArray(error.errors)) {
          // Handle validation errors
          const errorMessages = error.errors.map(err => err.msg).join("\n");
          alert("Profile validation failed:\n" + errorMessages);
        } else if (res.status === 403) {
          // The server explains why (not on the roster); show it verbatim.
          alert("Profile creation refused\n\n" + (error.error || error));
        } else {
          alert("Profile save error: " + (error.error || error));
        }
      }
    } catch (err) {
      if (err instanceof SignInStopped) return; // the sign-in bar says why
      console.error("Profile submit error:", err);
      if (err.name === 'NetworkError' || err.message.includes('fetch')) {
        alert('Network error. Please check your internet connection and try again.');
      } else {
        alert('An unexpected error occurred. Please try again.');
      }
    }
  };

  const fetchPublicProfiles = async () => {
    try {
      setFailed(false);
      const res = await fetch(`${API.profiles}`);
      
      if (res.ok) {
        const profiles = await res.json();
        setPublicProfiles(profiles);
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (err) {
      console.error("Error fetching public profiles:", err);
      setFailed(true);
    }
  };

  useEffect(() => {
    fetchPublicProfiles();
  }, []);

  useEffect(() => {
    const checkWallet = async () => {
      if (window.ethereum) {
        try {
          const accounts = await window.ethereum.request({ method: 'eth_accounts' });
          if (accounts.length > 0) {
            connectWallet();
          }
        } catch (err) {
          // Silently ignore wallet errors
        }
      }
    };
    checkWallet();
  }, []);

  const closeForm = () => { setEditing(false); setSelectedPhoto(null); setPhotoPreview(null); };
  const others = publicProfiles?.filter((p) => !wallet || p.wallet.toLowerCase() !== wallet.toLowerCase());
  const preview = photoPreview || profile?.photo;

  return (
    <Page title="Profiles" aside={wallet && <Who account={{ wallet, profile, ...balance, loadBalance: () => loadBalance(wallet) }} />}>
      {!wallet ? <Connect onConnect={connectWallet}>Connect your wallet to create or edit your profile.</Connect>
        : checked === "failed" ? <LoadFailed what="your profile" onRetry={() => { setChecked(false); connectWallet(); }} />
        : !checked ? <p className="blank soft" role="status">Loading your profile…</p>
        : profile && !editing ? (
          <section className="round me">
            <Portrait src={profile.photo} name={profile.name} />
            <div>
              <h2 className="section">Your profile</h2>
              <p className="lead">{profile.name}</p>
              <p>{profile.starSign}</p>
              <p className="small soft address-line">{wallet}</p>
              <button type="button" className="btn" onClick={() => setEditing(true)}>Edit profile</button>
            </div>
          </section>
        ) : (
          <section className="round">
            <h2 className="section">{profile ? "Edit your profile" : "Create your profile"}</h2>
            {!profile && <p className="after">Your wallet must be on the class roster to create a profile. If you are turned away, ask your instructor to add you.</p>}
            <form className="own-form" onSubmit={handleSubmit}>
              <label>
                <span>Name</span>
                <input className="field" name="name" value={form.name} onChange={handleChange} maxLength="50" autoComplete="name" required />
              </label>
              <label>
                <span>Birthday</span>
                <input className="field" name="birthday" type="date" value={form.birthday} onChange={handleChange} required={!profile} />
                <small className="small soft">{profile ? "Leave it blank to keep the one on file. " : ""}It's never shown on the site.</small>
              </label>
              <label>
                <span>Star sign</span>
                <select className="field" name="starSign" value={form.starSign} onChange={handleChange} required>
                  <option value="">Choose your star sign</option>
                  {SIGNS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label>
                <span>Photo</span>
                <input type="file" accept="image/*,.jpg,.jpeg,.png,.gif,.webp" onChange={handlePhotoChange} />
                <small className="small soft">JPEG, PNG, GIF or WebP, up to 5MB.</small>
              </label>
              {preview && <Portrait src={preview} name={form.name} />}
              <div className="row">
                <button type="submit" className="btn">Save Profile</button>
                {profile && <button type="button" className="btn-plain" onClick={closeForm}>Cancel</button>}
              </div>
            </form>
          </section>
        )}

      <section className="round">
        <h2 className="section">The class</h2>
        {failed ? <LoadFailed what="the class's profiles" onRetry={fetchPublicProfiles} />
          : !others ? <p className="blank soft" role="status">Loading everyone's profiles…</p>
          : !others.length ? <p className="blank">{wallet && profile ? "Nobody else has made a profile yet." : "No profiles yet. Be the first to create one!"}</p>
          : (
            <ul className="people">
              {others.map((p) => (
                <li key={p._id}>
                  <Portrait src={p.photo} name={p.name} />
                  <h3 className="item">{p.name || `${p.wallet?.slice(0, 8)}...`}</h3>
                  {p.starSign && <p>{p.starSign}</p>}
                  {p.bio && <p>{p.bio}</p>}
                  <p className="small soft">Joined {new Date(p.createdAt).toLocaleDateString()}</p>
                  <div className="address">
                    <span title="Wallet address">{p.wallet}</span>
                    <button type="button" className="btn-plain" onClick={() => copyWalletAddress(p.wallet)} aria-label={`Copy ${p.name || "this"}'s wallet address`}>Copy address</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </section>
    </Page>
  );
}
