const firstGapMs = 15 * 1000;
const longestGapMs = 5 * 60 * 1000;
const longestAskedMs = 60 * 60 * 1000;
const spread = 0.2;

export function askedWaitMs(response, now = Date.now()) {
  const value = response.headers.get('retry-after');
  if (!value) {
    return 0;
  }
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(Math.max(0, ms), longestAskedMs) : 0;
}

export function retryGaps({ random = Math.random } = {}) {
  let refusals = 0;
  return {
    succeeded() {
      refusals = 0;
    },
    afterRefusal(response) {
      const grown = Math.min(firstGapMs * 2 ** refusals, longestGapMs);
      refusals += 1;
      return Math.round(Math.max(grown, askedWaitMs(response)) * (1 + random() * spread));
    },
  };
}
