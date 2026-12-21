import fs from 'node:fs/promises';
import path from 'node:path';
import { rankScore, scoreAverages, validateScores } from './public/js/leaderboard.js';

export async function openScoreStore(file) {
  let scores = [];
  let totals = { runs: 0, scoreTotal: 0, distanceTotal: 0 };
  let seen = new Set();
  try {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Array.isArray(saved)) {
      scores = validateScores(saved);
      seen = new Set(scores.map(item => item.runId).filter(id => typeof id === 'string'));
    } else {
      scores = validateScores(saved?.scores);
      const stored = saved.totals;
      if (!stored || ![stored.runs, stored.scoreTotal, stored.distanceTotal].every(n => Number.isSafeInteger(n) && n >= 0) ||
        !Array.isArray(saved.seen) || !saved.seen.every(id => typeof id === 'string')) {
        throw new Error('Unreadable leaderboard statistics');
      }
      totals = stored;
      seen = new Set(saved.seen);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  let pending = Promise.resolve();
  const snapshot = () => ({ top: scores.slice(0, 10), stats: scoreAverages(totals) });
  return {
    top: () => snapshot().top,
    snapshot,
    submit(entry) {
      const operation = pending.then(async () => {
        if (entry.runId && seen.has(entry.runId)) {
          const index = scores.findIndex(item => item.runId === entry.runId);
          return { rank: index < 0 ? null : index + 1, ...snapshot() };
        }

        const result = rankScore(scores, entry);
        const measured = Number.isSafeInteger(entry.distance) && entry.distance >= 0;
        if (result.rank !== null || measured) {
          const updated = measured ? {
            runs: totals.runs + 1,
            scoreTotal: totals.scoreTotal + entry.score,
            distanceTotal: totals.distanceTotal + entry.distance,
          } : totals;
          const ids = [...seen];
          if (entry.runId) ids.push(entry.runId);
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.writeFile(file + '.tmp', JSON.stringify({ scores: result.scores, totals: updated, seen: ids }));
          await fs.rename(file + '.tmp', file);
          scores = result.scores;
          totals = updated;
          if (entry.runId) seen.add(entry.runId);
        }
        return { rank: result.rank, ...snapshot() };
      });
      pending = operation.catch(() => {});
      return operation;
    },
  };
}
