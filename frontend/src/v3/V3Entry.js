// The redesigned pages, while v3 is being rolled out. index.js sends their URLs
// here so they load none of the old site's styles.
import React from "react";
import Shell from "./Shell";
import Projects from "./pages/Projects";
import During from "./pages/During";
import "./v3.css";

export default function V3Entry() {
  const admin = window.location.pathname.startsWith("/admin");
  return <Shell>{admin ? <During /> : <Projects />}</Shell>;
}
