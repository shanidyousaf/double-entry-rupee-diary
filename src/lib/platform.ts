/**
 * Where is the app running?
 *
 * The Google Play build is a Capacitor-wrapped static SPA. In that build we show no
 * external payment/checkout links and no upgrade prompts (Play policy), and file
 * export goes through the Android share sheet because WebViews can't download blobs.
 *
 *  - build time: `vite build --mode android` defines __STORE_BUILD__=true (and blanks the checkout URL),
 *    so web-only branches are deleted from the store bundle -> STORE_BUILD;
 *  - run time: Capacitor injects `window.Capacitor` inside the native shell -> isNativeApp()
 *    (used for the share-sheet backup, which must follow the real platform).
 */

type CapacitorGlobal = { isNativePlatform?: () => boolean };

/** True inside the Capacitor native shell (Android/iOS). */
export function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  try {
    return cap?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

/**
 * True only in the Play Store build (`vite build --mode android`). A compile-time constant, so
 * the bundler removes every "web only" branch (upgrade link, pricing copy) from the store build.
 */
export const STORE_BUILD: boolean =
  typeof __STORE_BUILD__ !== "undefined" && __STORE_BUILD__ === true;

/** Kept as a function for call sites; same value as STORE_BUILD. */
export function isStoreBuild(): boolean {
  return STORE_BUILD;
}

/**
 * Link to buy/upgrade a plan, or "" when none should be shown.
 * Always "" in the store build — never steer users to an outside payment page from the app.
 */
export function upgradeUrl(): string {
  if (STORE_BUILD) return "";
  const url = (import.meta.env["VITE_PRO_CHECKOUT_URL"] as string | undefined) ?? "";
  return /^https:\/\//i.test(url) ? url : "";
}
