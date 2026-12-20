// Module hooks for tests that load the app's server modules outside Next: `@/x` resolves to the
// repo, the app's .js files load as ES modules, and googleapis and next/server are swapped for
// in-memory fakes (fakeGoogle.mjs, fakeNext.mjs). pdf-lib, when not installed, becomes a stub
// whose use throws (the quote PDF is then reported as not attached). Registered by register.mjs.

const ROOT = new URL('../../', import.meta.url).href;
const FAKES = { googleapis: './fakeGoogle.mjs', 'next/server': './fakeNext.mjs' };

export async function resolve(specifier, context, next) {
  if (FAKES[specifier]) return { url: new URL(FAKES[specifier], import.meta.url).href, shortCircuit: true };
  if (specifier.startsWith('@/')) {
    const url = new URL(specifier.slice(2), ROOT).href;
    return { url: /\.m?js$/.test(url) ? url : `${url}.js`, shortCircuit: true };
  }
  try {
    return await next(specifier, context);
  } catch (err) {
    if (specifier === 'pdf-lib') return { url: new URL('./noPdfLib.mjs', import.meta.url).href, shortCircuit: true };
    throw err;
  }
}

export async function load(url, context, next) {
  if (url.startsWith(ROOT) && url.endsWith('.js') && !url.includes('/node_modules/')) {
    return { ...(await next(url, { ...context, format: 'module' })), format: 'module', shortCircuit: true };
  }
  return next(url, context);
}
