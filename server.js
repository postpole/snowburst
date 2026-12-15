import express from 'express';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8080;
// Behind Caddy in production we only listen on loopback; locally this is also fine.
const HOST = process.env.HOST || '127.0.0.1';
const DATA_FILE = path.join(__dirname, 'data', 'scores.json');
const MAX_SCORES = 50;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback'); // Caddy forwards X-Forwarded-For
app.use(express.json({ limit: '2kb' }));

// Three.js served straight from node_modules (only the folders the client needs).
const threeRoot = path.join(__dirname, 'node_modules', 'three');
app.use('/vendor/three/build', express.static(path.join(threeRoot, 'build'), { maxAge: '7d' }));
app.use('/vendor/three/examples/jsm', express.static(path.join(threeRoot, 'examples', 'jsm'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// ---------- tiny JSON-file leaderboard ----------
let scores = [];
try {
  scores = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
  if (!Array.isArray(scores)) scores = [];
} catch { scores = []; }

let writing = Promise.resolve();
function persist() {
  writing = writing.then(() =>
    fs.mkdir(path.dirname(DATA_FILE), { recursive: true })
      .then(() => fs.writeFile(DATA_FILE + '.tmp', JSON.stringify(scores)))
      .then(() => fs.rename(DATA_FILE + '.tmp', DATA_FILE))
      .catch((e) => console.error('score write failed', e)));
}

const lastPost = new Map(); // ip -> timestamp (basic rate limit)

app.get('/api/scores', (_req, res) => {
  res.json(scores.slice(0, 10));
});

app.post('/api/scores', (req, res) => {
  const now = Date.now();
  const ip = req.ip || 'unknown';
  if (now - (lastPost.get(ip) || 0) < 3000) return res.status(429).json({ error: 'slow down' });
  lastPost.set(ip, now);

  let { name, score } = req.body || {};
  name = String(name || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 16) || 'Rider';
  score = Math.floor(Number(score));
  if (!Number.isFinite(score) || score < 1 || score > 1_000_000) return res.status(400).json({ error: 'bad score' });

  const entry = { name, score, at: now };
  scores.push(entry);
  scores.sort((a, b) => b.score - a.score);
  scores = scores.slice(0, MAX_SCORES);
  persist();
  res.json({ rank: scores.indexOf(entry) + 1, top: scores.slice(0, 10) });
});

app.get('/healthz', (_req, res) => res.send('ok'));

setInterval(() => { // keep the rate-limit map small
  const cutoff = Date.now() - 60_000;
  for (const [k, t] of lastPost) if (t < cutoff) lastPost.delete(k);
}, 60_000).unref();

app.listen(PORT, HOST, () => {
  console.log(`Snowburst running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
});
