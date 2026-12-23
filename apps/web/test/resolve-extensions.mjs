/**
 * Node ESM hook: resolve extensionless relative imports to `.js` after tsc.
 * Next.js/webpack wants extensionless imports in apps/web/src; node --test needs `.js`.
 */
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const hasExt = /\.[a-zA-Z0-9]+$/.test(specifier);
    if (!hasExt) {
      try {
        return await nextResolve(`${specifier}.js`, context);
      } catch {
        /* fall through */
      }
    }
  }
  return nextResolve(specifier, context);
}
