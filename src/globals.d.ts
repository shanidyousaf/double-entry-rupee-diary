/**
 * Compile-time flag injected by vite.config.spa.ts (`--mode android` => true).
 * Undefined in the web/test builds. Always read it as `typeof __STORE_BUILD__ !== "undefined" && __STORE_BUILD__`
 * in the SAME module as the branch it guards, so the bundler can delete the web-only branch.
 */
declare const __STORE_BUILD__: boolean | undefined;

/** Compile-time flag: true in the static SPA builds (vite.config.spa.ts), undefined in the TanStack Start web build. */
declare const __SPA_BUILD__: boolean | undefined;
