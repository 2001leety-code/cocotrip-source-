// node --import ./hooks.mjs server.mjs : firebase-admin 을 가짜로, 바깥 통신은 가짜 PayPal 만.
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
const here = new URL('./', import.meta.url).href;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'harness-fake-firestore') return { url: pathToFileURL(`${process.env.HARNESS_ROOT || '/home/claude/cocotrip-source-'}/tests/helpers/fake-firestore.js`).href, shortCircuit: true };
    if (spec.startsWith('firebase-admin')) return { url: `${here}fakes/admin.mjs`, shortCircuit: true };
    return next(spec, ctx);
  },
});
