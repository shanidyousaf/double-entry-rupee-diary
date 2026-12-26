# Zbook 1.0 — release checklist

Tick in order. "🔒" = needs you (account, key, legal identity). I can't do those for you.

## A. Repo & backend (do first)
- [ ] 🔒 Copy this bundle into the repo, `npm install`, commit, push (Lovable syncs the branch)
- [ ] 🔒 Supabase **DEV project**: run migrations `20261220000000_zbook_core.sql`, `…20261220000100_zbook_entitlements.sql`, `…20261221000000_zbook_account_deletion.sql` (Lovable's AGENTS.md prefers schema changes via Lovable — paste the three SQL files in its chat or the Supabase SQL editor); run `supabase/tests/zbook_core.test.sql` **only on dev** → `ALL TESTS PASSED`
- [ ] 🔒 Repeat the 3 migrations on **production** (never run the test file there)
- [ ] Auth → Email: enable email OTP, template shows `{{ .Token }}`; test sign-in end-to-end from a phone
- [ ] Decide who gets Cloud Sync in 1.0: new users get a 30-day trial automatically; later grant Pro with the SQL in `ZBOOK_DB.md` (no in-app purchase in this build)
- [ ] `npm run lint` (only old Lovable files complain), `npx tsc --noEmit -p .`, `npm test` all pass

## B. Legal pages
- [ ] 🔒 Fill `play-store/legal-values.json` (name, email, grievance contact, data region, backup retention)
- [ ] `pip install markdown && python3 play-store/build_pages.py` → creates `public/privacy.html` + `public/delete-account.html`
- [ ] Commit/push; open `https://zbooklive.com/privacy.html` and `/delete-account.html` in a browser (both must load without login)
- [ ] 🔒 Have the policy read by someone you trust (or a lawyer); I'm not a lawyer

## C. Android build
- [ ] Node 24, Android Studio, JDK 21 (see `ANDROID_BUILD.md`)
- [ ] `npm run build:android && npx cap sync android`
- [ ] `grep -ciE "upgrade to zbook pro|pro plans open|zbook pro keeps" dist/android/assets/*.js` → all `0`
- [ ] Run the **device checklist** in `ANDROID_BUILD.md` on ≥2 real phones (one older Android, one new): offline, backup share, restore, camera/QR, UPI app opens, OTP sign-in, account deletion, rotate, back button
- [ ] In Studio: **Build ▸ Analyze APK** on the release build → check merged manifest has only INTERNET + CAMERA (no AD_ID, no storage permissions)
- [ ] 🔒 Create the upload keystore, **back it up in 2 places**; bump `versionCode`; build the signed `.aab`

## D. Play Console setup (new app)
- [ ] 🔒 Developer account verified (identity + phone + device verification); app created with package `com.zbook.app`
- [ ] Store listing from `LISTING.md`; graphics from `store-assets/` (icon 512, feature graphic, ≥4 screenshots); Malayalam listing optional
- [ ] App content: privacy policy URL · ads = No · app access · target audience 18+ · content rating (IARC) · **Data safety** from `DATA_SAFETY.md` incl. deletion URL · financial features · government/health = No
- [ ] Pricing & distribution: free, countries (start with India), contains ads = No
- [ ] Release → **Closed testing** → upload `.aab` (accept Play App Signing) → testers group → release notes → *Send for review*

## E. Closed test (14 days) — see `TESTER_PLAN.md`
- [ ] ≥15 testers opted in and installed; clock started
- [ ] Mid-test fixes shipped as 1.0.1 (increase `versionCode`)
- [ ] 12+ opted in continuously for 14 days → **Apply for production**

## F. Production
- [ ] Promote the tested release to Production (staged rollout 20% → 50% → 100%)
- [ ] Watch *Android vitals* (crashes/ANR) and reviews daily for the first week
- [ ] Reply to reviews; keep `ZBOOK_DB.md`/policy in sync with any new data type

## G. After launch
- [ ] Re-do Data safety + policy before adding analytics, ads, Business features or in-app purchases (Play Billing)
- [ ] Back up the keystore and Supabase (`pg_dump`/Pro PITR) on a schedule
- [ ] Next version ideas: reconciliation UI, Business mode, payments via Play Billing, iOS
