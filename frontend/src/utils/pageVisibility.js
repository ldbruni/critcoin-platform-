// Page visibility: which toggleable pages (Prediction, The Feed) students can
// see. The page list lives on the server (backend/lib/pageVisibility.js).

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

// A page missing from the response is visible: every toggle defaults to on.
export const isPageVisible = (visibility, page) => visibility?.[page] !== false;

// A toggleable page stays blank until this answers, so it gives up quickly.
export async function fetchPageVisibility() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${API_BASE}/api/admin/public/page-visibility`, { signal: controller.signal });
    if (!res.ok) throw new Error("Failed to fetch page visibility");
    return await res.json(); // { pages: { id: label }, visibility: { id: boolean } }
  } finally { clearTimeout(timer); }
}
