import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from "firebase/auth";
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache, persistentLocalCache, persistentMultipleTabManager } from "firebase/firestore";
import { firebaseConfig } from "./firebase-config.ts";

/** Demo mode: local emulators with made-up data (npm run demo). Never touches the real project. */
export const DEMO = import.meta.env.VITE_DEMO === "1";

export const app = initializeApp(DEMO ? { ...firebaseConfig, apiKey: "demo-key", projectId: "demo-parent-notes" } : firebaseConfig);
if (!DEMO && !firebaseConfig.apiKey) throw new Error("VITE_FIREBASE_API_KEY is not set. Add it to web/.env.local (see docs/SETUP.md).");
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

// Offline cache so the list opens instantly and notes survive a flaky connection.
export const db = initializeFirestore(app, {
  localCache: DEMO ? memoryLocalCache() : persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

if (DEMO) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}
