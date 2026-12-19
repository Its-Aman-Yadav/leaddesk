'use client';

import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim(),
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim(),
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim(),
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim(),
};

let emulatorConnected = false;

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId &&
      firebaseConfig.appId
  );
}

/**
 * Lazily initializes the Firebase Web SDK Auth client in the browser.
 * Returns null if NEXT_PUBLIC_FIREBASE_* env vars are not configured yet so builds
 * and public pages never crash.
 */
export function getFirebaseClientAuth(): Auth | null {
  if (typeof window === 'undefined') return null;
  if (!isFirebaseClientConfigured()) return null;

  const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  const auth = getAuth(app);

  const emulatorHost = process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST?.trim();
  if (
    emulatorHost &&
    !emulatorConnected &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ) {
    connectAuthEmulator(auth, emulatorHost.startsWith('http') ? emulatorHost : `http://${emulatorHost}`, {
      disableWarnings: true,
    });
    emulatorConnected = true;
  }

  return auth;
}
