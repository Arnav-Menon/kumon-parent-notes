// Add staff emails to the Firestore allow-list (config/access). Uses your gcloud credentials
// (gcloud auth application-default login), so it works before anyone can sign in to the site.
// Usage: npm run grant -- --project <firebase-project-id> a@gmail.com b@gmail.com
import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";

const args = process.argv.slice(2);
const pi = args.indexOf("--project");
const projectId = pi >= 0 ? args[pi + 1] : undefined;
const emails = args.filter((a, i) => i !== pi && i !== pi + 1).map((e) => e.trim().toLowerCase());

if (!projectId || !emails.length || emails.some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) {
  console.error("Usage: npm run grant -- --project <firebase-project-id> email [email...]");
  process.exit(1);
}

const db = getFirestore(initializeApp({ projectId }));
await db.doc("config/access").set(
  { allowedEmails: FieldValue.arrayUnion(...emails), updatedAt: FieldValue.serverTimestamp(), updatedBy: "grant-access script" },
  { merge: true },
);
const snap = await db.doc("config/access").get();
console.log(`Staff list now has ${(snap.get("allowedEmails") as string[]).length} email(s).`);
