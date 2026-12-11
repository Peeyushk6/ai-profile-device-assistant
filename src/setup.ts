// Setup global polyfills before any other imports
import { webcrypto } from 'node:crypto';

if (typeof (global as any).crypto === 'undefined') {
  (global as any).crypto = webcrypto;
}

// Polyfill fetch for OpenAI SDK (Node.js < 18)
if (typeof (global as any).fetch === 'undefined') {
  try {
    // Try undici first (built-in to Node.js >= 16)
    const { fetch: nodeFetch } = require('undici');
    (global as any).fetch = nodeFetch;
  } catch {
    try {
      // Fall back to node-fetch if available
      const nodeFetch = require('node-fetch');
      (global as any).fetch = nodeFetch.default || nodeFetch;
    } catch {
      console.warn(
        'Warning: No fetch polyfill available. OpenAI SDK may not work.',
      );
    }
  }
}
