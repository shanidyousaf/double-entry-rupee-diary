# Play Console → App content → Data safety (answers for Zbook 1.0)

Answer from how the build really behaves. Re-check this sheet whenever you add an SDK, analytics, ads or a new
data type. Google compares the form with what the app does and with your privacy policy.

## Overview questions
| Question | Answer | Why |
|---|---|---|
| Does your app collect or share any of the required user data types? | **Yes** | Cloud Sync (optional) sends email + financial entries to your server |
| Is all of the user data collected by your app encrypted in transit? | **Yes** | HTTPS/TLS to Supabase only |
| Do you provide a way for users to request that their data is deleted? | **Yes** | In-app *Delete account & cloud data* + web page |
| Data deletion URL | `https://zbooklive.com/delete-account.html` | after you publish the page |
| Does the app let users create an account? (Account deletion section) | **Yes**, via email one-time code | in-app path: Tools ▸ Cloud Sync & Backup |

Data kept only on the phone (device-only mode, the camera frames, the JSON backup file) is **not "collected"**:
it never leaves the device (Google's definition of "collect" = transmitted off the device).
Data sent to your own backend/service provider that processes it for you is **collected but not "shared"**.

## Data types — mark ONLY these
### Personal info → **Email address**
- Collected: **Yes** · Shared: **No**
- Optional or required: **Optional** (only if the user chooses to sign in)
- Purposes: **App functionality**, **Account management**

### Financial info → **Other financial info**
(transaction amounts, balances, categories, notes, bank labels / optional last-4, loans, card bills)
- Collected: **Yes** · Shared: **No**
- Optional or required: **Optional** (only if Cloud Sync is turned on)
- Purposes: **App functionality**

### Everything else → leave unticked
| Category | Answer | Reason |
|---|---|---|
| Location (approximate / precise) | No | never requested |
| Personal info: name, user IDs*, address, phone, race, politics, etc. | No | *Supabase's internal user id is part of the account, covered by "Email address"/account management; do not add separate "User IDs" unless Google's wording for your console shows it is required (it asks about IDs used for tracking/ads: none) |
| Financial info: **User payment info**, **Purchase history**, **Credit score** | No | no payments in app, no card details collected |
| Health & fitness, Messages, Contacts, Calendar | No | |
| **Photos and videos** | No | camera frames are processed on-device to read a QR code, never stored or sent |
| Audio, Files and docs | No | backup file is created by the user and shared by the user via the OS share sheet |
| App activity, Web browsing | No | no analytics |
| App info and performance (crash logs, diagnostics) | No | no crash-reporting SDK in the Android build |
| Device or other IDs | No | no advertising ID, no device-ID collection |

## Declarations / other forms in App content
| Form | Answer |
|---|---|
| Privacy policy | `https://zbooklive.com/privacy.html` |
| Ads | **No ads** |
| App access | **All or some functionality is NOT restricted** — the whole app works without signing in. Add note: "Everything works without an account. Optional Cloud Sync uses an emailed one-time code; reviewers do not need it." |
| Target audience | **18 and over** (not for children; do not tick "appeals to children") |
| Content rating (IARC) | Category *Utility / Productivity*; answer **No** to violence, sex, language, controlled substances, gambling, user-generated sharing, location sharing, digital purchases. Expected rating: Everyone / 3+ |
| Financial features | Declare the app as **personal finance / expense tracking & bookkeeping**; it is NOT a loan, banking, payments, trading, crypto or insurance app (loans in Zbook are only entries the user records) |
| Government app / Health / News / COVID | No |
| Advertising ID | **Not used** (the manifest has no AD_ID permission; answer "No") |
| Data safety "Security practices": independent security review | No (leave unticked) |

## Things that would change these answers
- Adding Firebase/Crashlytics/Analytics → "App activity" / "Diagnostics" become **Yes**.
- Selling Pro inside the app → Play Billing, "Purchase history", payments declarations.
- Saving the QR scan image or sending it anywhere → "Photos and videos".
- Business/team features (invite members) → collected "name" etc. as you add them.
