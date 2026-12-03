import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import { initializeFirestore, getFirestore, type Firestore } from 'firebase/firestore';
import * as FirebaseAuthNS from 'firebase/auth';
import { initializeAuth, getAuth, type Auth, type Persistence } from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';

function buildReactNativePersistence(storage: typeof AsyncStorage): Persistence {
  const nativeHelper = (FirebaseAuthNS as any)?.getReactNativePersistence;
  if (typeof nativeHelper === 'function') {
    return nativeHelper(storage);
  }
  const StoragePersistence = class {
    static type = 'LOCAL' as const;
    readonly type = 'LOCAL' as const;
    async _isAvailable(): Promise<boolean> {
      try {
        if (!storage) return false;
        const testKey = '__lily_fb_auth_avail__';
        await storage.setItem(testKey, '1');
        await storage.removeItem(testKey);
        return true;
      } catch {
        return false;
      }
    }
    _set(key: string, value: unknown): Promise<void> {
      return storage.setItem(key, JSON.stringify(value));
    }
    async _get<T>(key: string): Promise<T | null> {
      const json = await storage.getItem(key);
      return json ? (JSON.parse(json) as T) : null;
    }
    _remove(key: string): Promise<void> {
      return storage.removeItem(key);
    }
    _addListener(): void {}
    _removeListener(): void {}
  };
  return StoragePersistence as unknown as Persistence;
}

export const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || '',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || 'lily-4149d.firebaseapp.com',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || 'lily-4149d',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || 'lily-4149d.firebasestorage.app',
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '813735616221',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID || '1:813735616221:web:98d1baaeaa99662298c534',
};

export const GOOGLE_WEB_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ||
  '813735616221-j4mn9ogrla2fjdfvcdudc8ce9sprcg6k.apps.googleusercontent.com';

export const isFirebaseClientConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId
);

let app: FirebaseApp;
let firestore: Firestore;
let firebaseAuth: Auth;

if (getApps().length === 0) {
  app = initializeApp(firebaseConfig);
  try {
    firebaseAuth = initializeAuth(app, {
      persistence: buildReactNativePersistence(AsyncStorage),
    });
  } catch {
    firebaseAuth = getAuth(app);
  }
  try {
    firestore = initializeFirestore(app, {
      experimentalForceLongPolling: true,
    });
  } catch {
    firestore = getFirestore(app);
  }
} else {
  app = getApp();
  firebaseAuth = getAuth(app);
  firestore = getFirestore(app);
}

export { app, firestore, firebaseAuth };
export default app;
