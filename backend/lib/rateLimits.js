// Request limits, and whose request it is.
//
// Behind Railway the socket belongs to one of Railway's own proxies, a different
// one from request to request, so `req.ip` identifies nobody. Railway's edge puts
// the visitor's address in X-Real-IP and replaces any copy the visitor sends.
// (X-Forwarded-For has no fixed number of hops, so Express's `trust proxy` can't
// be set safely.)
//
// One address is not one student: a class on campus wifi shares one.
const net = require("net");
const rateLimit = require("express-rate-limit");

const WINDOW_MS = 15 * 60 * 1000;
// Per address. A student in a busy critique makes 100-200 requests per window;
// this leaves a class of 30 about 400 each.
const SITE_MAX = 12000;
// Refused (401/403) requests to the admin and private routes. Requests that are
// accepted never use this up.
const REFUSED_MAX = 100;
// Sign-ins started per address, and wrong or reused signatures per address.
const SIGN_IN_MAX = 1000;
const WRONG_SIGNATURE_MAX = 100;

// An IPv6 visitor usually holds a whole /64, so that counts as one address.
function normalize(ip) {
  if (ip.startsWith("::ffff:") && net.isIPv4(ip.slice(7))) return ip.slice(7);
  if (!net.isIPv6(ip)) return ip;
  const [head, tail] = ip.split("%")[0].split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const groups = tail === undefined ? start : [...start, ...Array(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

function clientAddress(req) {
  const real = process.env.NODE_ENV === "production" ? String(req.headers["x-real-ip"] || "").trim() : "";
  return normalize(net.isIP(real) ? real : req.ip || "unknown");
}

// Whose limit a request counts against: the signed-in wallet, otherwise the
// address. Strangers on the same wifi, or requests naming a student, can't use
// up a signed-in student's (or the admin's) limit.
const countedAs = (req) => req.wallet || clientAddress(req);

const message = { error: "Too many requests, please try again later" };

const siteLimiter = rateLimit({
  windowMs: WINDOW_MS,
  max: SITE_MAX,
  keyGenerator: countedAs,
  message,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => process.env.NODE_ENV !== "production" && req.path.startsWith("/api/admin")
});

const refusedLimiter = rateLimit({
  windowMs: WINDOW_MS,
  max: REFUSED_MAX,
  keyGenerator: countedAs,
  message,
  standardHeaders: false, // the site limiter's headers are the ones sent
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode !== 401 && res.statusCode !== 403,
  skip: () => process.env.NODE_ENV !== "production"
});

const signInLimiter = rateLimit({
  windowMs: WINDOW_MS, max: SIGN_IN_MAX, keyGenerator: clientAddress, message, standardHeaders: false, legacyHeaders: false
});

const wrongSignatureLimiter = rateLimit({
  windowMs: WINDOW_MS, max: WRONG_SIGNATURE_MAX, keyGenerator: clientAddress, message,
  standardHeaders: false, legacyHeaders: false, skipSuccessfulRequests: true
});

// The admin routes and a student's private ones, sharing one count.
function limitSignedRoutes(app) {
  const unless = (isPublic) => (req, res, next) => (isPublic(req) ? next() : refusedLimiter(req, res, next));
  app.use("/api/admin", unless((req) => /^\/public\//i.test(req.path)));
  app.use("/api/archive", unless((req) => req.method === "GET" && !/^\/admin\//i.test(req.path)));
  app.use(["/api/feed/mine", "/api/projects/:id/rotation"], refusedLimiter);
}

module.exports = {
  SITE_MAX, REFUSED_MAX, WRONG_SIGNATURE_MAX, countedAs, clientAddress,
  siteLimiter, signInLimiter, wrongSignatureLimiter, limitSignedRoutes
};
