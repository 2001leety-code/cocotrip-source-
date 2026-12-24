// Kept apart from passengerCap.js, which every page loads first: only the plan page and the inquiry API need this.

/**
 * Guests in an AI plan: pax, or adults plus children, or 2 when the plan does not say.
 * The plan page and the inquiry API both count with this, so a party of 8 is over the Staria cap on both.
 * @param {Record<string, unknown>|null|undefined} input
 * @returns {number}
 */
export function planPax(input) {
  const count = (value) => { const n = Math.floor(Number(value)); return n > 0 ? n : 0; };
  return count(input?.pax) || (count(input?.adults) && count(input?.adults) + count(input?.children)) || 2;
}
