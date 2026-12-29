/**
 * Device-local biometric lock/unlock helper built on the native WebAuthn API.
 *
 * Security model:
 * - Never stores passwords, PINs, or auth tokens in localStorage/sessionStorage.
 * - Only stores non-secret registration metadata (credentialId, userId, username, fullName).
 * - Requires hardware user verification (`userVerification: 'required'`) via the device's
 *   platform authenticator (Android fingerprint, iPhone Face ID/Touch ID, Windows Hello, Touch ID).
 * - Works hand-in-hand with Firebase Auth's encrypted session persistence (IndexedDB).
 */

const BIOMETRIC_PREF_KEY = 'tahweelat_biometric_pref_v1';
const TAB_UNLOCKED_KEY = 'tahweelat_biometric_unlocked_tab_v1';
const MANUAL_LOCK_KEY = 'tahweelat_biometric_manual_lock_v1';

export interface BiometricRegistration {
  credentialIdB64: string;
  userId: number;
  username: string;
  fullName: string;
  enabledAt: number;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const binary = atob(padded + '='.repeat(padLen));
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function randomChallenge(length = 32): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const arr = new Uint8Array(buffer);
  crypto.getRandomValues(arr);
  return arr;
}

function utf8Bytes(value: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(value);
  const buffer = new ArrayBuffer(encoded.byteLength);
  const copy = new Uint8Array(buffer);
  copy.set(encoded);
  return copy;
}

export function isBiometricSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    Boolean(window.isSecureContext) &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials?.create) &&
    Boolean(navigator.credentials?.get)
  );
}

export async function isPlatformAuthenticatorAvailable(): Promise<boolean> {
  if (!isBiometricSupported()) return false;
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function getBiometricRegistration(): BiometricRegistration | null {
  try {
    const raw = window.localStorage.getItem(BIOMETRIC_PREF_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BiometricRegistration>;
    if (
      typeof parsed?.credentialIdB64 === 'string' &&
      parsed.credentialIdB64.length > 0 &&
      typeof parsed.userId === 'number' &&
      typeof parsed.username === 'string'
    ) {
      return {
        credentialIdB64: parsed.credentialIdB64,
        userId: parsed.userId,
        username: parsed.username,
        fullName: typeof parsed.fullName === 'string' ? parsed.fullName : parsed.username,
        enabledAt: typeof parsed.enabledAt === 'number' ? parsed.enabledAt : Date.now(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function clearBiometricRegistration(): void {
  try {
    window.localStorage.removeItem(BIOMETRIC_PREF_KEY);
    window.sessionStorage.removeItem(MANUAL_LOCK_KEY);
  } catch {
    // ignore storage errors
  }
}

export function isTabBiometricUnlocked(): boolean {
  try {
    return (
      window.sessionStorage.getItem(TAB_UNLOCKED_KEY) === '1' &&
      window.sessionStorage.getItem(MANUAL_LOCK_KEY) !== '1'
    );
  } catch {
    return false;
  }
}

export function setTabBiometricUnlocked(unlocked: boolean): void {
  try {
    if (unlocked) {
      window.sessionStorage.setItem(TAB_UNLOCKED_KEY, '1');
      window.sessionStorage.removeItem(MANUAL_LOCK_KEY);
    } else {
      window.sessionStorage.removeItem(TAB_UNLOCKED_KEY);
    }
  } catch {
    // ignore
  }
}

export function setManualBiometricLock(locked: boolean): void {
  try {
    if (locked) {
      window.sessionStorage.setItem(MANUAL_LOCK_KEY, '1');
      window.sessionStorage.removeItem(TAB_UNLOCKED_KEY);
    } else {
      window.sessionStorage.removeItem(MANUAL_LOCK_KEY);
      window.sessionStorage.setItem(TAB_UNLOCKED_KEY, '1');
    }
  } catch {
    // ignore
  }
}

export function shouldRequireBiometricUnlock(userId: number): boolean {
  const reg = getBiometricRegistration();
  if (!reg || reg.userId !== userId) return false;
  if (!isBiometricSupported()) return false;
  return !isTabBiometricUnlocked();
}

function mapBiometricError(err: unknown, mode: 'register' | 'verify'): string {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name || '') : '';
  const msg =
    err && typeof err === 'object' && 'message' in err ? String((err as { message?: unknown }).message || '') : '';

  if (/permissions policy|not enabled in this document|cross-origin/i.test(msg)) {
    return 'المتصفح داخل نافذة المعاينة يمنع استخدام البصمة. افتح التطبيق في تبويب مستقل أو على الرابط المباشر لتفعيل البصمة.';
  }
  if (name === 'NotAllowedError') {
    return mode === 'register'
      ? 'تم إلغاء تفعيل البصمة أو انتهت المهلة. يمكنك المحاولة مرة أخرى.'
      : 'تم إلغاء التحقق بالبصمة أو لم يتم التعرف عليها.';
  }
  if (name === 'SecurityError') {
    return 'تتطلب البصمة اتصالاً آمناً (HTTPS) وفتح التطبيق مباشرة خارج نوافذ المعاينة المدمجة.';
  }
  if (name === 'NotSupportedError') {
    return 'هذا الجهاز أو المتصفح لا يدعم مستشعر البصمة أو قفل الشاشة البيومتري.';
  }
  if (name === 'InvalidStateError') {
    return 'البصمة مسجلة بالفعل على هذا الجهاز.';
  }
  return mode === 'register'
    ? 'تعذر تفعيل البصمة على هذا الجهاز. يرجى التأكد من تفعيل بصمة أو قفل الشاشة في إعدادات الهاتف.'
    : 'تعذر التحقق بالبصمة على هذا الجهاز.';
}

export async function registerBiometricForUser(user: {
  id: number;
  username: string;
  fullName: string;
}): Promise<{ ok: true; registration: BiometricRegistration } | { ok: false; error: string }> {
  if (!isBiometricSupported()) {
    return {
      ok: false,
      error: 'هذا المتصفح لا يدعم الدخول بالبصمة. يرجى استخدام Chrome على Android أو Safari على iPhone عبر HTTPS.',
    };
  }

  const available = await isPlatformAuthenticatorAvailable();
  if (!available) {
    return {
      ok: false,
      error: 'لم يتم العثور على مستشعر بصمة أو قفل وجه مفعّل على هذا الجهاز.',
    };
  }

  try {
    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge: randomChallenge(),
        rp: {
          name: 'تحويلات',
        },
        user: {
          id: utf8Bytes(`tahweelat-user-${user.id}`),
          name: user.username,
          displayName: user.fullName || user.username,
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' }, // ES256
          { alg: -257, type: 'public-key' }, // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        attestation: 'none',
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null;

    if (!credential) {
      return { ok: false, error: 'لم تكتمل عملية تسجيل البصمة.' };
    }

    const registration: BiometricRegistration = {
      credentialIdB64: bytesToBase64Url(new Uint8Array(credential.rawId)),
      userId: user.id,
      username: user.username,
      fullName: user.fullName || user.username,
      enabledAt: Date.now(),
    };

    window.localStorage.setItem(BIOMETRIC_PREF_KEY, JSON.stringify(registration));
    setTabBiometricUnlocked(true);
    return { ok: true, registration };
  } catch (err) {
    return { ok: false, error: mapBiometricError(err, 'register') };
  }
}

export async function verifyBiometricOnDevice(): Promise<{ ok: true } | { ok: false; error: string }> {
  const reg = getBiometricRegistration();
  if (!reg) {
    return { ok: false, error: 'البصمة غير مفعّلة على هذا الجهاز بعد.' };
  }
  if (!isBiometricSupported()) {
    return { ok: false, error: 'هذا المتصفح لا يدعم التحقق بالبصمة.' };
  }

  try {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: randomChallenge(),
        allowCredentials: [
          {
            id: base64UrlToBytes(reg.credentialIdB64),
            type: 'public-key',
          },
        ],
        userVerification: 'required',
        timeout: 60_000,
      },
    });

    if (!assertion) {
      return { ok: false, error: 'لم تكتمل عملية التحقق بالبصمة.' };
    }

    setTabBiometricUnlocked(true);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: mapBiometricError(err, 'verify') };
  }
}
