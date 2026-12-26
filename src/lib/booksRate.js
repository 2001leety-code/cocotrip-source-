/**
 * booksRate.js: the lowest won-per-dollar rate used by the sales, settlement and briefing screens.
 *
 * This is not the price guests pay by. Guest prices use the price book rate (pricing_spec.json).
 * Operator rule of 2026-05-13: use the live rate, but never below this number; when the live rate
 * cannot be read, use this number too. Change it here and every admin screen follows.
 * Plain JS so that both the server (api/) and the screens (src/) read the same file.
 */
export const BOOKS_RATE_FLOOR = 1450;
