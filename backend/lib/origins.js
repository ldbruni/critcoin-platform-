// The sites allowed to call this API and to ask a wallet to sign in.
const clean = (origin) => String(origin || "").trim().replace(/\/+$/, "");

const allowedOrigins = (process.env.NODE_ENV === "production"
  ? [
      process.env.FRONTEND_URL,
      "https://critcoin.art",
      "https://www.critcoin.art",
      "https://critcoin-platform.vercel.app"
    ]
  : [
      "http://localhost:3000",
      "http://localhost:3001",
      "http://localhost:3005", // static build used to review archives locally
      "https://localhost:3000",
      "https://127.0.0.1:3000",
      "https://0.0.0.0:3000",
      "https://localhost:8080",
      "https://127.0.0.1:8080",
      "https://localhost:8443",
      "https://127.0.0.1:8443"
    ]).map(clean).filter(Boolean);

module.exports = { allowedOrigins, isAllowedOrigin: (origin) => allowedOrigins.includes(origin) };
