// Public API endpoint only; never put bearer tokens or API keys here.
// The provider-specific value is supplied by the separately replaceable
// /config.js deployment file before app.js loads.
export const API_BASE = globalThis.PROTEUS_CONFIG?.API_BASE || '';
