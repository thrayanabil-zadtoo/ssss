import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

function createFirestoreInstance(): Firestore {
  const isBrowser = typeof window !== 'undefined';
  if (!isBrowser) {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    void enableNetwork(db).catch(() => {});
  });
}

export { firebaseConfig };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTestStarted = false;

export async function testConnection(): Promise<void> {
  if (typeof window !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
    }
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    const code = String((error as { code?: unknown })?.code || '').toLowerCase();
    const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
    const isTransientNetwork =
      (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      code === 'unavailable' ||
      code === 'auth/network-request-failed' ||
      msg.includes('network-request-failed') ||
      msg.includes('fetching auth token failed') ||
      msg.includes('failed to fetch') ||
      msg.includes('could not reach cloud firestore backend');
    if (isTransientNetwork) {
      return;
    }
    if (msg.includes('the client is offline')) {
      // Retry once after a short delay in case the browser just woke up or resumed network
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        await getDocFromServer(doc(db, 'test', 'connection'));
      } catch (retryError) {
        const retryMsg =
          retryError instanceof Error ? retryError.message.toLowerCase() : String(retryError).toLowerCase();
        if (
          retryMsg.includes('network-request-failed') ||
          retryMsg.includes('fetching auth token failed') ||
          retryMsg.includes('could not reach cloud firestore backend') ||
          (typeof navigator !== 'undefined' && navigator.onLine === false)
        ) {
          return;
        }
        if (retryMsg.includes('the client is offline')) {
          console.error('Please check your Firebase configuration.');
        }
      }
    }
  }
}

if (typeof window !== 'undefined' && !connectionTestStarted) {
  connectionTestStarted = true;
  void testConnection();
}

export function usernameToAuthEmail(username: string): string {
  return `${username.trim().toLowerCase()}@tahweelat.local`;
}
