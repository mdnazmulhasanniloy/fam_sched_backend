// Firebase Admin (push notifications, Google/Apple token checks).
// The service-account key is a secret: it is read at runtime from
// FIREBASE_SERVICE_ACCOUNT_PATH (default ./firebase.json), never committed.
import fs from 'fs';
import path from 'path';
import admin from 'firebase-admin';

const keyPath = path.resolve(
  process.env.FIREBASE_SERVICE_ACCOUNT_PATH || 'firebase.json',
);

if (!admin.apps.length) {
  if (fs.existsSync(keyPath)) {
    const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount as admin.ServiceAccount),
    });
  } else {
    console.warn(
      `Firebase service account not found at ${keyPath}: push and Google/Apple sign-in are disabled.`,
    );
    admin.initializeApp();
  }
}

const firebaseAdmin = admin;
export default firebaseAdmin;
