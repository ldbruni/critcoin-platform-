// The live site: every URL but a past semester's (index.js). Each link is a full
// page load, so a page never carries anything over from the one before.
import React from "react";
import Shell from "./Shell";
import Home from "./pages/Home";
import Projects from "./pages/Projects";
import Leaderboard from "./pages/Leaderboard";
import Bounties from "./pages/Bounties";
import Prediction from "./pages/Prediction";
import { Page, PageGate } from "./common";
import Profiles from "./pages/Profiles";
import Forum from "./pages/Forum";
import Feed from "./pages/Feed";
import Explorer from "./pages/Explorer";
import ArchiveList from "./pages/ArchiveList";
import Admin from "./admin/Admin";
import "./v3.css";

const PAGES = {
  "/": <Home />,
  "/projects": <Projects />,
  "/leaderboard": <Leaderboard />,
  "/bounties": <Bounties />,
  "/prediction": <PageGate page="prediction" title="Prediction"><Prediction /></PageGate>,
  "/profiles": <Profiles />,
  "/forum": <Forum />,
  "/feed": <PageGate page="feed" title="Feed"><Feed /></PageGate>,
  "/explorer": <Explorer />,
  "/archive": <ArchiveList />
};

const NoSuchPage = () => (
  <Page title="No such page">
    <div className="blank">
      <p>There's nothing at {window.location.pathname}.</p>
      <p><a href="/">Go to Home</a></p>
    </div>
  </Page>
);

export default function V3Entry() {
  const path = window.location.pathname.replace(/(.)\/+$/, "$1");
  return <Shell>{/^\/admin(\/|$)/.test(path) ? <Admin /> : PAGES[path] || <NoSuchPage />}</Shell>;
}
