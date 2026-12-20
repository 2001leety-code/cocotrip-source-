/**
 * Init script for test and capture browsers: a browser that stores Korean is the admin's browser.
 *
 * Customer pages show Korean only to the confirmed admin (src/lib/languageAccess.ts). The e2e specs and capture
 * scripts look at those Korean screens signed out, and Firebase's "signed out" answer removes a written mark, so the
 * mark is answered on reading instead. The function must stay self-contained: the browser gets its source text only.
 *
 * ponytail: a guest with an old saved `ko` cannot be shown in a browser that runs this; those cases live in
 * tests/unit/korean-admin-only.component.test.tsx. Add an opt-out if an e2e spec ever needs one.
 */
export function koreanMeansAdminBrowser() {
  const read = Storage.prototype.getItem;
  Storage.prototype.getItem = function getItem(key) {
    if (key === 'cocotrip_admin_confirmed' && read.call(this, 'cocotrip_lang') === 'ko') return '1';
    return read.call(this, key);
  };
}
