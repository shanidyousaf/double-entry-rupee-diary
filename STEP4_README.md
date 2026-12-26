# Step 4 — Play Store launch pack

- Application ID is now **`com.zbook.app`** (capacitor.config.ts, android/app/build.gradle, MainActivity package, strings.xml).
- **Account deletion** (Google Play requirement for apps with sign-in):
  `supabase/migrations/20261221000000_zbook_account_deletion.sql`, `CloudApi.deleteMyAccount()`,
  button + confirmation in `CloudSyncCard`, tests (SQL, e2e, UI).
- `play-store/`: `PRIVACY_POLICY.md`, `DELETE_ACCOUNT_PAGE.md`, `legal-values.json` (fill in), `build_pages.py`
  (→ `public/privacy.html`, `public/delete-account.html`), `DATA_SAFETY.md`, `LISTING.md`, `TESTER_PLAN.md`, `RELEASE_CHECKLIST.md`.
- `store-assets/`: 512 icon, 1024x500 feature graphic, 4 phone screenshots (1080x1920).
Start with `play-store/RELEASE_CHECKLIST.md`.
