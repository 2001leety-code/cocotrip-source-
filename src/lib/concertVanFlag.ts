/**
 * Concert Private Van switch (operator 2026-12-21): off unless the build sets `VITE_FEATURE_CONCERT_VAN=true`.
 * Off = no van section on /charter and no link to it anywhere a guest looks. The order API has its own
 * server switch (`CONCERT_VAN_ENABLED`, api/createPaypalOrder.js) — turn both on together.
 * No address override: a guest must never be able to open the van while it is off.
 */
export const CONCERT_VAN_ON = import.meta.env.VITE_FEATURE_CONCERT_VAN === 'true';
