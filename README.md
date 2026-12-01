# TRX FLOW

TRX FLOW is a React + Vite internal operations platform using Firebase Authentication and Cloud Firestore. The core app can run on Firebase Spark. TOTP multi-factor authentication and scheduled Firestore backups require additional Firebase/Google Cloud configuration; scheduled backups and Cloud Functions require the Blaze plan.

## Run locally

```powershell
npm install
npm run dev
```

Copy `.env.example` to `.env` and provide the Firebase web-app configuration. There is no demo or public registration mode; sign-in requires an existing Firebase Authentication user and an active `users/{uid}` profile.

## Firebase Spark setup

1. Use the configured Firebase project `trx-20`, or update `.firebaserc` to your own project.
2. In Firebase Console, enable Email/Password under **Authentication → Sign-in method**, create a **Firestore Database**, and add the local and production domains under **Authentication → Settings → Authorized domains**.
3. Configure the web app values in `.env`.
4. Create the first administrator in **Authentication → Users → Add user**. Copy the new user's UID, then create a Firestore document at `users/{uid}` with these fields:

   ```json
   {
     "name": "Administrator name",
     "email": "admin@example.com",
     "role": "admin",
     "status": "active"
   }
   ```

   Set the initial password when creating the Auth user and use Firebase's password-reset flow if needed. After Cloud Functions are deployed, administrators can create employee accounts from **Employees → Add employee**; the employee receives a password setup email.
5. On the Spark plan, deploy Firestore rules, build the frontend, then deploy Hosting:

   ```powershell
   npx firebase-tools deploy --only firestore
   npm run build
   npx firebase-tools deploy --only hosting
   ```

These steps use Firebase Authentication, Firestore, and Hosting only. The scheduled functions and Cloud Storage backup described below are not available on Spark.

## Authenticator-app MFA

1. Upgrade Firebase Authentication to **Identity Platform** and enable the TOTP second-factor provider for the project. TOTP enrollment also requires verified email addresses.
2. Deploy the updated frontend. Signed-in users can open **Security**, reauthenticate with their password, and enroll an authenticator app using the displayed private key. At sign-in, enrolled users enter the current six-digit code.
3. Keep the existing password-reset flow available. If a user loses their authenticator, an administrator must use the Firebase Authentication recovery process to restore access.

MFA enrollment is user-managed; it is not forced for every account. TOTP secrets are only held in browser memory during enrollment and are not written to Firestore.

## Scheduled Firestore backups

Automated backups require a Firebase **Blaze** plan, Cloud Storage billing, a private Cloud Storage bucket in a location compatible with the Firestore database, and the required Google Cloud IAM permissions. Firestore managed exports incur one read operation per exported document in addition to storage and other applicable charges.

1. Create a private bucket; do not grant public access. The function uses `FIREBASE_CONFIG.storageBucket` by default, or `BACKUP_STORAGE_BUCKET` if set in the Functions environment.
2. Grant the Cloud Functions runtime service account `roles/datastore.importExportAdmin` in the project and bucket-scoped `roles/storage.objectAdmin` so it can start exports and prune expired files. For a bucket in another project, also grant the Firestore service agent access to the bucket; same-project buckets normally have the service-agent access configured automatically.
3. Deploy the rules, functions, and storage rules:

   ```powershell
   npx firebase-tools deploy --only firestore,functions,storage
   ```

The scheduled function requests a full Firestore export daily at 02:00 UTC under `trx-flow-backups/`, removes backup objects older than 30 days, and records the latest request status for administrators in **Settings**. Export completion is asynchronous; use the Google Cloud Firestore Import/Export page to confirm a specific operation completed before relying on it for recovery. Client access to Storage is denied by `storage.rules`.

## Publish on GitHub Pages

The published build is served from the `docs` folder on the `main` branch, so it does not depend on paid build runners.

1. The source repository is public at `https://github.com/Nigel9002/trx-flow`. GitHub Pages on the Free plan requires a public repository; `.env` is ignored by Git and must never be force-added.
2. In **Settings → Pages**, choose **Deploy from a branch**, select `main` and `/docs`, then save.
3. To rebuild after changing the app, make sure your local `.env` has the Firebase web-app values, then run:

   ```powershell
   npm run build:pages
   ```

   Commit and push the updated `docs` folder to `main`; GitHub Pages will publish it. The output uses relative asset URLs, so it works from the repository subpath as well as a root hosting domain. The Firebase web configuration is included in client-side JavaScript and is not a password. Never commit admin passwords or service-account credentials.
4. Add `nigel9002.github.io` to **Firebase Console → Authentication → Settings → Authorized domains** so sign-in works from the published domain.

Vite emits relative paths for the app, static assets, and service worker so the same build works on GitHub Pages and Firebase Hosting. Secure access to data with Firebase Authentication and Firestore rules.

## Available features

- Firebase sign-in, session restoration, password-reset email, and sign-out. The login screen automatically uses the role on the authenticated user's active Firestore profile.
- Admin-managed accounts and employees (employee password reset emails use Firebase Authentication).
- Direct admin-page employee provisioning through a server-verified callable function; employees receive a password setup email.
- Live Firestore account, payment, task, employee, conversation, amendment, and settings views.
- Account, payment, and task creation; payment review and employee task status updates.
- Internal conversations with message deletion and in-app notifications, amendments, administrator CSV exports, and printable reports that can be saved as PDF.
- Admin controls to block/unblock employee access, view presence, and archive/restore payment records and amendments without erasing their history.
- Administrator audit history, dashboard task-due reminders, payment duplicate warnings, and payment filters for account, employee, status, and date range.
- Optional authenticator-app MFA enrollment and sign-in challenge, plus password-reset recovery.
- Daily Firestore exports to private Cloud Storage with 30-day retention when deployed on Blaze.
- An administrator-only workspace reset that reversibly archives conversations, payment records, amendments, tasks, reports, report exports, and chat notifications; the latest reset can be restored. Users, accounts, settings, and audit logs are retained.
- An administrator-only option to permanently delete all conversations, their messages, and related chat notifications. It requires a typed confirmation and does not remove other workspace records.
- Installable PWA shell with cached static assets and an offline page shell; Firebase data is not cached by the service worker.

File uploads, document management, task attachments, Cloud Functions-based payment/task notifications and reminders, and admin-page employee provisioning require additional Firebase services and a deployed Functions environment. New-message notifications are created directly by the app.

The UI intentionally does not process or verify money transfers. Payment records are bookkeeping submissions only.

## Security notes

- Passwords are handled only by Firebase Authentication and are never written to Firestore.
- Employees cannot create users, change roles, review payments, or read other employees' records.
- Client-side config files contain Firebase web-app identifiers only; never place service-account credentials or admin passwords in the frontend or `.env`.
- Admin permissions are checked in Firestore rules. Payment records and amendments can be archived, but not permanently deleted. Workspace reset archives records in batches and stores a reset marker so the latest reset can be restored. Permanent chat deletion is irreversible; administrators must type `DELETE` to confirm it.
- Approved payment records are immutable through ordinary Firestore updates; corrections should be made through the amendments workflow.
