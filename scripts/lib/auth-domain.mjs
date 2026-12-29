// The address Google shows when a guest signs in is where Firebase's sign-in helper page lives, not the Firebase project name.
// vercel.json already passes cocotripkr.com/__/auth/* on to that helper, so the site can use its own domain for it.
// https://firebase.google.com/docs/auth/web/redirect-best-practices (option 3)
//
// Order that never breaks sign-in: 1) release the pass-through with USE_OWN_HOST = false, 2) add
// https://cocotripkr.com/__/auth/handler to the Google OAuth client (keep the old one), 3) open that handler on the live
// site and see Google accept it, and sign in to the end in the installed apps on a test phone with the new address,
// 4) release USE_OWN_HOST = true. To go back, set it to false; keep the pass-through.
// 2026-12-29: steps 1 and 2 are done (the old address is still there too).
// USE_OWN_HOST lives in vite.config.ts on purpose: a change in scripts/ alone does not make Vercel build the live site
// (scripts/vercel-ignore.sh), so neither the switch nor the way back would go live from here.
// Apple and LINE are not offered on the site today. Before showing either, add the same handler address there too.
export const HELPER_HOST = 'planning-with-ai-a0801.firebaseapp.com';
export const OWN_HOST = 'cocotripkr.com';

/**
 * Previews keep their own Firebase project, and any other value set in Vercel wins.
 * @param {{ VERCEL_ENV?: string, VITE_FIREBASE_AUTH_DOMAIN?: string }} env
 * @returns {string | undefined}
 */
export function liveAuthDomain(env, useOwnHost) {
  const configured = env.VITE_FIREBASE_AUTH_DOMAIN;
  // Values from Vercel can carry a line break (see src/lib/firebase-app.js), so compare without it.
  const known = (configured || '').trim() === HELPER_HOST;
  return useOwnHost && env.VERCEL_ENV === 'production' && known ? OWN_HOST : configured;
}
