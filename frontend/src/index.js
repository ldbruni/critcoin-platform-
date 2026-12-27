import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";

// Two separate applications share this document's URL space:
//
//   /archive/<semester>...  a past semester, rendered by a frozen design bundle
//                (archive/), which loads none of the live site's styles or
//                components, so a redesign can't change how an archive looks.
//   everything else  the live site (v3/), including the list at /archive.
//
// Each is a lazily loaded chunk with its own CSS, so a page load only ever
// injects one of them. Moving between the two is always a full page load
// (plain <a href> links), which keeps their styles from mixing.
const isArchive = /^\/archive\/[^/]/.test(window.location.pathname);
const Root = lazy(() => (isArchive ? import("./archive/ArchiveEntry") : import("./v3/V3Entry")));

const root = ReactDOM.createRoot(document.getElementById("root"));

root.render(
  <React.StrictMode>
    <Suspense fallback={null}>
      <Root />
    </Suspense>
  </React.StrictMode>
);
