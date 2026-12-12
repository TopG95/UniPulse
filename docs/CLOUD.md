# Cloud AI setup

The hosted site opens **Обзор**. **Облачный ИИ** accepts CSV uploads and individual appeals. **Обращения** shows new submissions first, followed by the local dataset. The sidebar total includes both. Firebase automatically creates a guest session. Clearing site data or switching browsers starts a new guest workspace.

Before Firebase is configured, submissions are saved in the browser. After Firebase is connected, submissions are saved in Firestore. An empty OPENAI_SECRET_RESOURCE leaves jobs awaiting configuration. Select **Повторить анализ** after configuring the provider. Use **Набор данных** to change the local CSV or restore the 500 samples.

## Install and verify

Use Node.js 22, the current Firebase CLI, and Python 3. From the Nexus directory run the following.

    npm install --prefix functions
    npm --prefix functions test
    python3 build.py
    node tests/check.cjs

The backend uses OpenAI Responses, Zod schemas, Firebase callable endpoints, and a Cloud Tasks worker. New jobs with up to 12 open appeals and 12,000 characters combine classification, grouping, and planning into one request with low reasoning. Larger batches use checkpointed stages with medium reasoning. The default model is gpt-6.2-sol.

## Connect the Firebase project

Use the new project's **Project ID** from Firebase **Project settings → General** for each CLI command. Hosting uses that project's default site. Cloud Functions deployment requires the Blaze plan. Create the default Firestore database and register a Firebase Web App. In Firebase Authentication, open **Sign-in method** and enable **Anonymous**. [Default Hosting site](https://firebase.google.com/docs/hosting/default-site) · [Firebase guest authentication](https://firebase.google.com/docs/auth/web/anonymous-auth)

The hosted page first looks for public Firebase configuration embedded during the build. If absent, it requests Hosting's /__/firebase/init.json. For local testing, copy the Web App configuration into src/firebase-config.json. This file is ignored by Git. Its public Firebase Web App fields are embedded in the frontend. Provider credentials belong in Secret Manager.

    {
      "apiKey": "FIREBASE_WEB_APP_PUBLIC_KEY",
      "authDomain": "YOUR_PROJECT_ID.firebaseapp.com",
      "projectId": "YOUR_PROJECT_ID",
      "appId": "YOUR_FIREBASE_WEB_APP_ID",
      "region": "europe-west1"
    }

Set "emulators" to true in that JSON to connect to local Auth, Firestore, and Functions emulators. Rebuild and serve the page over HTTP when testing the guest workspace.

    python3 build.py
    firebase emulators:start --project YOUR_PROJECT_ID

To exercise actual Auth, callable functions, and Firestore rules locally, build the backend and start the emulators with OPENAI_SECRET_RESOURCE unset. Run the integration test in another terminal.

    GCLOUD_PROJECT=YOUR_PROJECT_ID FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node --test functions/test/emulator.cjs

The normal unit test command skips this integration test when emulator configuration is absent.

After installing dependencies and configuring the project, deploy from the root.

    firebase deploy --only functions,firestore:rules,hosting --project YOUR_PROJECT_ID

Cloud Tasks invokes analyzeStage. Its runtime service account needs permission to enqueue tasks and invoke that worker. Grant the runtime service account Cloud Tasks Enqueuer, permission to act as the queue's invocation service account, and Cloud Run Invoker on the worker. Use the actual service account shown in the deployed function's settings. The Firestore-triggered scheduleAnalysis enqueues tasks when a job becomes queued. Missing permissions appear in that function's Cloud Logging errors. [Firebase queue permissions](https://firebase.google.com/docs/functions/task-functions#iam_permissions)

## Add OpenAI later

From Nexus, run this command and paste the key when Terminal asks for it. Keep the key in Firebase Secret Manager.

    firebase functions:secrets:set OPENAI_API_KEY --project YOUR_PROJECT_ID

Create functions/.env.YOUR_PROJECT_ID containing the non-secret resource name and model. During deployment this configuration tells Firebase to bind the saved key to analyzeStage and grant its service account access. Only that function receives the key.

    OPENAI_SECRET_RESOURCE=projects/YOUR_PROJECT_ID/secrets/OPENAI_API_KEY/versions/latest
    OPENAI_MODEL=gpt-6.2-sol

On first activation, redeploy all functions so submission, retry, and worker processes receive the updated configuration.

    firebase deploy --only functions --project YOUR_PROJECT_ID

Press **Повторить анализ** for saved work that is waiting on configuration. Redeploy `analyzeStage` after key rotation so Firebase binds the new secret version. The cloud workspace updates automatically as analysis finishes and shows known authorization, access, or quota errors.

## Data and API behavior

| Function | Input and behavior |
|---|---|
| submitAppeals | requestId, optional datasetId and name, appeals, optional reanalyze. Creates a dataset or appends to an existing one. Reanalysis uses an empty array and the saved sources. Returns datasetId, jobId, status. |
| retryAnalysis | datasetId and jobId. Resumes a failed stage or a job awaiting configuration. Successful stages are checkpointed. |
| correctAppeal | datasetId, revision, appealId, optional separated flag or classification containing category and topic. Saves the correction and invalidates the old result. The website then requests reanalysis. |
| saveReview | datasetId, jobId, groupId, signature, departmentId, status. A confirmed decision stores the department, action plan, and source references together. It rejects stale decisions and returns the existing assignment when an identical transfer is retried. |

Every callable requires Firebase Authentication. Firestore client rules grant owners read access and reserve writes for functions. Appeals and checkpoint items have individual documents.

A dataset supports up to 500 appeals and 6,000 characters per message. CSV timestamps without an offset use Moscow time. The individual form converts the device's local time to ISO UTC.

Classification batches contain up to 25 appeals. Grouping considers the complete revision. Recommendations process up to ten groups per stage. Results must account for every appeal exactly once and select valid directory IDs.

Repeating a submission ID returns the existing job. A different payload with the same ID is rejected. Dataset revision checks stop older jobs from publishing over newer submissions. Leases and checkpoint pointers handle repeated task delivery. Transient API failures retry with bounded backoff.

Choose **Передать в подразделение** on the proposed plan. The group leaves **На проверке**, appears under the receiving department, and remains in **Обращения**. Department inboxes are views within the same guest workspace. Routed appeals are excluded from future model calls within that workspace. Export includes proposed and selected departments and the review status.

## Verification status

The TypeScript build and six backend tests pass with controlled Firestore/Firebase doubles and model responses. They cover submission, ownership, duplicate requests, background processing, error handling, publication, stale review rejection and the small-batch path. The Firebase Emulator integration test is skipped unless the documented emulator environment is running.

Desktop and mobile WebKit checks cover the shared sidebar, counts, source cards, transfer flow, CSV export and Campus Memory with simulated Firebase snapshots. A live cloud analysis has been confirmed by the developer. The full deployment and model quality still require end-to-end testing on independent data.
