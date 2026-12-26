/**
 * Static SPA build (no SSR, no Cloudflare worker) for Capacitor / Play Store.
 *
 *   npm run build:spa      -> dist/spa      (plain static site)
 *   npm run build:android  -> dist/android  (store build: --mode android)
 *
 * The Lovable web app keeps using vite.config.ts (TanStack Start). This file never touches it.
 * Store build (`--mode android`): __STORE_BUILD__ is true and the checkout URL is blanked at
 * compile time, so no payment link can end up in the bundle.
 */
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsconfigPaths from "vite-tsconfig-paths";
import { tanstackRouter } from "@tanstack/router-plugin/vite";

export default defineConfig(({ mode }) => {
  const store = mode === "android";
  return {
    plugins: [
      // Own generated tree: never overwrite src/routeTree.gen.ts, which the Start (web) build owns.
      tanstackRouter({
        target: "react",
        autoCodeSplitting: false,
        generatedRouteTree: "./src/routeTree.spa.gen.ts",
      }),
      react(),
      tailwindcss(),
      tsconfigPaths(),
    ],
    define: store
      ? {
          __SPA_BUILD__: "true",
          __STORE_BUILD__: "true",
          "import.meta.env.VITE_PRO_CHECKOUT_URL": JSON.stringify(""),
        }
      : { __SPA_BUILD__: "true", __STORE_BUILD__: "false" },
    build: {
      outDir: store ? "dist/android" : "dist/spa",
      emptyOutDir: true,
      sourcemap: false,
      target: "es2022",
    },
  };
});
