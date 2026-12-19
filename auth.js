/**
 * Sign-in for the gallery: NIIT SSO (Microsoft Entra ID via NIIT's LoginService) + a signed session cookie.
 *
 * Flow: the browser gets a one-time code from Microsoft and posts it to /api/auth/callback. We exchange it
 * with LoginService *server-side* (so the identity can't be faked by the browser), store the user, and set
 * an HttpOnly cookie. API routes then read the verified user with requireUser.
 */
const crypto = require('crypto');
const fetch = require('node-fetch');

const COOKIE = 'aoi_session';
const SESSION_HOURS = 12;

// Set SESSION_SECRET in .env so sign-ins survive a restart; without it a random one is used per run.
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const secretIsEphemeral = !process.env.SESSION_SECRET;

// Which LoginService exchanges codes for each registered callback URL
const SSO_TARGETS = {
  [process.env.SSO_REDIRECT_URI_DEV || 'http://localhost:4200/callback']:
    process.env.SSO_LOGIN_SERVICE_DEV || 'https://connectnec.niit.com/login/api/LoginService',
  [process.env.SSO_REDIRECT_URI_PROD || 'https://noah.niit.com/art_of_impact/callback']:
    process.env.SSO_LOGIN_SERVICE_PROD || 'https://tread.niit.com/login/api/LoginService',
};

const hmac = (data) => crypto.createHmac('sha256', SECRET).update(data).digest('base64url');

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + hmac(body);
}

function verifyToken(token) {
  if (typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const a = Buffer.from(mac);
  const b = Buffer.from(hmac(body));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    return payload.exp > Date.now() ? payload : null;
  } catch (e) {
    return null;
  }
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

// Was the browser's request HTTPS? IIS/ARR marks SSL requests with an X-ARR-SSL header.
const isHttps = (req) => req.secure || !!req.headers['x-arr-ssl'] || req.headers['x-forwarded-proto'] === 'https';

const cookieOptions = (req, basePath) => ({ httpOnly: true, sameSite: 'lax', secure: isHttps(req), path: basePath });

function setSession(req, res, basePath, user) {
  const maxAge = SESSION_HOURS * 3600 * 1000;
  const token = signToken({ uid: user.id, email: user.email, name: user.name, exp: Date.now() + maxAge });
  res.cookie(COOKIE, token, { ...cookieOptions(req, basePath), maxAge });
}

function clearSession(req, res, basePath) {
  res.clearCookie(COOKIE, cookieOptions(req, basePath));
}

/** The signed-in user ({ id, email, name }) from the session cookie, or null. */
function currentUser(req) {
  const p = verifyToken(readCookie(req, COOKIE));
  return p ? { id: p.uid, email: p.email, name: p.name } : null;
}

/** Route guard: 401 unless signed in; otherwise sets req.user. */
function requireUser(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in' });
  req.user = user;
  next();
}

const httpError = (status, message) => Object.assign(new Error(message), { status });

/** Exchange a Microsoft sign-in code via NIIT's LoginService. Resolves to { email, name }. */
async function exchangeCode({ code, state, redirectUri }) {
  const loginService = SSO_TARGETS[redirectUri];
  if (!loginService) throw httpError(400, 'Unknown redirectUri: ' + redirectUri);

  const resp = await fetch(loginService + '/Auth_AzureAuth2', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, state, redirectUri }),
    timeout: 15000,
  });
  const text = await resp.text();
  if (!resp.ok) throw httpError(resp.status === 401 ? 401 : 502, `LoginService ${resp.status}: ${text.slice(0, 300)}`);

  let r;
  try { r = JSON.parse(text); } catch (e) {
    r = decodeJwt(text.trim().replace(/^"|"$/g, '')); // some services reply with a bare token
    if (!r) throw httpError(502, 'LoginService returned non-JSON: ' + text.slice(0, 200));
  }
  if (r?.success === false || r?.status === false) {
    throw httpError(401, 'LoginService refused the code: ' + (r.error || r.message || r.Message || JSON.stringify(r).slice(0, 200)));
  }

  const { email, name } = findProfile(r);
  if (!email) throw httpError(502, 'LoginService reply had no email. Fields: ' + fieldPaths(r).join(', '));
  return { email: email.toLowerCase(), name };
}

// ── Reading the user out of LoginService's reply ─────────────────────────
// Its shape differs between services/environments (email, Email, data.EmailId, userPrincipalName,
// or a JWT whose claims hold them), so look for the first email-like value and a display name anywhere.
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const EMAIL_KEY = /mail|upn|principal|username|login/i;
const NAME_KEY = /^(name|full_?name|display_?name|user_?name_?full|employee_?name)$/i;

function decodeJwt(token) {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3) return null;
  try { return JSON.parse(Buffer.from(parts[1], 'base64url').toString()); } catch (e) { return null; }
}

function findProfile(reply) {
  let email = '', name = '', given = '', family = '';
  const walk = (o, depth) => {
    if (!o || typeof o !== 'object' || depth > 5) return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === 'string') {
        const s = v.trim();
        if (!email && EMAIL_KEY.test(k) && EMAIL_RE.test(s)) email = s;
        else if (!name && NAME_KEY.test(k) && s && !EMAIL_RE.test(s)) name = s;
        else if (/^given_?name$|^first_?name$/i.test(k)) given ||= s;
        else if (/^family_?name$|^last_?name$|^surname$/i.test(k)) family ||= s;
        else if (s.split('.').length === 3 && s.length > 40) walk(decodeJwt(s), depth + 1); // token with claims
      } else {
        walk(v, depth + 1);
      }
    }
  };
  walk(reply, 0);
  return { email, name: name || [given, family].filter(Boolean).join(' ') };
}

// "data.user.Email, token, …" — field names only (no values), for the log when no email is found
function fieldPaths(o, prefix = '', out = []) {
  if (o && typeof o === 'object') {
    for (const [k, v] of Object.entries(o)) {
      if (out.length >= 30) break;
      if (v && typeof v === 'object') fieldPaths(v, prefix + k + '.', out);
      else out.push(prefix + k);
    }
  }
  return out;
}

module.exports = { SESSION_HOURS, SSO_TARGETS, secretIsEphemeral, setSession, clearSession, currentUser, requireUser, exchangeCode };
