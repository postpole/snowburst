export function parseScores(json) {
  return validateScores(JSON.parse(json));
}

export function validateScores(list) {
  if (!Array.isArray(list) || !list.every(entry => entry && typeof entry.name === 'string' && Number.isSafeInteger(entry.score) && entry.score > 0)) {
    throw new Error('Unreadable leaderboard');
  }
  return list;
}

export function scoreAverages({ runs, scoreTotal, distanceTotal }) {
  return { runs, averageScore: runs ? scoreTotal / runs : null, averageDistance: runs ? distanceTotal / runs : null };
}

export function rankScore(list, entry) {
  const scores = [...list, entry].sort((a, b) => b.score - a.score).slice(0, 50);
  const index = scores.indexOf(entry);
  return { scores, rank: index < 0 ? null : index + 1, top: scores.slice(0, 10) };
}
