import fs from 'node:fs/promises';
import path from 'node:path';
import { parseScores, rankScore } from './public/js/leaderboard.js';

export async function openScoreStore(file) {
  let scores = [];
  try {
    scores = parseScores(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  let pending = Promise.resolve();
  return {
    top: () => scores.slice(0, 10),
    submit(entry) {
      const operation = pending.then(async () => {
        const existing = entry.runId && scores.find(item => item.runId === entry.runId);
        if (existing) return { rank: scores.indexOf(existing) + 1, top: scores.slice(0, 10) };
        const result = rankScore(scores, entry);
        if (result.rank !== null) {
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.writeFile(file + '.tmp', JSON.stringify(result.scores));
          await fs.rename(file + '.tmp', file);
          scores = result.scores;
        }
        return { rank: result.rank, top: result.top };
      });
      pending = operation.catch(() => {});
      return operation;
    },
  };
}
