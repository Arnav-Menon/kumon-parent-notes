// Firebase web config. The API key is injected at build time (GitHub secret FIREBASE_API_KEY,
// or web/.env.local for local dev) so it never lives in the repo. It is restricted to this
// site's domains and the four Firebase APIs the app uses; Firestore rules protect the data.
export const firebaseConfig = {
  "apiKey": import.meta.env.VITE_FIREBASE_API_KEY ?? "",
  "authDomain": "kumon-parent-notes-1818.firebaseapp.com",
  "projectId": "kumon-parent-notes-1818",
  "storageBucket": "kumon-parent-notes-1818.firebasestorage.app",
  "messagingSenderId": "555079612097",
  "appId": "1:555079612097:web:1327d6684e909056f08640"
};

export const AI_URL = "https://parent-notes-ai-555079612097.us-west1.run.app";
