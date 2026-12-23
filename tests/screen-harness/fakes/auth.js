// 로그인 상태 = localStorage.__fakeUser. window.__signIn(uid,email) / window.__signOut() 로 같은 화면에서 계정을 바꾼다.
const listeners = new Set();
const make = (u) => u && { ...u, displayName: u.displayName || u.uid, emailVerified: u.emailVerified !== false, isAnonymous: false, providerData: [{ providerId: 'google.com' }], metadata: {},
  getIdToken: async () => `fake.${btoa(JSON.stringify({ uid: u.uid, email: u.email, emailVerified: u.emailVerified })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`, getIdTokenResult: async () => ({ claims: {} }), reload: async () => {} };
const load = () => { try { return make(JSON.parse(localStorage.getItem('__fakeUser'))); } catch { return null; } };
const auth = { currentUser: null, authStateReady: async () => {} };
const emit = () => listeners.forEach((l) => l(auth.currentUser));
window.__signIn = (uid, email, extra = {}) => { localStorage.setItem('__fakeUser', JSON.stringify({ uid, email, ...extra })); auth.currentUser = load(); emit(); return uid; };
window.__signOut = () => { localStorage.removeItem('__fakeUser'); auth.currentUser = null; emit(); };
export const getAuth = () => auth;
export const onAuthStateChanged = (_a, cb) => { listeners.add(cb); setTimeout(() => { auth.currentUser = load(); if (listeners.has(cb)) cb(auth.currentUser); }, 150); return () => listeners.delete(cb); };
export const signOut = async () => window.__signOut();
const pop = async () => { const n = JSON.parse(localStorage.getItem('__nextUser') || '{"uid":"alice","email":"alice@example.test"}'); window.__signIn(n.uid, n.email); return { user: auth.currentUser }; };
export const signInWithPopup = pop, signInWithRedirect = pop, linkWithPopup = pop, signInAnonymously = async () => ({ user: null });
export const getRedirectResult = async () => null;
export const signInWithPhoneNumber = async () => ({ confirm: pop });
export class RecaptchaVerifier { render() {} clear() {} }
export class GoogleAuthProvider { setCustomParameters() {} addScope() {} }
export class OAuthProvider extends GoogleAuthProvider {}
