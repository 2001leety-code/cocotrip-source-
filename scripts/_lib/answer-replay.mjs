import { createHash } from 'node:crypto';
import { estimateGeminiCostUsd } from '../../api/_shared/apiPricing.js';

const model = 'claude-haiku-5-5';
const check = /^CHECK \| status=(?:answer|partial|handoff|hello|thanks) \| lang=(?:en|ko|ja|zh) \| money=(?:yes|no) \| urgent=(?:yes|no) \| cancel=(?:yes|no) \| entries=(none|[A-Z]+-\d+(?:,[A-Z]+-\d+)*)$/;

function validate(answer, entries) {
  const match = typeof answer === 'string' && check.exec(answer);
  if (!match || (match[1] !== 'none' && !match[1].split(',').every(id => entries.some(e => e.id === id)))) {
    throw new Error('Invalid answer selection');
  }
  return answer;
}

// Synthetic JSON fixtures only. Put lang, channel, history and all visible entries on each row.
// The caller owns the Map, instruction version and single-attempt adapter (no retries/fallback).
export async function answerReplay(rows, { synthetic, version, cache, ask, report = console.log }, args = []) {
  if (synthetic !== true || typeof version !== 'string' || !version.trim()) throw new Error('Expected versioned synthetic fixtures');
  const pending = new Map();
  const keys = rows.map(row => {
    const input = { ...row, model };
    const { question, entries } = input;
    if (typeof question !== 'string' || !question.trim() || !Array.isArray(entries)) throw new Error('Invalid fixture');
    const key = createHash('sha256').update(JSON.stringify([version, input])).digest('hex');
    if (cache.has(key)) validate(cache.get(key), entries);
    else pending.set(key, input);
    return key;
  });
  const calls = pending.size;
  if (Array.isArray(args) && args.length === 1 && args[0] === '--real') {
    // Estimate only, using a full manual and a 200-token response per miss.
    report({ model, calls, estimatedUsd: estimateGeminiCostUsd(model, { total: 16700 * calls, output: 200 * calls, cached: 0 }) });
    if (calls > 200) throw new Error('Exceeded 200 calls');
    for (const [key, input] of pending) {
      const result = await ask(input);
      if (result.model !== model) throw new Error('Unexpected model');
      cache.set(key, validate(result.answer, input.entries));
    }
  } else if (calls) {
    throw new Error('Replay miss: ' + calls);
  }
  return keys.map(key => cache.get(key));
}
