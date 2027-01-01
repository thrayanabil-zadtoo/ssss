import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  enableNetwork,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { OperationType, type FirestoreErrorInfo } from '../lib/firebase';

const PORTAL_APP_NAME = 'visitorPortalApp';

function getOrInitPortalApp(): FirebaseApp {
  const existing = getApps().find((a) => a.name === PORTAL_APP_NAME);
  if (existing) return existing;
  try {
    return initializeApp(firebaseConfig, PORTAL_APP_NAME);
  } catch {
    return getApp(PORTAL_APP_NAME);
  }
}

export const portalApp = getOrInitPortalApp();

function createPortalFirestore(): Firestore {
  if (typeof window === 'undefined') {
    return getFirestore(portalApp, firebaseConfig.firestoreDatabaseId);
  }
  try {
    return initializeFirestore(
      portalApp,
      {
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(portalApp, firebaseConfig.firestoreDatabaseId);
  }
}

export const portalDb = createPortalFirestore();
export const portalAuth = getAuth(portalApp);

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void enableNetwork(portalDb).catch(() => {});
  });
}

export function handlePortalFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: portalAuth.currentUser?.uid,
      email: portalAuth.currentUser?.email,
      emailVerified: portalAuth.currentUser?.emailVerified,
      isAnonymous: portalAuth.currentUser?.isAnonymous,
      tenantId: portalAuth.currentUser?.tenantId,
      providerInfo:
        portalAuth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Portal Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
