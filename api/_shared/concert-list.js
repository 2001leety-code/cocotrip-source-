/** The concerts the van is sold from (src/data/kpopConcerts.json), read by the order and the charge. vercel.json includeFiles ships it with both. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The list, or null when it cannot be read: then this product is refused, and no other one opens the file. */
export function loadConcerts() {
  for (const root of [join(dirname(fileURLToPath(import.meta.url)), '..', '..'), process.cwd()]) {
    try {
      return JSON.parse(readFileSync(join(root, 'src', 'data', 'kpopConcerts.json'), 'utf-8'));
    } catch (err) {
      console.error('[concert-list] not readable:', err.message);
    }
  }
  return null;
}
