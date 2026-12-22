// Public API endpoint only; never put bearer tokens or API keys here.
// A Vercel deployment can provide /config.js before app.js loads with:
//   globalThis.PROTEUS_CONFIG = { API_BASE: 'https://...' };
// The fallback keeps the existing OpenKBS deployment working.
const configured = globalThis.PROTEUS_CONFIG?.API_BASE;
export const API_BASE = configured || 'https://gah5fh3m3cjiyupybtcr42tk2a0etyme.lambda-url.eu-central-1.on.aws/';
