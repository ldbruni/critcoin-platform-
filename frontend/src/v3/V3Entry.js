// The redesigned pages, while v3 is being rolled out. index.js sends their URLs
// here so they load none of the old site's styles. Each link is a full page
// load, so a page never carries anything over from the one before.
import React from "react";
import Shell from "./Shell";
import Home from "./pages/Home";
import Projects from "./pages/Projects";
import Leaderboard from "./pages/Leaderboard";
import Bounties from "./pages/Bounties";
import Prediction from "./pages/Prediction";
import { PageGate } from "./common";
import Profiles from "./pages/Profiles";
import Forum from "./pages/Forum";
import Feed from "./pages/Feed";
import Explorer from "./pages/Explorer";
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
  "/explorer": <Explorer />
};

export default function V3Entry() {
  const path = window.location.pathname.replace(/(.)\/+$/, "$1");
  return <Shell>{/^\/admin(\/|$)/.test(path) ? <Admin /> : PAGES[path]}</Shell>;
}
