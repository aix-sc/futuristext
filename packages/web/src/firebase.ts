import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getFunctions } from 'firebase/functions';
import { getStorage } from 'firebase/storage';
import { type Analytics, getAnalytics, isSupported, logEvent } from 'firebase/analytics';
import { FUNCTIONS_REGION } from './config';

const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
});

export const auth = getAuth(app);
export const db = getFirestore(app);
export const fns = getFunctions(app, FUNCTIONS_REGION);
export const storage = getStorage(app);

/** アクセス解析（Google Analytics 4。個人情報保護方針に記載）。対応していない環境では何もしない */
const analytics: Promise<Analytics | null> = isSupported()
  .then((ok) => (ok && import.meta.env.VITE_FIREBASE_MEASUREMENT_ID ? getAnalytics(app) : null))
  .catch(() => null);

/**
 * 出来事を記録する。名前は GA4 の推奨イベント（sign_up・login など）に合わせ、無いものは独自の名前にする。
 * 個人を特定できる値（電話番号・メール・名前・問い合わせの本文）は送らない。
 */
export function track(name: string, params: Record<string, string | number | boolean> = {}): void {
  analytics
    .then((a) => {
      if (a) logEvent(a, name, params);
    })
    .catch(() => undefined);
}
