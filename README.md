# TRX FLOW

TRX FLOW is a React + Vite internal operations platform using Firebase Authentication and Cloud Firestore. The supported setup targets Firebase's no-billing Spark plan; file uploads and server-side automation are not included.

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
4. Create an administrator in **Authentication → Users → Add user**. Copy the new user's UID, then create a Firestore document at `users/{uid}` with these fields:

   ```json
   {
     "name": "Administrator name",
     "email": "admin@example.com",
     "role": "admin",
     "status": "active"
   }
   ```

   Set the initial password when creating the Auth user and use Firebase's password-reset flow if needed. Create employee users the same way, using `"role": "employee"`.
5. Deploy Firestore rules, build the frontend, then deploy Hosting:

   ```powershell
   npx firebase-tools deploy --only firestore
   npm run build
   npx firebase-tools deploy --only hosting
   ```

These steps use Firebase Authentication, Firestore, and Hosting only. Do not deploy Cloud Functions or Firebase Storage; those features are not part of this Spark setup. Stay within the current Firebase Spark quotas.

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
- Live Firestore account, payment, task, employee, conversation, amendment, and settings views.
- Account, payment, and task creation; payment review and employee task status updates.
- Internal conversations with message deletion and in-app notifications, amendments, administrator CSV exports, and printable reports that can be saved as PDF.
- Admin controls to block/unblock employee access, view presence, and archive/restore payment records and amendments without erasing their history.
- An administrator-only workspace reset that reversibly archives conversations, payment records, amendments, tasks, reports, report exports, and chat notifications; the latest reset can be restored. Users, accounts, settings, and audit logs are retained.
- An administrator-only option to permanently delete all conversations, their messages, and related chat notifications. It requires a typed confirmation and does not remove other workspace records.
- Installable PWA shell with cached static assets and an offline page shell; Firebase data is not cached by the service worker.

File uploads, document management, task attachments, Cloud Functions-based payment/task notifications and reminders, and automated employee provisioning are unavailable without paid-only Firebase services. New-message notifications are created directly by the app.

The UI intentionally does not process or verify money transfers. Payment records are bookkeeping submissions only.

## Security notes

- Passwords are handled only by Firebase Authentication and are never written to Firestore.
- Employees cannot create users, change roles, review payments, or read other employees' records.
- Client-side config files contain Firebase web-app identifiers only; never place service-account credentials or admin passwords in the frontend or `.env`.
- Admin permissions are checked in Firestore rules. Payment records and amendments can be archived, but not permanently deleted. Workspace reset archives records in batches and stores a reset marker so the latest reset can be restored. Permanent chat deletion is irreversible; administrators must type `DELETE` to confirm it.
- Approved payment records are immutable through ordinary Firestore updates; corrections should be made through the amendments workflow.
