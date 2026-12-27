// The top of every v3 page: links, and signing in (utils/session.js).
import React, { useEffect, useState } from "react";
import { fetchPageVisibility, isPageVisible } from "../utils/pageVisibility";
import { askAgain, signIn, signOut, useSession, watchWallet } from "../utils/session";
import { shortenHex } from "../components/ChainLink";

export const ADMIN_WALLET = process.env.REACT_APP_ADMIN_WALLET?.toLowerCase() || "0xc69c361d300aeaad0aee95bd1c753e62298f92e9";
const LINKS = [
  ["/", "Home"], ["/profiles", "Profiles"], ["/projects", "Projects"], ["/leaderboard", "Leaderboard"],
  ["/explorer", "Explorer"], ["/forum", "Forum"], ["/feed", "Feed", "feed"], ["/bounties", "Bounties"],
  ["/prediction", "Prediction", "prediction"], ["/archive", "Archive"]
];
const ask = () => { signIn().catch(() => {}); };

function Nav({ isAdmin }) {
  const [open, setOpen] = useState(false);
  const [visibility, setVisibility] = useState(null);
  useEffect(() => {
    fetchPageVisibility().then((data) => setVisibility(data.visibility)).catch((err) => {
      console.error("Page visibility fetch error:", err);
      setVisibility({}); // unknown pages default to visible
    });
  }, []);
  const here = window.location.pathname;
  const links = LINKS.filter(([, , page]) => !page || isAdmin || (visibility && isPageVisible(visibility, page)));
  if (isAdmin) links.push(["/admin/during", "Admin"]);
  const current = (path) => (path === "/" ? here === "/" : here.startsWith(path.replace("/during", "")));
  return (
    <header className="bar">
      <div className="wrap">
        <a className="wordmark" href="/">CritCoin</a>
        <button type="button" className="btn-plain menu-btn" aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}>
          {open ? "Close menu" : "Menu"}
        </button>
        <nav id="nav" className={`nav${open ? " open" : ""}`} aria-label="Pages">
          {links.map(([path, label]) => <a key={path} href={path} aria-current={current(path) ? "page" : undefined}>{label}</a>)}
        </nav>
      </div>
    </header>
  );
}

// While something needs attention it stays in view at the bottom of the screen,
// because on a phone the page is usually scrolled.
function SignInBar() {
  const { wallet, session, step, problem } = useSession();
  if (!wallet) return null;
  if (step || problem) {
    return (
      <div className="pinned" role={problem ? "alert" : "status"}>
        <div className="wrap">
          <p>
            {problem || (step === "starting" ? "Starting sign-in…" : (
              <><strong>Open MetaMask and sign</strong> to sign in to CritCoin. It's free and moves no coins.</>
            ))}
          </p>
          {step !== "starting" && (
            <button type="button" className="btn" onClick={problem ? ask : askAgain}>
              {problem ? "Try again" : "Don't see it? Ask again"}
            </button>
          )}
        </div>
      </div>
    );
  }
  return session ? (
    <div className="who">
      <div className="wrap">
        <span>Signed in as {shortenHex(wallet)}</span>
        <button type="button" className="btn-plain" onClick={signOut}>Sign out</button>
      </div>
    </div>
  ) : (
    <div className="who ask">
      <div className="wrap">
        <p>Sign in to post, vote and invest. One free signature lasts about 12 hours and moves no coins.</p>
        <button type="button" className="btn" onClick={ask}>Sign in</button>
      </div>
    </div>
  );
}

export default function Shell({ children }) {
  const { wallet, accountChanges } = useSession();
  useEffect(watchWallet, []);
  return (
    <>
      <Nav isAdmin={wallet === ADMIN_WALLET} />
      <SignInBar />
      {/* Switching accounts in MetaMask starts the page over. Home follows it by itself. */}
      <React.Fragment key={window.location.pathname === "/" ? "home" : accountChanges}>{children}</React.Fragment>
    </>
  );
}
