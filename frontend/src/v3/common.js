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

export const Who = ({ wallet, name, balance }) => (
  <p className="address-line"><strong>{name || wallet}</strong> — {balance.toLocaleString()} CritCoin</p>
);

export const Connect = ({ onConnect, children }) => (
  <div className="blank">
    <p>{children}</p>
    <div><button type="button" className="btn" onClick={onConnect}>Connect Wallet</button></div>
  </div>
);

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
