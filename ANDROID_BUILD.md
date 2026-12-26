# Zbook — Android (Google Play) build

The Play Store app is the same React code, built as a **static SPA** (no server, no Cloudflare worker)
and wrapped by **Capacitor**. The Lovable web app is unchanged (`npm run build` still uses TanStack Start).

| | Web (Lovable) | Android |
|---|---|---|
| Vite config | `vite.config.ts` | `vite.config.spa.ts` |
| Entry | TanStack Start SSR | `index.html` + `src/main.tsx` |
| Build | `npm run build` | `npm run build:android` → `dist/android` |
| Upgrade link / pricing copy | shown (if `VITE_PRO_CHECKOUT_URL` set) | **removed from the bundle** |
| Backup button | file download | Android share sheet (Drive / Files / WhatsApp…) |
| Fonts | Google Fonts | bundled (works offline, no Google request) |

## What the store build does and does not contain
- `--mode android` sets the compile-time flag `__STORE_BUILD__ = true` and blanks `VITE_PRO_CHECKOUT_URL`.
  Every web-only branch (upgrade button, "Zbook Pro", "Pro plans open soon", renew wording) is deleted by the
  bundler. Check any time: `grep -ciE "upgrade to zbook pro|pro plans open|zbook pro keeps" dist/android/assets/*.js` → `0`.
- Cloud Sync still works for signed-in accounts that have an active trial/plan. If it isn't active the app shows a
  neutral read-only notice (no link, no price). Free = local storage + JSON backup/restore, unchanged.
- The app never sells anything. If you later sell Pro **inside** the app you must use Google Play Billing; selling it
  outside and linking to it from the app is what Play policy restricts, so keep this build link-free.
- Scan & Pay opens UPI apps and merchants' own sites (`MerchantQuickLaunch`); that is a feature, not payment steering
  for Zbook, but mention it in the review notes if asked.

## One-time setup (your computer)
1. **Node 24+** (Capacitor 9 CLI requires it): `node -v`
2. **Android Studio** (current stable; bundles JDK 21 and the SDK manager). Install *Android SDK Platform 37* and
   *Build-Tools* when it asks. JDK must be 21.
3. In the repo: `npm install`
4. `.env` must contain `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (Lovable Cloud writes it). They are
   compiled into the app, so build only after they are present.
5. Supabase → Authentication → Email: enable **email OTP** and make the "Magic Link"/"Confirm signup" template show
   the 6-digit code (`{{ .Token }}`). No redirect URL is needed for code sign-in.

## Every release
```bash
npm run build:android          # static build -> dist/android (store flags on)
npx cap sync android           # copies dist/android into android/ and updates plugins
npx cap open android           # opens Android Studio
```
(`npm run cap:sync` = the first two lines.)

Test on a phone before uploading: connect a device (USB debugging) and press ▶ in Android Studio, or
`npx cap run android`.

### Build the signed .aab in Android Studio
1. **Bump the version**: in `android/app/build.gradle` change `versionCode` default (1 → 2 → 3 …; Play rejects a repeat)
   and `versionName`; or pass `-PzVersionCode=2 -PzVersionName=1.0.1`.
2. **Build ▸ Generate Signed App Bundle / APK… ▸ Android App Bundle ▸ Next.**
3. *Create new…* key store (first time only) → save `zbook-upload-key.jks` somewhere **safe and backed up**;
   alias `zbook-upload`; strong passwords. Tick *Remember passwords* only on your own machine.
4. Choose **release** ▸ Finish. Output:
   `android/app/release/app-release.aab` (Studio shows a "locate" link).

### Or from the command line (after creating the key once)
```bash
cp android/keystore.properties.example android/keystore.properties   # fill in; git-ignored
cd android && ./gradlew bundleRelease -PzVersionCode=2 -PzVersionName=1.0.1
# -> android/app/build/outputs/bundle/release/app-release.aab
```
First create the key with:
`keytool -genkeypair -v -keystore zbook-upload-key.jks -alias zbook-upload -keyalg RSA -keysize 2048 -validity 10000`

### Upload
Play Console → your app → *Testing ▸ Closed testing* → *Create release* → upload the `.aab`. Enrol in
**Play App Signing** (default). The key you made is only the *upload* key.
New personal developer accounts need a closed test with **≥12 testers opted in for 14 continuous days** before
Production can be requested — recruit 15–20.

## Things that are permanent / easy to get wrong
- **Application ID `com.zbook.app`** (in `capacitor.config.ts` and `android/app/build.gradle`) can never change
  after the first upload. Change it **before** the first upload if you want another one (then `npx cap sync android`
  and edit `namespace`/`applicationId`, `strings.xml`, and the Java package folder if Studio asks).
- Never commit `keystore.properties`, `*.jks`. Lose the upload key = key-reset request to Google.
- After changing any web code you must rerun `npm run build:android && npx cap sync android` — Android Studio
  does not rebuild the web part.
- `android/app/src/main/assets/public` is generated (git-ignored). Everything else under `android/` is committed.

## Device test checklist (I could not run these here — no Android SDK/device in my workspace)
- [ ] Fresh install opens, shows Dashboard offline (airplane mode).
- [ ] Add / edit / delete a transaction, close app, reopen: data still there.
- [ ] Tools ▸ *Download backup* opens the share sheet; save to Drive; *Restore from file* picks that file.
- [ ] Scan & Pay: camera permission prompt appears, QR scan works, UPI app opens.
- [ ] Email code sign-in (needs Supabase OTP), upload books, edit on phone, check totals; then Tools ▸ Delete account & cloud data works.
- [ ] Back button: closes dialogs / leaves app sensibly; rotate; dark mode.
- [ ] Release `.aab` installed via *internal testing* behaves like the debug build.

## Browser preview of the exact store bundle
`npm run build:android && npx vite preview --config vite.config.spa.ts --outDir dist/android`
