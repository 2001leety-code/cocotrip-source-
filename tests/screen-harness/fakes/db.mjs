import { createFakeFirestore } from 'harness-fake-firestore';
export const db = createFakeFirestore({});
db.settings = () => {}; db.projectId = 'fake';
if (!db.batch) db.batch = () => { const ops = []; const b = { set: (r, d, o) => { ops.push(() => r.set(d, o)); return b; }, update: (r, d) => { ops.push(() => r.update(d)); return b; }, delete: (r) => { ops.push(() => r.delete()); return b; }, commit: async () => { for (const o of ops) await o(); } }; return b; };
