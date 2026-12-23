import { db } from './db.mjs';
export const getApps = () => [{ name: '[DEFAULT]', options: { projectId: 'fake' } }];
export const initializeApp = () => getApps()[0];
export const cert = (x) => x;
export const getFirestore = () => db;
export const getStorage = () => ({ bucket: () => ({ file: () => ({ save: async () => {}, getSignedUrl: async () => [''], exists: async () => [false] }) }) });
export const getAuth = () => ({ verifyIdToken: async (t) => {
  if (!t.startsWith('fake.')) throw new Error('bad token');
  const u = JSON.parse(Buffer.from(t.slice(5), 'base64url').toString());
  return { uid: u.uid, email: u.email, email_verified: u.emailVerified !== false, firebase: { sign_in_provider: 'google.com' }, auth_time: Date.now() / 1000 };
}, getUserByEmail: async () => { throw Object.assign(new Error('none'), { code: 'auth/user-not-found' }); } });
export { FieldValue } from 'harness-fake-firestore';
export class Timestamp { constructor(s, n) { this.seconds = s; this.nanoseconds = n; } static fromDate(d) { return d; } static fromMillis(m) { return new Date(m); } static now() { return new Date(); } toMillis() { return this.seconds * 1000; } toDate() { return new Date(this.toMillis()); } }
export const FieldPath = { documentId: () => '__name__' };
export default {};
