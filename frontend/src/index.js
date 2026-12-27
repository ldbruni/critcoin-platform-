import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";

// Two separate applications share this document's URL space:
//
//   /archive...  the semester archive, rendered by a frozen design bundle
//                (archive/), which loads none of the live site's styles or
//                components, so a redesign can't change how an archive looks.
//   everything else  the live site (LiveEntry -> App).
//
// Each is a lazily loaded chunk with its own CSS, so a page load only ever
// injects one of them. Moving between the two is always a full page load
// (plain <a href> links), which keeps their styles from mixing.
const isArchive = /^\/archive(\/|$)/.test(window.location.pathname);
// Pages already redesigned as v3, until the whole live site is.
const isV3 = /^\/$|^\/(projects|explorer|feed|forum|profiles|prediction|bounties|leaderboard|admin\/during)\/?$/.test(window.location.pathname);
const Root = lazy(() => {
  if (isArchive) return import("./archive/ArchiveEntry");
  return isV3 ? import("./v3/V3Entry") : import("./LiveEntry");
});

const root = ReactDOM.createRoot(document.getElementById("root"));

root.render(
  <React.StrictMode>
    <Suspense fallback={null}>
      <Root />
    </Suspense>
  </React.StrictMode>
);
