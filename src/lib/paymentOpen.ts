/** On its own so that the first script of every page (ErrorBoundary) does not carry the whole update guard. */
export function isPaymentLikelyInProgress(doc: Document): boolean {
  return doc.activeElement?.tagName === 'IFRAME' || !!doc.querySelector('iframe[src*="paypal"], iframe[name*="paypal"]');
}
