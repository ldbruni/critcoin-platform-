// Design v2 archive bundle - FROZEN. See README.md.
//
// The archive document loads only this bundle's styles, never the live site's:
// src/index.js sends every /archive URL here on a full page load, and the live
// site links to /archive with a full page navigation. The import order below
// reproduces the live site's cascade at tag design-v2 (theme files, then
// bootstrap, then the mobile fixes - see src/styles/TOKENS.md, "Cascade").
import "./css/base.css";
import "./css/theme-rules.css";
import "../../../styles/theme-v1.css"; // frozen original design (Classic Mode); never edited
import "./css/theme-v2.css";
import "./css/bootstrap-4.6.1.css";
import "./css/mobile-fix.css";

import React from "react";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import ThemeScope from "./ThemeScope";
import Archive from "./ArchiveApp";

// The site's navigation as it looked in design v2. Its links leave the archive
// with a full page load, so the live site's styles never mix with these.
const LIVE_PAGES = [
  [["/", "Home"], ["/profiles", "Profiles"], ["/projects", "Projects"], ["/leaderboard", "Leaderboard"]],
  [["/explorer", "Explorer"], ["/forum", "Forum"], ["/feed", "Feed"], ["/bounties", "Bounties"], ["/prediction", "Prediction"], ["/archive", "Archive"]]
];

function Navigation() {
  return (
    <nav className="artistic-nav">
      {LIVE_PAGES.map((row, i) => (
        <div className="nav-row" key={i}>
          {row.map(([href, label]) => (
            <a key={href} href={href} className={`nav-link ${href === "/archive" ? "active" : ""}`}>{label}</a>
          ))}
        </div>
      ))}
    </nav>
  );
}

export default function ArchiveDesignV2() {
  return (
    <BrowserRouter>
      <ThemeScope theme="v2">
        <Navigation />
      </ThemeScope>
      <Routes>
        <Route path="/archive" element={<Archive />} />
        <Route path="/archive/:archiveId" element={<Archive />} />
        <Route path="/archive/:archiveId/:section" element={<Archive />} />
      </Routes>
    </BrowserRouter>
  );
}
