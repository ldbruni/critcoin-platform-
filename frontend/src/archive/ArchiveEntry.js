// Entry for every past semester (/archive/<id>...). The list at /archive is the
// live site's (v3/pages/ArchiveList.js). Loads the frozen design bundle the archive was
// made in, and nothing from the live site.
//
// Each archive records its designVersion. A bundle under designs/ is a frozen
// copy of one site design; it renders its own design and any older one it
// carries a Classic Mode for. Design v2's bundle renders v2, and v1 through
// Classic Mode (v1 archives open in Classic by default). When the live site
// is redesigned, freeze the outgoing design as a new bundle and map its
// version here; never edit an existing bundle (see CLAUDE.md, "Frozen designs").
import React, { Suspense, lazy } from "react";

const BUNDLES = {
  v1: () => import("./designs/v2"),
  v2: () => import("./designs/v2")
};
// For an archive whose design can't be looked up.
const LATEST = "v2";

const API_URL = process.env.REACT_APP_API_URL
  ? `${process.env.REACT_APP_API_URL}/api/archive`
  : "http://localhost:3001/api/archive";

async function designFor(pathname) {
  const id = pathname.split("/")[2];
  try {
    const res = await fetch(API_URL);
    const list = res.ok ? await res.json() : [];
    return list.find((a) => a._id === id)?.designVersion || LATEST;
  } catch (err) {
    return LATEST;
  }
}

const Bundle = lazy(async () => {
  const design = await designFor(window.location.pathname);
  return (BUNDLES[design] || BUNDLES[LATEST])();
});

export default function ArchiveEntry() {
  return (
    <Suspense fallback={null}>
      <Bundle />
    </Suspense>
  );
}
