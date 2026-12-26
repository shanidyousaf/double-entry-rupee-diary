# Step 3 — static SPA + Capacitor Android

New / changed files (copy into the repo, same paths):
- `index.html`, `src/main.tsx`, `src/globals.d.ts`, `vite.config.spa.ts`, `capacitor.config.ts`
- `src/routeTree.spa.gen.ts` (generated; the SPA's own route tree — `src/routeTree.gen.ts` is untouched)
- `src/routes/__root.tsx` (SPA-aware head/shell; web build behaves as before)
- `src/lib/platform.ts` (new), `src/lib/backup.ts` (share-sheet backup on Android), `src/lib/cloud-codec.ts`,
  `src/components/finance/CloudSyncCard.tsx` (store-safe copy, no upgrade link)
- `package.json` / `package-lock.json` (Capacitor 9, @capacitor/filesystem + share, fontsource, pg + @types/pg dev)
- `eslint.config.js`, `tsconfig.json`, `.gitignore`
- `android/` (Capacitor project: Zbook icons/splash, camera permission, release signing hook)
- `store-assets/` (512px Play icon, 1024x500 feature graphic)
- tests: `src/test/platform.test.ts`, `src/test/store-build.test.tsx`
- `ANDROID_BUILD.md` — exact steps for `cap sync` and the signed `.aab`

Commands: `npm run build:spa`, `npm run build:android`, `npm run cap:sync`, `npm run cap:open`.
