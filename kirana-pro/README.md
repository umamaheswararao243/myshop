# Kirana Pro — HTML/CSS/JavaScript + Firebase Realtime Database

## Included
- Vanilla HTML/CSS/JavaScript responsive shop dashboard.
- Firebase Authentication (email/password).
- Firebase Realtime Database.
- Product and customer management.
- Customer messaging consent fields.
- POS cart and invoice view/print.
- Server-side bill creation with stock validation/decrement.
- Payment settlement and payment ledger.
- Daily 9:00 AM Asia/Kolkata reminder scheduler.
- WhatsApp Cloud API template messages + Twilio SMS.
- English/Telugu UI labels and CSV export.

## 1. Firebase setup
1. Create/select a Firebase project: https://console.firebase.google.com/
2. Add a Web App and copy its config into `app.js` (`firebaseConfig`).
3. Create Realtime Database. Confirm the database URL in config.
4. Authentication > Sign-in method > enable Email/Password.
5. Realtime Database > Rules: deploy `database.rules.json`.
6. Enable Cloud Functions. Scheduled functions require the Blaze plan and Cloud Scheduler billing.
7. Install Firebase CLI: `npm install -g firebase-tools`
8. Login and select project:
   - `firebase login`
   - `firebase use --add`
   - `firebase init` is not needed; this project already contains firebase.json.
9. Install backend dependencies: `cd functions && npm install && cd ..`
10. Deploy rules, functions and hosting:
   - `firebase deploy --only database`
   - `firebase deploy --only functions`
   - `firebase deploy --only hosting`

## 2. Create shop account
Run locally using a local static server (for example VS Code Live Server) or Firebase Hosting.
Open the site and choose "Create shop account". Use a strong password.
The first signed-in account owns its own `shops/{uid}` data path.

## 3. Messaging provider setup

### WhatsApp Cloud API
In Meta for Developers:
- Create/configure a WhatsApp Business Platform app and phone number.
- Obtain a permanent/system-user access token with `whatsapp_business_messaging`.
- Copy the Phone Number ID.
- Create and get approval for a Utility template with exactly 3 BODY variables, in this order:
  1. Customer name
  2. Bill number
  3. Outstanding balance
- Suggested template body:
  `Hello {{1}}, this is a friendly reminder that bill {{2}} has an outstanding balance of {{3}}. Please pay at your convenience. Thank you.`
- Template category/status and permitted use are determined by Meta. Use the approved template name and language code.

Set Firebase secrets (from project root):
- `firebase functions:secrets:set WA_TOKEN`
- `firebase functions:secrets:set WA_PHONE_NUMBER_ID`
- `firebase functions:secrets:set WA_TEMPLATE_NAME`
- `firebase functions:secrets:set WA_TEMPLATE_LANG` (e.g. `en` or `te` only if that exact language template is approved)

### Twilio SMS
- Create a Twilio account and obtain an SMS-capable sender/number suitable for the recipient country.
- Complete sender registration and regulatory requirements for the destination.
- Set secrets:
  - `firebase functions:secrets:set TWILIO_ACCOUNT_SID`
  - `firebase functions:secrets:set TWILIO_AUTH_TOKEN`
  - `firebase functions:secrets:set TWILIO_FROM` (E.164 sender number)

Twilio's account, sender availability, pricing and India-specific delivery rules must be checked in the Twilio Console before production use. If using an Indian domestic SMS provider instead, replace `sendSms()` in `functions/index.js` with that provider's API. Do not place credentials in frontend JavaScript.

After setting secrets, redeploy:
`firebase deploy --only functions`

## 4. Reminder behavior
- Function runs daily at 09:00 Asia/Kolkata.
- Reminder eligibility begins five 24-hour days after bill creation.
- Each still-unpaid bill is checked every day.
- Each channel is attempted at most once per India-local calendar day.
- A customer receives WhatsApp only if `whatsappConsent === true`.
- A customer receives SMS only if `smsConsent === true`.
- Once bill pending amount reaches zero, it is no longer eligible.
- Failed attempts are recorded as failed and are not retried on the same day automatically. Review logs and add a controlled retry policy if desired.

## 5. Important production hardening
The included RTDB rules isolate each shop by authenticated UID. However, this starter app still allows the authenticated shop owner to write their own shop subtree from the client. For a multi-employee or public production POS, move all inventory/customer writes to authenticated callable functions, add role-based authorization, App Check, audit logs, backups, rate limits, and server-side validation for every mutation. Do not share the owner login.

## 6. Notes / limitations
- This is a starter application, not a certified tax/accounting package.
- Gross profit is an estimate based on stored purchase price at billing time.
- WhatsApp Cloud API uses approved templates for business-initiated reminders outside the customer service window.
- SMS and WhatsApp are paid services; delivery is not guaranteed.
- Customers must provide valid numbers and consent for the selected channel. Follow applicable Indian telecom/DLT, privacy and messaging rules.
- The frontend currently includes English and common Telugu UI labels. Invoice/message template language must be approved separately.
- Test with your own numbers and a small test database before live shop use.
