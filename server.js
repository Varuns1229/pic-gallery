/**
 * Art of Impact — Backend
 *
 * Serves the built frontend (./public, from frontend/) and a REST API that handles:
 *   - NIIT SSO sign-in (see auth.js) with a signed session cookie
 *   - Likes: one per signed-in user per post
 *   - Like counts per post
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const mysql = require('mysql2/promise');
const auth = require('./auth');

const app = express();
const PORT = process.env.API_PORT || 8080;
const DB_NAME = process.env.MYSQL_DATABASE || 'art_of_impact';
const BASE_PATH = process.env.BASE_PATH || '/art_of_impact'; // public URL prefix: https://noah.niit.com/art_of_impact/
// Local development only: DIRECT_LOGIN=true in .env signs everyone in as one local user, without NIIT SSO.
// Never set it on the live server.
const DIRECT_LOGIN = process.env.DIRECT_LOGIN === 'true';
const DIRECT_LOGIN_USER = { email: 'local.user@localhost', name: 'Local User' };
const FRONTEND_DIST = path.join(__dirname, 'public'); // written by `npm run build` in frontend/

// ── Middleware ────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());

// Every page and API route hangs off this router, mounted at BASE_PATH below.
const router = express.Router();

// "/art_of_impact" → "/art_of_impact/" so the page's relative URLs resolve under the prefix
app.use((req, res, next) => {
  if (req.path === BASE_PATH) return res.redirect(BASE_PATH + '/' + req.url.slice(req.path.length));
  next();
});

// Local convenience: http://localhost:8080/ → the prefixed app
app.get('/', (req, res) => {
  res.redirect(BASE_PATH + '/');
});

// ── MySQL connection pool ────────────────────────────────────────────────
const pool = mysql.createPool({
  host: process.env.MYSQL_HOST || 'localhost',
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  port: parseInt(process.env.MYSQL_PORT) || 3306,
  database: DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

// Post ids are the artwork file names used by the frontend, e.g. "m-pintu-1", "b-sandip-2"
const POST_ID_RE = /^[a-z0-9-]{1,64}$/;

// ── Helper: timestamped log lines (NSSM writes these to logs/out.log and logs/err.log) ──
function log(...args) {
  console.log(new Date().toISOString(), ...args);
}
function logError(...args) {
  console.error(new Date().toISOString(), ...args);
}

// ══════════════════════════════════════════════════════════════════════════
//  API ROUTES
// ══════════════════════════════════════════════════════════════════════════

/**
 * GET /api/health
 * Health check
 */
router.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch (err) {
    res.status(500).json({ status: 'error', database: 'disconnected', error: err.message });
  }
});

// ── Sign-in ───────────────────────────────────────────────────────────────

/** Remember the user in the users table and set the session cookie. Returns { id, email, name }. */
async function signIn(req, res, { email, name }) {
  await pool.query(
    'INSERT INTO users (email, name, last_login_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE name = IF(VALUES(name) <> \'\', VALUES(name), name), last_login_at = NOW()',
    [email, name]
  );
  const [[user]] = await pool.query('SELECT id, email, name FROM users WHERE email = ?', [email]);
  auth.setSession(req, res, BASE_PATH, user);
  log(`[auth] LOGIN   user="${user.name}" <${user.email}>`);
  return user;
}

/** POST /api/auth/direct — sign in without SSO. Exists only when DIRECT_LOGIN=true, and only for this computer. */
if (DIRECT_LOGIN) {
  router.post('/api/auth/direct', async (req, res) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
      return res.status(403).json({ error: 'Direct login only works on this computer' });
    }
    try {
      const user = await signIn(req, res, DIRECT_LOGIN_USER);
      res.json({ user: { email: user.email, name: user.name } });
    } catch (err) {
      logError('[auth] DIRECT LOGIN FAILED:', err.message);
      res.status(500).json({ error: 'Sign-in failed' });
    }
  });
}

/**
 * POST /api/auth/callback
 * Finish SSO: exchange Microsoft's one-time code via LoginService, remember the user, set the session cookie.
 * Body: { code, state, redirectUri }
 */
router.post('/api/auth/callback', async (req, res) => {
  const { code, state, redirectUri } = req.body || {};
  if (!code || !redirectUri) return res.status(400).json({ error: 'code and redirectUri are required' });

  try {
    const user = await signIn(req, res, await auth.exchangeCode({ code, state, redirectUri }));
    res.json({ user: { email: user.email, name: user.name } });
  } catch (err) {
    logError('[auth] LOGIN FAILED:', err.message);
    res.status(err.status === 400 || err.status === 401 ? err.status : 502).json({ error: 'Sign-in failed' });
  }
});

/** GET /api/auth/me — the signed-in user, or 401. */
router.get('/api/auth/me', auth.requireUser, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ user: { email: req.user.email, name: req.user.name } });
});

/** POST /api/auth/logout — end the session. */
router.post('/api/auth/logout', (req, res) => {
  auth.clearSession(req, res, BASE_PATH);
  res.json({ ok: true });
});

// ── Likes ─────────────────────────────────────────────────────────────────

/**
 * GET /api/likes
 * Like counts for every post that has at least one like, and which of them the signed-in user liked.
 *
 * Response:
 * {
 *   likes: { "m-pintu-1": { count: 5, liked: true/false }, ... }
 * }
 */
router.get('/api/likes', auth.requireUser, async (req, res) => {
  try {
    const [counts] = await pool.query(
      'SELECT post_id, COUNT(*) AS like_count FROM likes WHERE post_id IS NOT NULL GROUP BY post_id'
    );
    const [liked] = await pool.query(
      'SELECT post_id FROM likes WHERE user_id = ? AND post_id IS NOT NULL',
      [req.user.id]
    );
    const likedSet = new Set(liked.map((r) => r.post_id));

    const result = {};
    for (const row of counts) {
      result[row.post_id] = {
        count: row.like_count,
        liked: likedSet.has(row.post_id),
      };
    }

    res.set('Cache-Control', 'no-store');
    res.json({ likes: result });
  } catch (err) {
    logError('GET /api/likes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/likes
 * Like a post as the signed-in user. One like per user per post.
 * Body: { postId: "m-pintu-1" }
 *
 * - If already liked → returns current count (no duplicate)
 * - If new like → inserts, returns new count
 */
router.post('/api/likes', auth.requireUser, async (req, res) => {
  try {
    const { postId } = req.body || {};

    if (!postId) {
      return res.status(400).json({ error: 'postId is required' });
    }
    if (!POST_ID_RE.test(postId)) {
      return res.status(400).json({ error: 'Invalid postId' });
    }

    // Try to insert the like (unique post_id + user_id prevents duplicates)
    let isNewLike = false;
    try {
      const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim().slice(0, 45);
      const ua = req.headers['user-agent'] || '';

      await pool.query(
        'INSERT INTO likes (post_id, user_id, ip_address, user_agent) VALUES (?, ?, ?, ?)',
        [postId, req.user.id, ip, ua]
      );
      isNewLike = true;
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        // Already liked — that's fine
        isNewLike = false;
      } else if (err.code === 'ER_NO_REFERENCED_ROW_2') {
        // The session's user was deleted from the users table: end the session so they sign in again
        auth.clearSession(req, res, BASE_PATH);
        return res.status(401).json({ error: 'Not signed in' });
      } else {
        throw err;
      }
    }

    // Get updated count for this post
    const [countRows] = await pool.query('SELECT COUNT(*) AS cnt FROM likes WHERE post_id = ?', [postId]);
    const count = countRows[0].cnt;

    log(`[like] ${isNewLike ? 'NEW     ' : 'REPEAT  '}post=${postId} by="${req.user.name}" <${req.user.email}> post likes=${count}`);

    res.json({
      postId,
      count,
      liked: true,
      isNewLike,
    });
  } catch (err) {
    logError('POST /api/likes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * DELETE /api/likes
 * Remove the signed-in user's like from a post.
 * Body: { postId: "m-pintu-1" }
 */
router.delete('/api/likes', auth.requireUser, async (req, res) => {
  try {
    const { postId } = req.body || {};
    if (!postId) {
      return res.status(400).json({ error: 'postId is required' });
    }

    const [result] = await pool.query('DELETE FROM likes WHERE post_id = ? AND user_id = ?', [postId, req.user.id]);
    const [countRows] = await pool.query('SELECT COUNT(*) AS cnt FROM likes WHERE post_id = ?', [postId]);

    log(`[like] REMOVED post=${postId} by="${req.user.name}" <${req.user.email}> removed=${result.affectedRows} post likes=${countRows[0].cnt}`);

    res.json({
      postId,
      count: countRows[0].cnt,
      liked: false,
    });
  } catch (err) {
    logError('DELETE /api/likes error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── Frontend (Vite build) ────────────────────────────────────────────────
// Only the build in ./public is served. Hashed files in assets/ never change, so browsers may cache them for good.
router.use(express.static(FRONTEND_DIST, {
  setHeaders(res, filePath) {
    if (filePath.includes(path.sep + 'assets' + path.sep)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  },
}));

// Microsoft sends the browser back to <base>/callback — a page of the single-page app
router.get('/callback', (req, res) => {
  res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
});

app.use(BASE_PATH, router);

// ── Start server ─────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🎨 Art of Impact Gallery & Like API running!`);
  console.log(`   👉 Open in your browser: http://localhost:${PORT}${BASE_PATH}/`);
  console.log(`\n   API Endpoints:`);
  console.log(`     GET    ${BASE_PATH}/api/health`);
  console.log(`     POST   ${BASE_PATH}/api/auth/callback  { code, state, redirectUri }`);
  console.log(`     GET    ${BASE_PATH}/api/auth/me`);
  console.log(`     POST   ${BASE_PATH}/api/auth/logout`);
  console.log(`     GET    ${BASE_PATH}/api/likes              (signed in)`);
  console.log(`     POST   ${BASE_PATH}/api/likes              { postId }  (signed in)`);
  console.log(`     DELETE ${BASE_PATH}/api/likes              { postId }  (signed in)`);
  console.log('');

  if (DIRECT_LOGIN) {
    log('[auth] DIRECT_LOGIN is on: sign-in skips NIIT SSO. Never use this on the live server.');
  }
  if (auth.secretIsEphemeral) {
    logError('[auth] SESSION_SECRET is not set in .env — using a temporary one, so everyone is signed out on restart.');
  }
  if (!fs.existsSync(path.join(FRONTEND_DIST, 'index.html'))) {
    logError(`[web] ${FRONTEND_DIST} has no build: run \`npm run build\` in frontend/ — the site will 404 until then.`);
  }

  // Per-user likes need likes.user_id and the users table — added by `npm run init-db`
  pool.query("SHOW COLUMNS FROM likes LIKE 'user_id'")
    .then(([cols]) => {
      if (cols.length === 0) logError('[db] likes.user_id is missing: run `npm run init-db` to migrate the database.');
    })
    .catch((err) => logError('[db] could not check schema:', err.message));
});
