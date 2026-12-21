import express from 'express';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { verifyRun } from './verify-run.js';
import { openScoreStore } from './score-store.js';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 8080);
// Behind Caddy in production we only listen on loopback; locally this is also fine.
const HOST = process.env.HOST || '127.0.0.1';
const DATA_FILE = process.env.SCORE_FILE || path.join(__dirname, 'data', 'scores.json');
const PAGES_ORIGIN = process.env.LEADERBOARD_WEB_ORIGIN || 'https://postpole.github.io';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback'); // Caddy forwards X-Forwarded-For
app.use('/api/scores', (req, res, next) => {
  res.vary('Origin');
  if (req.get('Origin') === PAGES_ORIGIN) {
    res.set('Access-Control-Allow-Origin', PAGES_ORIGIN);
    res.set('Access-Control-Allow-Methods', 'GET, POST');
    res.set('Access-Control-Allow-Headers', 'Content-Type');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use('/api/scores', express.json({ limit: '1mb' }));

// Three.js served straight from node_modules (only the folders the client needs).
const threeRoot = path.join(__dirname, 'node_modules', 'three');
app.use('/vendor/three/build', express.static(path.join(threeRoot, 'build'), { maxAge: '7d' }));
app.use('/vendor/three/examples/jsm', express.static(path.join(threeRoot, 'examples', 'jsm'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// ---------- tiny JSON-file leaderboard ----------
const board = await openScoreStore(DATA_FILE);

let verifying = 0;
const lastPost = new Map(); // ip -> timestamp (basic rate limit)

app.get('/api/scores', (req, res) => {
  res.json(req.query.summary === '1' ? board.snapshot() : board.top());
});

app.post('/api/scores', async (req, res) => {
  const now = Date.now();
  const ip = req.ip || 'unknown';
  if (now - (lastPost.get(ip) || 0) < 3000) return res.status(429).json({ error: 'slow down' });
  lastPost.set(ip, now);

  const { name: submittedName = '', score, replay } = req.body ?? {};
  if (typeof submittedName !== 'string') return res.status(400).json({ error: 'bad name' });
  const name = submittedName.replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 16) || 'Rider';
  if (!Number.isSafeInteger(score) || score < 1 || score > 1_000_000) return res.status(400).json({ error: 'bad score' });

  if (verifying >= 4) return res.status(503).json({ error: 'leaderboard busy' });
  verifying++;
  try {
    const verified = await verifyRun(replay);
    if (verified === null || verified.score !== score) return res.status(400).json({ error: 'run could not be verified' });
    const runId = createHash('sha256').update(JSON.stringify([replay.seed, replay.ticks, replay.changes])).digest('hex');
    res.json(await board.submit({ name, score: verified.score, distance: verified.distance, at: now, runId }));
  } catch (error) {
    console.error('Score write failed', error);
    res.status(503).json({ error: 'score storage unavailable' });
  } finally {
    verifying--;
  }
});

app.get('/healthz', (_req, res) => res.send('ok'));

setInterval(() => { // keep the rate-limit map small
  const cutoff = Date.now() - 60_000;
  for (const [k, t] of lastPost) if (t < cutoff) lastPost.delete(k);
}, 60_000).unref();

const server = app.listen(PORT, HOST, () => {
  console.log(`Snowburst running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${server.address().port}`);
});
