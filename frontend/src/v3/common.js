// Small pieces every v3 page uses.
import React, { useEffect, useState } from "react";
import { fetchPageVisibility, isPageVisible } from "../utils/pageVisibility";
import { ADMIN_WALLET } from "./Shell";
import { useSession } from "../utils/session";
import Drift from "./Drift";

export const BASE = `${process.env.REACT_APP_API_URL || "http://localhost:3001"}/api`;

// A student page: the moving background, its title, and what sits beside it.
export function Page({ title, aside, before, children }) {
  return (
    <main>
      <Drift />
      {before}
      <div className="wrap page">
        <div className="page-top">
          <h1 className="title">{title}</h1>
          {aside}
        </div>
        {children}
      </div>
    </main>
  );
}

// `account`: from useAccount (account.js).
export function Who({ account: { wallet, profile, balance, balanceState, loadBalance } }) {
  return (
    <div className="address-line" aria-live="polite">
      <strong>{profile?.name || wallet}</strong>{" — "}
      {balanceState === "ready" ? `${balance.toLocaleString()} CritCoin`
        : balanceState === "loading" ? <span className="soft">reading your balance…</span>
        : <>couldn't read your balance. <button type="button" className="btn-plain" onClick={loadBalance}>Retry</button></>}
    </div>
  );
}

// In place of something only students with a profile can use: the link to make
// one, but only once the server has said there isn't one.
export function NeedsProfile({ account: { profileState, loadProfile }, children }) {
  if (profileState === "failed") return <LoadFailed what="your profile" onRetry={loadProfile} />;
  if (profileState !== "ready") return <p className="blank soft" role="status">Loading your profile…</p>;
  return <p className="blank"><span><a href="/profiles">Create a profile</a> {children}</span></p>;
}

export function Connect({ onConnect, label = "Connect Wallet", children }) {
  const { checked, hasWallet } = useSession();
  if (!checked) return <p className="blank soft" role="status">Checking your wallet…</p>;
  return (
    <div className="blank">
      {children && <p>{children}</p>}
      {hasWallet ? <div><button type="button" className="btn" onClick={onConnect}>{label}</button></div> : <NeedsMetaMask />}
    </div>
  );
}

// An iPad calls itself a Mac, but a Mac has no touch screen.
const onPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

// In place of Connect when this browser has no MetaMask. A phone opens this same
// page in the MetaMask app, whose link offers the app to anyone without it.
function NeedsMetaMask() {
  if (onPhone()) {
    const { host, pathname, search, hash } = window.location;
    return (
      <>
        <p>This needs the MetaMask app. The button opens this page inside it, and you connect there.</p>
        <div><a className="btn" href={`https://link.metamask.io/dapp/${host}${pathname}${search}${hash}`}>Open in MetaMask</a></div>
      </>
    );
  }
  return (
    <>
      <p>This needs MetaMask, a free browser extension that holds your wallet, and this browser doesn't have it. Install it, then reload this page.</p>
      <div><a className="btn" href="https://metamask.io/download" target="_blank" rel="noopener noreferrer">Get MetaMask</a></div>
    </>
  );
}

export const LoadFailed = ({ what, onRetry }) => (
  <div className="blank" role="alert">
    <div className="flag">
      <p>Couldn't load {what}. Check your connection.</p>
      <button type="button" className="btn" onClick={onRetry}>Retry</button>
    </div>
  </div>
);

// Someone's photo, or the first letter of their name.
export function Face({ src, name, size = 40 }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [src]);
  const box = { width: size, height: size };
  return src && !broken
    ? <img className="face" src={src} alt="" loading="lazy" style={box} onError={() => setBroken(true)} />
    : <span className="face" aria-hidden="true" style={{ ...box, fontSize: size * 0.45 }}>{(name || "?").trim().charAt(0)}</span>;
}

// A page the admin can hide. Nothing is shown until visibility is known, so a
// hidden page never flashes. The admin still gets it, labelled.
export function PageGate({ page, title, children }) {
  const { wallet } = useSession();
  const [visibility, setVisibility] = useState(null);
  useEffect(() => {
    fetchPageVisibility().then((data) => setVisibility(data.visibility)).catch((err) => {
      console.error("Page visibility fetch error:", err);
      setVisibility({}); // unknown pages default to visible
    });
  }, []);
  if (!visibility) return null;
  if (isPageVisible(visibility, page)) return children;
  if (wallet !== ADMIN_WALLET) {
    return (
      <Page title={title}>
        <div className="blank">
          <p><strong>This page isn't available yet</strong></p>
          <p>Check back once it's been introduced in class.</p>
        </div>
      </Page>
    );
  }
  return <><p className="wrap hidden-note"><strong className="flag">Hidden from students</strong></p>{children}</>;
}
