# Closed-test tester plan (Zbook 1.0)

**What Google requires** (new personal developer accounts, per Play Console Help "App testing requirements for new personal developer accounts"): a closed test with **at least 12 testers opted in, continuously for at least 14 days**, then you click **Apply for production** on the Dashboard. A tester who opts out and back in has to start their 14 days again. Review usually takes ≤7 days, and Google can ask you to keep testing if engagement is too low.

**Target: recruit 20 (minimum 15)** so drop-outs never push you under 12. Add testers until the 12-count is safe **before** Day 0.

## 0. Before Day 0 (1–2 days)
1. Play Console → *Testing ▸ Closed testing ▸ Create track*. Upload the signed `.aab`, fill the app-content forms (privacy policy, Data safety, ads, content rating, target audience, financial features).
2. Testers list: create a **Google Group** (e.g. `zbook-testers@googlegroups.com`) and add that group as the tester list. Adding people later is then just "add to group", no new release.
3. Copy the **opt-in link** from the track (*Testers* tab). Each tester must open it **with the Google account they added**, tap *Become a tester*, then install from Play.
4. Make a simple feedback form (below). Keep a sheet: name · Gmail · opted-in date · installed ✔ · last used.

## 1. Who to invite (all must be 18+, with an Android phone)
Aim for a mix — more varied usage = better engagement story for the application:
- 5–6 family members and close friends (will actually use it daily)
- 4–5 of your freelance/accounting clients or fellow accountants (they judge the accounting)
- 3–4 colleagues from Kerala / Malayalam WhatsApp or Telegram groups (finance, freelancers)
- 3–4 from tester communities as a **safety buffer only** (real people, not paid fake accounts — do not buy "guaranteed testers": Google can reject for no real engagement)

## 2. Invite message (copy-paste; WhatsApp)
**Malayalam + English**
> നമസ്കാരം! ഞാൻ ഉണ്ടാക്കിയ *Zbook* (വ്യക്തിഗത കണക്ക് സൂക്ഷിക്കുന്ന ആപ്പ്, ₹) Play Store-ൽ ടെസ്റ്റ് ചെയ്യാൻ സഹായിക്കാമോ? 14 ദിവസം ആപ്പ് ഫോണിൽ നിലനിർത്തി ഇടയ്ക്ക് ഉപയോഗിച്ചാൽ മതി — ഇത് 5 മിനിറ്റ് പണിയാണ്.
> 1) നിങ്ങളുടെ Gmail എനിക്ക് അയക്കൂ (ലിസ്റ്റിൽ ചേർക്കാൻ)
> 2) ഞാൻ അയക്കുന്ന ലിങ്ക് ആ Gmail-ൽ തുറന്ന് "Become a tester" അമർത്തി ആപ്പ് ഇൻസ്റ്റാൾ ചെയ്യൂ
> 3) 14 ദിവസം **അൺഇൻസ്റ്റാൾ ചെയ്യരുത്, ടെസ്റ്റർ ആയി തുടരണം**; ആഴ്ചയിൽ 2–3 തവണ ഒരു ചെലവ്/വരവ് ചേർത്ത് നോക്കൂ
> 4) എന്തെങ്കിലും തെറ്റോ സംശയമോ തോന്നിയാൽ ഈ ഫോമിൽ എഴുതൂ: {{FORM_LINK}}
> നന്ദി! 🙏
>
> Hi! I built *Zbook*, a personal accounts app (₹). Could you help test it for 14 days? Send me your Gmail, open the link I send with that account, tap "Become a tester", install, and **keep it installed and stay opted in for 14 days**. Use it 2–3 times a week and tell me anything odd in this form: {{FORM_LINK}}

## 3. Day-by-day schedule
| Day | You do | Testers do |
|---|---|---|
| −3 to −1 | Build `.aab`, upload to closed track, forms done, group created | — |
| **0** | Send invites; track opt-ins until **≥ 15 opted in and installed** (the 14-day clock for each tester starts at their own opt-in) | Opt in, install |
| 1 | Reminder to anyone not installed | Add first transactions |
| 2–3 | Daily glance at the console: *Testers* count. Send the **task of the week** (below) | |
| 7 | Mid-test check: count opted-in (must stay ≥12), read form replies, fix real bugs, upload **1.0.1** to the same track if needed (testers update automatically) | Task 2 |
| 10 | Nudge quiet testers personally | Task 3 |
| 14 | Confirm ≥12 still opted in for the **full 14 days** (the earliest day you can be sure is 14 days after the 12th tester opted in) | |
| 15+ | Console shows "Apply for production" → submit the application | |

**Tasks to give testers (each also exercises a feature the review will ask about):**
1. Add 3 entries (an expense, an income, a cash withdrawal) and check the Dashboard.
2. Open Reports; compare P&L and Balance Sheet with what you entered. Download a backup and save it to Drive.
3. Try *Scan & Pay* with any UPI QR (don't pay unless you want to), edit and delete an entry, import the sample CSV.
Optional for 3–4 testers: sign in to Cloud Sync, upload, then delete the account.

## 4. Feedback form (Google Form) — 8 questions
1. Phone model + Android version  2. Did install/opening work? (Y/N + notes)  3. Which features did you use? (checklist)
4. Did the totals/reports match your expectation? 5. Anything confusing? 6. Did anything crash or look broken? (screenshot)
7. Would you use this for your own money? why/why not  8. One thing to improve.

## 5. Keeping the count safe
- Don't ask testers to remove the app. Opt-out resets their clock.
- If someone drops, add 2 more right away and extend the test until 12 are continuously opted in for 14 days.
- Reply to every form entry within a day and note what you changed — you need this for the application.
- Engagement matters as much as the head-count: ask them to open the app on several different days.

## 6. "Apply for production" — answer drafts (edit with your real numbers)
**About your closed test**
- *Ease of recruiting:* "Moderately easy — recruited via family, clients and professional WhatsApp groups."
- *Engagement:* "N testers installed and kept the app for 14+ days; most used the ledger, reports and backup; X used Scan & Pay and Y tried Cloud Sync."
- *Feedback and how collected:* "A Google Form plus direct messages; N responses."

**About your app**
- *Audience:* Adults in India who want to keep accurate personal books (salaried, freelancers, families).
- *Value:* "Real double-entry bookkeeping for personal money, simple enough for non-accountants, offline-first and private by default."
- *First-year installs:* choose the lowest range realistically (e.g. 100–1K) — don't inflate.

**About production readiness**
- "Fixed <list of real fixes>; verified backup/restore, offline use and account deletion on N device models; privacy policy, data safety and account-deletion page are live."
