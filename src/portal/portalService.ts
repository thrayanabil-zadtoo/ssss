import {
  GoogleAuthProvider,
  browserLocalPersistence,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { OperationType } from '../lib/firebase';
import { handlePortalFirestoreError, portalAuth, portalDb } from './portalFirebase';
import {
  ALL_PORTAL_TRANSFER_TYPES,
  BANK_PALESTINE_COMMISSION_PERCENT,
  DEFAULT_COMMISSION_PERCENT,
  DEFAULT_DISCLAIMER_TEXT,
  DEFAULT_ILS_TO_EGP_RATE,
  DEFAULT_MIN_AMOUNT_EGP,
  DEFAULT_MIN_COMMISSION_EGP,
  DEFAULT_PORTAL_SERVICES,
  DEFAULT_PORTAL_SETTINGS,
  DEFAULT_USD_TO_EGP_RATE,
  MAX_RECEIVER_ACCOUNTS,
  PORTAL_BOOT_ADMIN_EMAIL,
  PORTAL_PERMISSIONS,
  PORTAL_TRANSFER_TYPE_LABELS,
  WALLET_TO_INSTAPAY_COMMISSION_PERCENT,
  WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP,
  WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP,
  maskAccountIdentifier,
  maskReviewerName,
  type PortalBankCurrency,
  type PortalBopMethod,
  type PortalCurrency,
  type PortalMessageDoc,
  type PortalPermission,
  type PortalPublicFeedDoc,
  type PortalReceiverAccount,
  type PortalRequestDirection,
  type PortalRequestDoc,
  type PortalRequestStatus,
  type PortalReviewDoc,
  type PortalRole,
  type PortalServiceDoc,
  type PortalSettingsDoc,
  type PortalThreadDoc,
  type PortalTransferType,
  type PortalUserDoc,
} from './types';

function sanitizePortalCurrency(val: unknown): PortalCurrency {
  if (val === 'ILS' || val === 'USD' || val === 'USDT' || val === 'EUR') return val;
  return 'EGP';
}

function sanitizeBankCurrency(val: unknown): PortalBankCurrency | '' {
  if (val === 'EGP' || val === 'ILS' || val === 'USD') return val;
  return '';
}

function sanitizeBopMethod(val: unknown): PortalBopMethod | '' {
  if (val === 'account' || val === 'phone') return val;
  return '';
}

export interface LiveFxRates {
  usdToEgp: number;
  ilsToEgp: number;
  updatedAtMs: number;
  isLive: boolean;
}

const FX_CACHE_KEY = 'portal_live_fx_rates_v1';
const FX_CACHE_TTL_MS = 10 * 60 * 1000;

export async function fetchLiveFxRates(forceRefresh = false): Promise<LiveFxRates> {
  if (!forceRefresh) {
    try {
      const raw = localStorage.getItem(FX_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LiveFxRates;
        if (
          typeof parsed.usdToEgp === 'number' &&
          parsed.usdToEgp > 0 &&
          typeof parsed.ilsToEgp === 'number' &&
          parsed.ilsToEgp > 0 &&
          Date.now() - (parsed.updatedAtMs || 0) < FX_CACHE_TTL_MS
        ) {
          return parsed;
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error('fx http error');
    const json = (await res.json()) as { rates?: { EGP?: number; ILS?: number } };
    const egpPerUsd = Number(json?.rates?.EGP);
    const ilsPerUsd = Number(json?.rates?.ILS);
    if (
      !Number.isFinite(egpPerUsd) ||
      egpPerUsd <= 0 ||
      !Number.isFinite(ilsPerUsd) ||
      ilsPerUsd <= 0
    ) {
      throw new Error('fx payload invalid');
    }
    const result: LiveFxRates = {
      usdToEgp: Math.round(egpPerUsd * 10000) / 10000,
      ilsToEgp: Math.round((egpPerUsd / ilsPerUsd) * 10000) / 10000,
      updatedAtMs: Date.now(),
      isLive: true,
    };
    try {
      localStorage.setItem(FX_CACHE_KEY, JSON.stringify(result));
    } catch {
      // ignore
    }
    return result;
  } catch {
    try {
      const raw = localStorage.getItem(FX_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LiveFxRates;
        if (parsed.usdToEgp > 0 && parsed.ilsToEgp > 0) {
          return { ...parsed, isLive: false };
        }
      }
    } catch {
      // ignore
    }
    return {
      usdToEgp: DEFAULT_USD_TO_EGP_RATE,
      ilsToEgp: DEFAULT_ILS_TO_EGP_RATE,
      updatedAtMs: 0,
      isLive: false,
    };
  }
}

function getCairoNowStamp(): { display: string; datePart: string; ms: number } {
  const now = new Date();
  const ms = now.getTime();
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
    const datePart = `${parts.year}-${parts.month}-${parts.day}`;
    const display = `${datePart} ${parts.hour}:${parts.minute}:${parts.second}`;
    return { display, datePart, ms };
  } catch {
    const iso = now.toISOString();
    return { display: iso.replace('T', ' ').slice(0, 19), datePart: iso.slice(0, 10), ms };
  }
}

function generateRequestId(): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `req_${Date.now()}_${rand}`;
}

function generateRefCode(datePart: string): string {
  const compact = datePart.replaceAll('-', '').slice(2);
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `Z-${compact}-${rand}`;
}

function sanitizeRole(val: unknown): PortalRole {
  if (val === 'admin' || val === 'supervisor' || val === 'member') return val;
  return 'member';
}

function sanitizePermissions(val: unknown): PortalPermission[] {
  if (!Array.isArray(val)) return [];
  const allowed = new Set<string>(PORTAL_PERMISSIONS);
  return val.filter((item): item is PortalPermission => typeof item === 'string' && allowed.has(item));
}

function isBootAdminEmail(fbUser: FirebaseUser): boolean {
  return Boolean(
    fbUser.emailVerified &&
      (fbUser.email || '').trim().toLowerCase() === PORTAL_BOOT_ADMIN_EMAIL.toLowerCase()
  );
}

function mapPortalUser(uid: string, d: Record<string, unknown>): PortalUserDoc {
  return {
    uid,
    email: String(d.email || ''),
    displayName: String(d.displayName || 'عضو'),
    photoURL: String(d.photoURL || ''),
    phone: String(d.phone || ''),
    preferredAccount: typeof d.preferredAccount === 'string' ? d.preferredAccount : '',
    profileUpdatedAtCairo: typeof d.profileUpdatedAtCairo === 'string' ? d.profileUpdatedAtCairo : '',
    role: sanitizeRole(d.role),
    isActive: d.isActive !== false,
    permissions: sanitizePermissions(d.permissions),
    createdAtCairo: String(d.createdAtCairo || ''),
    lastLoginCairo: String(d.lastLoginCairo || ''),
    updatedAtMs: typeof d.updatedAtMs === 'number' ? d.updatedAtMs : 0,
  };
}

function mapPortalService(id: string, d: Record<string, unknown>): PortalServiceDoc {
  const dirs = Array.isArray(d.supportedDirections)
    ? d.supportedDirections.filter(
        (x): x is PortalRequestDirection => x === 'receive' || x === 'send' || x === 'exchange'
      )
    : (['receive', 'send', 'exchange'] as PortalRequestDirection[]);
  return {
    id,
    name: String(d.name || ''),
    shortCode: (String(d.shortCode || id) as PortalTransferType) || 'other',
    category:
      d.category === 'wallets' || d.category === 'banking' || d.category === 'digital' || d.category === 'other'
        ? d.category
        : 'other',
    description: String(d.description || ''),
    feeLabel: String(d.feeLabel || ''),
    minAmountText: String(d.minAmountText || ''),
    maxAmountText: String(d.maxAmountText || ''),
    processingTime: String(d.processingTime || ''),
    instructions: String(d.instructions || ''),
    supportedDirections: dirs.length > 0 ? dirs : ['receive', 'send', 'exchange'],
    isEnabled: d.isEnabled !== false,
    sortOrder: typeof d.sortOrder === 'number' ? d.sortOrder : 99,
    updatedAtCairo: String(d.updatedAtCairo || ''),
    updatedAtMs: typeof d.updatedAtMs === 'number' ? d.updatedAtMs : 0,
    availableAmountText: typeof d.availableAmountText === 'string' ? d.availableAmountText : '',
    ...(typeof d.availableAmountValue === 'number' && Number.isFinite(d.availableAmountValue)
      ? { availableAmountValue: d.availableAmountValue }
      : {}),
    dailyLimitText: typeof d.dailyLimitText === 'string' ? d.dailyLimitText : '',
    commissionPercent:
      typeof d.commissionPercent === 'number' ? d.commissionPercent : DEFAULT_COMMISSION_PERCENT,
    minAmountValue:
      typeof d.minAmountValue === 'number' ? d.minAmountValue : DEFAULT_MIN_AMOUNT_EGP,
    receivingAccount: typeof d.receivingAccount === 'string' ? d.receivingAccount : '',
    allowedTargetTypes: Array.isArray(d.allowedTargetTypes)
      ? d.allowedTargetTypes.filter((x): x is PortalTransferType =>
          ALL_PORTAL_TRANSFER_TYPES.includes(x as PortalTransferType)
        )
      : undefined,
  };
}

function sanitizeTargetAccounts(raw: unknown): PortalReceiverAccount[] {
  if (!Array.isArray(raw)) return [];
  const result: PortalReceiverAccount[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const account = String(obj.account || '').trim().slice(0, 200);
    const partyName = String(obj.partyName || '').trim().slice(0, 120);
    if (!account || !partyName) continue;
    const entry: PortalReceiverAccount = { account, partyName };
    if (obj.amount !== undefined && obj.amount !== null && obj.amount !== '') {
      const num = Number(obj.amount);
      if (Number.isFinite(num) && num >= 0 && num <= 100000000) {
        entry.amount = Math.round(num * 100) / 100;
      }
    }
    result.push(entry);
    if (result.length >= MAX_RECEIVER_ACCOUNTS) break;
  }
  return result;
}

function mapPortalRequest(id: string, d: Record<string, unknown>): PortalRequestDoc {
  const statusRaw = String(d.status || 'pending');
  const status: PortalRequestStatus =
    statusRaw === 'reviewing' ||
    statusRaw === 'approved' ||
    statusRaw === 'completed' ||
    statusRaw === 'rejected' ||
    statusRaw === 'cancelled'
      ? statusRaw
      : 'pending';
  const dirRaw = String(d.direction || 'receive');
  const direction: PortalRequestDirection =
    dirRaw === 'send' || dirRaw === 'exchange' ? dirRaw : 'receive';
  const currency = sanitizePortalCurrency(d.currency);
  const mappedReceivers = sanitizeTargetAccounts(d.targetAccounts);

  return {
    id,
    refCode: String(d.refCode || id),
    ownerUid: String(d.ownerUid || ''),
    ownerEmail: String(d.ownerEmail || ''),
    ownerName: String(d.ownerName || ''),
    ownerPhone: String(d.ownerPhone || ''),
    serviceType: (String(d.serviceType || 'other') as PortalTransferType) || 'other',
    serviceName: String(d.serviceName || ''),
    direction,
    amountValue: typeof d.amountValue === 'number' ? d.amountValue : Number(d.amountValue || 0),
    currency,
    accountOrWallet: String(d.accountOrWallet || ''),
    partyName: String(d.partyName || ''),
    targetServiceType: (String(d.targetServiceType || '') as PortalTransferType | '') || '',
    targetAccount: String(d.targetAccount || ''),
    ...(mappedReceivers.length > 0 ? { targetAccounts: mappedReceivers } : {}),
    referenceNumber: String(d.referenceNumber || ''),
    notes: String(d.notes || ''),
    proofSummary: String(d.proofSummary || ''),
    status,
    adminReply: String(d.adminReply || ''),
    assignedToName: String(d.assignedToName || ''),
    handledByUid: String(d.handledByUid || ''),
    handledAtCairo: String(d.handledAtCairo || ''),
    repliedAtCairo: String(d.repliedAtCairo || ''),
    createdAtCairo: String(d.createdAtCairo || ''),
    createdAtMs: typeof d.createdAtMs === 'number' ? d.createdAtMs : 0,
    updatedAtMs: typeof d.updatedAtMs === 'number' ? d.updatedAtMs : 0,
    feePercent: typeof d.feePercent === 'number' ? d.feePercent : 0,
    feeAmount: typeof d.feeAmount === 'number' ? d.feeAmount : 0,
    netAmount: typeof d.netAmount === 'number' ? d.netAmount : Number(d.amountValue || 0),
    targetPartyName: typeof d.targetPartyName === 'string' ? d.targetPartyName : '',
    proofImageData: typeof d.proofImageData === 'string' ? d.proofImageData : '',
    proofUploadedAtCairo: typeof d.proofUploadedAtCairo === 'string' ? d.proofUploadedAtCairo : '',
    fromBankCurrency: sanitizeBankCurrency(d.fromBankCurrency),
    fromBankName: typeof d.fromBankName === 'string' ? d.fromBankName : '',
    fromBankMethod: sanitizeBopMethod(d.fromBankMethod),
    toBankCurrency: sanitizeBankCurrency(d.toBankCurrency),
    toBankName: typeof d.toBankName === 'string' ? d.toBankName : '',
    toBankMethod: sanitizeBopMethod(d.toBankMethod),
    ...(d.targetCurrency ? { targetCurrency: sanitizePortalCurrency(d.targetCurrency) } : {}),
    ...(typeof d.exchangeRate === 'number' && Number.isFinite(d.exchangeRate)
      ? { exchangeRate: d.exchangeRate }
      : {}),
    ...(typeof d.exchangeRateSource === 'string'
      ? { exchangeRateSource: d.exchangeRateSource }
      : {}),
    ...(typeof d.convertedNetAmount === 'number' && Number.isFinite(d.convertedNetAmount)
      ? { convertedNetAmount: d.convertedNetAmount }
      : {}),
  };
}

let persistenceReady: Promise<void> | null = null;

export function ensurePortalPersistence(): Promise<void> {
  if (!persistenceReady) {
    persistenceReady = setPersistence(portalAuth, browserLocalPersistence).catch((err) => {
      console.warn('Could not enforce local persistence:', err);
    });
  }
  return persistenceReady;
}

const inFlightProfileSync = new Map<string, Promise<PortalUserDoc>>();

export async function signInPortalWithGoogle(): Promise<PortalUserDoc> {
  await ensurePortalPersistence();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(portalAuth, provider);
  await cred.user.getIdToken(true).catch(() => {});
  return ensurePortalUserProfile(cred.user, true);
}

export async function signOutPortal(): Promise<void> {
  await signOut(portalAuth);
}

export async function ensurePortalUserProfile(
  fbUser: FirebaseUser,
  touchLoginStamp = false
): Promise<PortalUserDoc> {
  const existingFlight = inFlightProfileSync.get(fbUser.uid);
  if (existingFlight) {
    return existingFlight;
  }

  const run = async (): Promise<PortalUserDoc> => {
    if (typeof portalAuth.authStateReady === 'function') {
      await portalAuth.authStateReady().catch(() => {});
    }
    const userRef = doc(portalDb, 'portalUsers', fbUser.uid);
    const stamp = getCairoNowStamp();
    const bootAdmin = isBootAdminEmail(fbUser);

    let snap;
    try {
      snap = await getDoc(userRef);
    } catch (err) {
      const code = String((err as { code?: unknown })?.code || '').toLowerCase();
      if (code === 'permission-denied') {
        await fbUser.getIdToken(true).catch(() => {});
        try {
          snap = await getDoc(userRef);
        } catch (retryErr) {
          handlePortalFirestoreError(retryErr, OperationType.GET, `portalUsers/${fbUser.uid}`);
        }
      } else {
        handlePortalFirestoreError(err, OperationType.GET, `portalUsers/${fbUser.uid}`);
      }
    }

    if (!snap.exists()) {
      const safeName =
        (fbUser.displayName || (fbUser.email || '').split('@')[0] || 'عضو')
          .trim()
          .slice(0, 120) || 'عضو';
      const payload: PortalUserDoc = {
        uid: fbUser.uid,
        email: (fbUser.email || '').trim().slice(0, 160),
        displayName: safeName,
        photoURL: (fbUser.photoURL || '').slice(0, 500),
        phone: (fbUser.phoneNumber || '').slice(0, 40),
        role: bootAdmin ? 'admin' : 'member',
        isActive: true,
        permissions: bootAdmin ? [...PORTAL_PERMISSIONS] : [],
        createdAtCairo: stamp.display,
        lastLoginCairo: stamp.display,
        updatedAtMs: stamp.ms,
      };
      try {
        await setDoc(userRef, payload);
      } catch (err) {
        const code = String((err as { code?: unknown })?.code || '').toLowerCase();
        if (code === 'permission-denied' && bootAdmin) {
          await fbUser.getIdToken(true).catch(() => {});
          try {
            await setDoc(userRef, payload);
          } catch (retryErr) {
            handlePortalFirestoreError(retryErr, OperationType.CREATE, `portalUsers/${fbUser.uid}`);
          }
        } else {
          handlePortalFirestoreError(err, OperationType.CREATE, `portalUsers/${fbUser.uid}`);
        }
      }
      return payload;
    }

    const existing = mapPortalUser(fbUser.uid, snap.data() as Record<string, unknown>);
    if (
      bootAdmin &&
      (existing.role !== 'admin' ||
        !existing.isActive ||
        existing.permissions.length < PORTAL_PERMISSIONS.length)
    ) {
      const safeName =
        (existing.displayName || fbUser.displayName || 'المدير العام').trim().slice(0, 120) ||
        'المدير العام';
      const preservedPhoto = (existing.photoURL || fbUser.photoURL || '').slice(0, 500);
      const upgraded: Record<string, unknown> = {
        displayName: safeName,
        photoURL: preservedPhoto,
        role: 'admin',
        isActive: true,
        permissions: [...PORTAL_PERMISSIONS],
        lastLoginCairo: stamp.display,
        updatedAtMs: stamp.ms,
      };
      try {
        await updateDoc(userRef, upgraded);
      } catch (err) {
        handlePortalFirestoreError(err, OperationType.UPDATE, `portalUsers/${fbUser.uid}`);
      }
      return {
        ...existing,
        displayName: safeName,
        photoURL: preservedPhoto,
        role: 'admin',
        isActive: true,
        permissions: [...PORTAL_PERMISSIONS],
        lastLoginCairo: stamp.display,
        updatedAtMs: stamp.ms,
      };
    }

    if (touchLoginStamp && existing.isActive) {
      // Never overwrite member-edited profile fields (displayName, phone, preferredAccount, profileUpdatedAtCairo)
      // or an existing photoURL on subsequent logins. Only fill photoURL if it is currently empty.
      const patch: Record<string, unknown> = {
        lastLoginCairo: stamp.display,
        updatedAtMs: stamp.ms,
      };
      let nextPhoto = existing.photoURL;
      if (!existing.photoURL && fbUser.photoURL) {
        nextPhoto = fbUser.photoURL.slice(0, 500);
        patch.photoURL = nextPhoto;
      }
      try {
        await updateDoc(userRef, patch);
        return {
          ...existing,
          photoURL: nextPhoto,
          lastLoginCairo: stamp.display,
          updatedAtMs: stamp.ms,
        };
      } catch (err) {
        console.warn('Could not update lastLoginCairo stamp:', err);
        return existing;
      }
    }

    return existing;
  };

  const promise = run().finally(() => {
    inFlightProfileSync.delete(fbUser.uid);
  });
  inFlightProfileSync.set(fbUser.uid, promise);
  return promise;
}

export function subscribePortalAuth(
  onUser: (user: PortalUserDoc | null, fbUser: FirebaseUser | null) => void,
  onError: (err: Error) => void
): () => void {
  void ensurePortalPersistence();
  let unsubDoc: (() => void) | null = null;
  let cancelled = false;

  const unsubAuth = onAuthStateChanged(portalAuth, async (fbUser) => {
    if (unsubDoc) {
      unsubDoc();
      unsubDoc = null;
    }
    if (cancelled) return;
    if (!fbUser) {
      onUser(null, null);
      return;
    }
    try {
      const profile = await ensurePortalUserProfile(fbUser, false);
      if (cancelled) return;
      onUser(profile, fbUser);

      const userRef = doc(portalDb, 'portalUsers', fbUser.uid);
      unsubDoc = onSnapshot(
        userRef,
        (snap) => {
          if (cancelled || !snap.exists()) return;
          onUser(mapPortalUser(fbUser.uid, snap.data() as Record<string, unknown>), fbUser);
        },
        (err) => {
          console.warn('Portal profile listener error:', err);
        }
      );
    } catch (err) {
      if (!cancelled) {
        onError(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });

  return () => {
    cancelled = true;
    unsubAuth();
    if (unsubDoc) unsubDoc();
  };
}

export async function updateMyPortalProfile(
  user: PortalUserDoc,
  input: { displayName: string; phone: string; preferredAccount?: string }
): Promise<PortalUserDoc> {
  const cleanName = input.displayName.trim().slice(0, 120);
  const cleanPhone = input.phone.trim().slice(0, 40);
  const cleanPreferredAccount = (input.preferredAccount ?? '').trim().slice(0, 200);
  if (!cleanName) {
    throw new Error('يرجى إدخال الاسم المعروض');
  }
  const stamp = getCairoNowStamp();
  const patch: Record<string, unknown> = {
    displayName: cleanName,
    phone: cleanPhone,
    preferredAccount: cleanPreferredAccount,
    profileUpdatedAtCairo: stamp.display,
    updatedAtMs: stamp.ms,
  };
  try {
    await updateDoc(doc(portalDb, 'portalUsers', user.uid), patch);
    return {
      ...user,
      displayName: cleanName,
      phone: cleanPhone,
      preferredAccount: cleanPreferredAccount,
      profileUpdatedAtCairo: stamp.display,
      updatedAtMs: stamp.ms,
    };
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.UPDATE, `portalUsers/${user.uid}`);
  }
}

export async function fetchPortalSettings(): Promise<PortalSettingsDoc> {
  try {
    const snap = await getDoc(doc(portalDb, 'portalSettings', 'config'));
    if (!snap.exists()) return { ...DEFAULT_PORTAL_SETTINGS };
    const d = snap.data() as Record<string, unknown>;
    return {
      portalTitle: String(d.portalTitle || DEFAULT_PORTAL_SETTINGS.portalTitle),
      welcomeMessage: String(d.welcomeMessage || DEFAULT_PORTAL_SETTINGS.welcomeMessage),
      workingHours: String(d.workingHours || DEFAULT_PORTAL_SETTINGS.workingHours),
      contactWhatsApp: String(d.contactWhatsApp || ''),
      contactPhone: String(d.contactPhone || ''),
      noticeBanner: String(d.noticeBanner || ''),
      isOpen: d.isOpen !== false,
      updatedAtCairo: String(d.updatedAtCairo || ''),
      updatedAtMs: typeof d.updatedAtMs === 'number' ? d.updatedAtMs : 0,
      defaultCommissionPercent:
        typeof d.defaultCommissionPercent === 'number'
          ? d.defaultCommissionPercent
          : DEFAULT_COMMISSION_PERCENT,
      defaultMinCommissionEgp:
        typeof d.defaultMinCommissionEgp === 'number'
          ? Math.max(0, Math.min(100000, d.defaultMinCommissionEgp))
          : DEFAULT_MIN_COMMISSION_EGP,
      defaultMinAmountEgp:
        typeof d.defaultMinAmountEgp === 'number'
          ? d.defaultMinAmountEgp
          : DEFAULT_MIN_AMOUNT_EGP,
      disclaimerText:
        typeof d.disclaimerText === 'string' && d.disclaimerText.trim()
          ? d.disclaimerText
          : DEFAULT_DISCLAIMER_TEXT,
      showLiveFeedToasts: d.showLiveFeedToasts !== false,
      liveFeedIntervalSec:
        typeof d.liveFeedIntervalSec === 'number'
          ? Math.max(15, Math.min(600, Math.round(d.liveFeedIntervalSec)))
          : 45,
      liveFeedSoundEnabled: d.liveFeedSoundEnabled !== false,
      adibIban: typeof d.adibIban === 'string' ? d.adibIban : '',
      adibBeneficiaryName: typeof d.adibBeneficiaryName === 'string' ? d.adibBeneficiaryName : '',
      bopAccountIls: typeof d.bopAccountIls === 'string' ? d.bopAccountIls : '',
      bopAccountUsd: typeof d.bopAccountUsd === 'string' ? d.bopAccountUsd : '',
      bopPhone: typeof d.bopPhone === 'string' ? d.bopPhone : '',
      bopBeneficiaryName: typeof d.bopBeneficiaryName === 'string' ? d.bopBeneficiaryName : '',
      bankPalestineCommissionPercent:
        typeof d.bankPalestineCommissionPercent === 'number'
          ? Math.max(0, Math.min(50, d.bankPalestineCommissionPercent))
          : BANK_PALESTINE_COMMISSION_PERCENT,
      walletToInstapayCommissionPercent:
        typeof d.walletToInstapayCommissionPercent === 'number'
          ? Math.max(0, Math.min(50, d.walletToInstapayCommissionPercent))
          : WALLET_TO_INSTAPAY_COMMISSION_PERCENT,
      walletToInstapayMinAmountEgp:
        typeof d.walletToInstapayMinAmountEgp === 'number'
          ? Math.max(0, Math.min(1000000, d.walletToInstapayMinAmountEgp))
          : WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP,
      walletToInstapayMinCommissionEgp:
        typeof d.walletToInstapayMinCommissionEgp === 'number'
          ? Math.max(0, Math.min(100000, d.walletToInstapayMinCommissionEgp))
          : WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP,
      useLiveFxRates: d.useLiveFxRates !== false,
      usdToEgpRate:
        typeof d.usdToEgpRate === 'number' && Number.isFinite(d.usdToEgpRate) && d.usdToEgpRate >= 0
          ? d.usdToEgpRate
          : 0,
      ilsToEgpRate:
        typeof d.ilsToEgpRate === 'number' && Number.isFinite(d.ilsToEgpRate) && d.ilsToEgpRate >= 0
          ? d.ilsToEgpRate
          : 0,
    };
  } catch (err) {
    console.warn('Could not load portal settings, using defaults:', err);
    return { ...DEFAULT_PORTAL_SETTINGS };
  }
}

export async function savePortalSettings(settings: Omit<PortalSettingsDoc, 'updatedAtCairo' | 'updatedAtMs'>): Promise<PortalSettingsDoc> {
  const stamp = getCairoNowStamp();
  const safeComm = Math.max(0, Math.min(50, Number(settings.defaultCommissionPercent ?? DEFAULT_COMMISSION_PERCENT) || 0));
  const safeMinComm = Math.max(0, Math.min(100000, Number(settings.defaultMinCommissionEgp ?? DEFAULT_MIN_COMMISSION_EGP) || 0));
  const safeMin = Math.max(0, Math.min(1000000, Number(settings.defaultMinAmountEgp ?? DEFAULT_MIN_AMOUNT_EGP) || 0));
  const safeInterval = Math.max(15, Math.min(600, Math.round(Number(settings.liveFeedIntervalSec ?? 45) || 45)));
  const payload: PortalSettingsDoc = {
    portalTitle: settings.portalTitle.trim().slice(0, 120) || DEFAULT_PORTAL_SETTINGS.portalTitle,
    welcomeMessage: settings.welcomeMessage.trim().slice(0, 500),
    workingHours: settings.workingHours.trim().slice(0, 200),
    contactWhatsApp: settings.contactWhatsApp.trim().slice(0, 40),
    contactPhone: settings.contactPhone.trim().slice(0, 40),
    noticeBanner: settings.noticeBanner.trim().slice(0, 400),
    isOpen: Boolean(settings.isOpen),
    updatedAtCairo: stamp.display,
    updatedAtMs: stamp.ms,
    defaultCommissionPercent: Math.round(safeComm * 100) / 100,
    defaultMinCommissionEgp: Math.round(safeMinComm * 100) / 100,
    defaultMinAmountEgp: Math.round(safeMin * 100) / 100,
    disclaimerText: (settings.disclaimerText ?? DEFAULT_DISCLAIMER_TEXT).trim().slice(0, 1000),
    showLiveFeedToasts: settings.showLiveFeedToasts !== false,
    liveFeedIntervalSec: safeInterval,
    liveFeedSoundEnabled: settings.liveFeedSoundEnabled !== false,
    adibIban: (settings.adibIban || '').trim().slice(0, 120),
    adibBeneficiaryName: (settings.adibBeneficiaryName || '').trim().slice(0, 120),
    bopAccountIls: (settings.bopAccountIls || '').trim().slice(0, 120),
    bopAccountUsd: (settings.bopAccountUsd || '').trim().slice(0, 120),
    bopPhone: (settings.bopPhone || '').trim().slice(0, 60),
    bopBeneficiaryName: (settings.bopBeneficiaryName || '').trim().slice(0, 120),
    bankPalestineCommissionPercent: Math.round(
      Math.max(0, Math.min(50, Number(settings.bankPalestineCommissionPercent ?? BANK_PALESTINE_COMMISSION_PERCENT) || 0)) * 100
    ) / 100,
    walletToInstapayCommissionPercent: Math.round(
      Math.max(0, Math.min(50, Number(settings.walletToInstapayCommissionPercent ?? WALLET_TO_INSTAPAY_COMMISSION_PERCENT) || 0)) * 100
    ) / 100,
    walletToInstapayMinAmountEgp: Math.round(
      Math.max(0, Math.min(1000000, Number(settings.walletToInstapayMinAmountEgp ?? WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP) || 0)) * 100
    ) / 100,
    walletToInstapayMinCommissionEgp: Math.round(
      Math.max(0, Math.min(100000, Number(settings.walletToInstapayMinCommissionEgp ?? WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP) || 0)) * 100
    ) / 100,
    useLiveFxRates: settings.useLiveFxRates !== false,
    usdToEgpRate: Math.round(
      Math.max(0, Math.min(10000, Number(settings.usdToEgpRate ?? 0) || 0)) * 10000
    ) / 10000,
    ilsToEgpRate: Math.round(
      Math.max(0, Math.min(10000, Number(settings.ilsToEgpRate ?? 0) || 0)) * 10000
    ) / 10000,
  };
  try {
    await setDoc(doc(portalDb, 'portalSettings', 'config'), payload);
    return payload;
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.WRITE, 'portalSettings/config');
  }
}

export async function fetchPortalServices(): Promise<{
  services: PortalServiceDoc[];
  isFromFirestore: boolean;
}> {
  try {
    const snap = await getDocs(collection(portalDb, 'portalServices'));
    if (snap.empty) {
      return { services: [...DEFAULT_PORTAL_SERVICES], isFromFirestore: false };
    }
    const items = snap.docs.map((d) => mapPortalService(d.id, d.data() as Record<string, unknown>));
    items.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ar'));
    return { services: items, isFromFirestore: true };
  } catch (err) {
    console.warn('Could not load portal services, using defaults:', err);
    return { services: [...DEFAULT_PORTAL_SERVICES], isFromFirestore: false };
  }
}

export async function seedDefaultPortalServices(): Promise<PortalServiceDoc[]> {
  const stamp = getCairoNowStamp();
  const batch = writeBatch(portalDb);
  const seeded: PortalServiceDoc[] = DEFAULT_PORTAL_SERVICES.map((svc) => ({
    ...svc,
    updatedAtCairo: stamp.display,
    updatedAtMs: stamp.ms,
  }));
  for (const svc of seeded) {
    batch.set(doc(portalDb, 'portalServices', svc.id), svc);
  }
  try {
    await batch.commit();
    return seeded;
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.WRITE, 'portalServices');
  }
}

export async function savePortalService(service: Omit<PortalServiceDoc, 'updatedAtCairo' | 'updatedAtMs'>): Promise<PortalServiceDoc> {
  const stamp = getCairoNowStamp();
  const safeComm = Math.max(0, Math.min(50, Number(service.commissionPercent ?? DEFAULT_COMMISSION_PERCENT) || 0));
  const safeMin = Math.max(0, Math.min(1000000, Number(service.minAmountValue ?? DEFAULT_MIN_AMOUNT_EGP) || 0));
  const safeAllowedTargets = Array.isArray(service.allowedTargetTypes)
    ? Array.from(
        new Set(
          service.allowedTargetTypes.filter(
            (x): x is PortalTransferType =>
              ALL_PORTAL_TRANSFER_TYPES.includes(x) && x !== service.shortCode
          )
        )
      ).slice(0, 8)
    : undefined;
  const hasAvailVal =
    typeof service.availableAmountValue === 'number' &&
    Number.isFinite(service.availableAmountValue) &&
    service.availableAmountValue >= 0;
  const safeAvailVal = hasAvailVal
    ? Math.max(0, Math.min(100000000, Math.round(service.availableAmountValue! * 100) / 100))
    : undefined;
  const payload: PortalServiceDoc = {
    id: service.id.trim(),
    name: service.name.trim().slice(0, 120),
    shortCode: service.shortCode,
    category: service.category,
    description: service.description.trim().slice(0, 400),
    feeLabel: service.feeLabel.trim().slice(0, 120),
    minAmountText: service.minAmountText.trim().slice(0, 80),
    maxAmountText: service.maxAmountText.trim().slice(0, 80),
    processingTime: service.processingTime.trim().slice(0, 100),
    instructions: service.instructions.trim().slice(0, 600),
    supportedDirections: service.supportedDirections.length > 0 ? service.supportedDirections : ['receive', 'send', 'exchange'],
    isEnabled: Boolean(service.isEnabled),
    sortOrder: Math.max(0, Math.min(999, Math.round(service.sortOrder))),
    updatedAtCairo: stamp.display,
    updatedAtMs: stamp.ms,
    availableAmountText: (service.availableAmountText || '').trim().slice(0, 120),
    ...(safeAvailVal !== undefined ? { availableAmountValue: safeAvailVal } : {}),
    dailyLimitText: (service.dailyLimitText || '').trim().slice(0, 120),
    commissionPercent: Math.round(safeComm * 100) / 100,
    minAmountValue: Math.round(safeMin * 100) / 100,
    receivingAccount: (service.receivingAccount || '').trim().slice(0, 240),
    ...(safeAllowedTargets !== undefined ? { allowedTargetTypes: safeAllowedTargets } : {}),
  };
  try {
    await setDoc(doc(portalDb, 'portalServices', payload.id), payload);
    return payload;
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.WRITE, `portalServices/${payload.id}`);
  }
}

export async function deletePortalService(serviceId: string): Promise<void> {
  try {
    await deleteDoc(doc(portalDb, 'portalServices', serviceId));
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.DELETE, `portalServices/${serviceId}`);
  }
}

export interface CreatePortalRequestInput {
  serviceType: PortalTransferType;
  serviceName: string;
  direction: PortalRequestDirection;
  amountValue: number;
  currency: PortalCurrency;
  accountOrWallet: string;
  partyName: string;
  ownerPhone: string;
  targetServiceType?: PortalTransferType | '';
  targetAccount?: string;
  targetPartyName?: string;
  targetAccounts?: PortalReceiverAccount[];
  feePercent?: number;
  feeAmount?: number;
  netAmount?: number;
  referenceNumber?: string;
  notes?: string;
  proofSummary?: string;
  proofImageData?: string;
  fromBankCurrency?: PortalBankCurrency | '';
  fromBankName?: string;
  fromBankMethod?: PortalBopMethod | '';
  toBankCurrency?: PortalBankCurrency | '';
  toBankName?: string;
  toBankMethod?: PortalBopMethod | '';
  targetCurrency?: PortalCurrency;
  exchangeRate?: number;
  exchangeRateSource?: string;
  convertedNetAmount?: number;
}

export async function createPortalRequest(
  user: PortalUserDoc,
  input: CreatePortalRequestInput
): Promise<PortalRequestDoc> {
  const stamp = getCairoNowStamp();
  const stampMs = Math.max(0, Math.trunc(stamp.ms));
  const safeCreatedAtCairo = (stamp.display || '2027-01-01 00:00:00').slice(0, 32);
  const id = generateRequestId();
  const refCode = generateRefCode(stamp.datePart).slice(0, 40) || `Z-${stampMs}`;
  const rawAmt = Number(input.amountValue);
  const amountVal = Number.isFinite(rawAmt) && rawAmt > 0 ? Math.min(100000000, Math.round(rawAmt * 100) / 100) : 0;
  const rawFeePct = Number(input.feePercent ?? 0);
  const feePct = Number.isFinite(rawFeePct) ? Math.max(0, Math.min(50, Math.round(rawFeePct * 100) / 100)) : 0;
  const rawFeeAmt = input.feeAmount !== undefined ? Number(input.feeAmount) : (amountVal * feePct) / 100;
  const feeAmt = Number.isFinite(rawFeeAmt) ? Math.max(0, Math.min(100000000, Math.round(rawFeeAmt * 100) / 100)) : 0;
  const rawNetAmt = input.netAmount !== undefined ? Number(input.netAmount) : amountVal - feeAmt;
  const netAmt = Number.isFinite(rawNetAmt) ? Math.max(0, Math.min(100000000, Math.round(rawNetAmt * 100) / 100)) : 0;
  const proofData = (input.proofImageData || '').trim();
  const safeTargetAccounts =
    input.direction === 'exchange' ? sanitizeTargetAccounts(input.targetAccounts) : [];
  const primaryReceiver = safeTargetAccounts[0];
  const safeOwnerName = (user.displayName || user.email || 'عضو').trim().slice(0, 120) || 'عضو';
  const safeServiceName = (input.serviceName || PORTAL_TRANSFER_TYPE_LABELS[input.serviceType] || 'تحويل').trim().slice(0, 120) || 'تحويل';
  const validProofImage =
    proofData.length <= 600000 && /^data:image\/(jpeg|jpg|png|webp);base64,/i.test(proofData)
      ? proofData
      : '';
  const activeUid = portalAuth.currentUser?.uid || user.uid;
  const safeFromBankCur = sanitizeBankCurrency(input.fromBankCurrency);
  const safeFromBankMethod = sanitizeBopMethod(input.fromBankMethod);
  const safeToBankCur = sanitizeBankCurrency(input.toBankCurrency);
  const safeToBankMethod = sanitizeBopMethod(input.toBankMethod);
  const safeTargetCurrency = input.targetCurrency ? sanitizePortalCurrency(input.targetCurrency) : undefined;
  const safeExchangeRate =
    typeof input.exchangeRate === 'number' && Number.isFinite(input.exchangeRate) && input.exchangeRate >= 0
      ? Math.round(Math.min(100000, input.exchangeRate) * 10000) / 10000
      : undefined;
  const safeExchangeRateSource = input.exchangeRateSource
    ? input.exchangeRateSource.trim().slice(0, 60)
    : '';
  const safeConvertedNet =
    typeof input.convertedNetAmount === 'number' && Number.isFinite(input.convertedNetAmount) && input.convertedNetAmount >= 0
      ? Math.round(Math.min(100000000, input.convertedNetAmount) * 100) / 100
      : undefined;

  const payload: PortalRequestDoc = {
    id,
    refCode,
    ownerUid: activeUid,
    ownerEmail: (portalAuth.currentUser?.email || user.email || '').trim().slice(0, 160),
    ownerName: safeOwnerName,
    ownerPhone: (input.ownerPhone || '').trim().slice(0, 40),
    serviceType: input.serviceType,
    serviceName: safeServiceName,
    direction: input.direction,
    amountValue: amountVal,
    currency: sanitizePortalCurrency(input.currency),
    accountOrWallet: (input.accountOrWallet || '').trim().slice(0, 200),
    partyName: (input.partyName || '').trim().slice(0, 120),
    targetServiceType: input.direction === 'exchange' ? input.targetServiceType || '' : '',
    targetAccount:
      input.direction === 'exchange'
        ? (primaryReceiver?.account || input.targetAccount || '').trim().slice(0, 200)
        : '',
    targetPartyName:
      input.direction === 'exchange'
        ? (primaryReceiver?.partyName || input.targetPartyName || '').trim().slice(0, 120)
        : '',
    ...(safeTargetAccounts.length > 0 ? { targetAccounts: safeTargetAccounts } : {}),
    referenceNumber: (input.referenceNumber || '').trim().slice(0, 120),
    notes: (input.notes || '').trim().slice(0, 1000),
    proofSummary: (input.proofSummary || '').trim().slice(0, 300),
    proofImageData: validProofImage,
    proofUploadedAtCairo: validProofImage ? safeCreatedAtCairo : '',
    feePercent: feePct,
    feeAmount: feeAmt,
    netAmount: netAmt,
    status: 'pending',
    adminReply: '',
    assignedToName: '',
    handledByUid: '',
    handledAtCairo: '',
    repliedAtCairo: '',
    createdAtCairo: safeCreatedAtCairo,
    createdAtMs: stampMs,
    updatedAtMs: stampMs,
    ...(safeFromBankCur ? { fromBankCurrency: safeFromBankCur } : {}),
    ...(input.fromBankName ? { fromBankName: input.fromBankName.trim().slice(0, 120) } : {}),
    ...(safeFromBankMethod ? { fromBankMethod: safeFromBankMethod } : {}),
    ...(safeToBankCur ? { toBankCurrency: safeToBankCur } : {}),
    ...(input.toBankName ? { toBankName: input.toBankName.trim().slice(0, 120) } : {}),
    ...(safeToBankMethod ? { toBankMethod: safeToBankMethod } : {}),
    ...(safeTargetCurrency ? { targetCurrency: safeTargetCurrency } : {}),
    ...(safeExchangeRate !== undefined ? { exchangeRate: safeExchangeRate } : {}),
    ...(safeExchangeRateSource ? { exchangeRateSource: safeExchangeRateSource } : {}),
    ...(safeConvertedNet !== undefined ? { convertedNetAmount: safeConvertedNet } : {}),
  };

  const findRuleViolation = (): string | null => {
    const idOk = payload.id.length >= 1 && payload.id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(payload.id);
    if (!idOk) return 'id';
    if (!payload.refCode || payload.refCode.length > 40) return 'refCode';
    if (!payload.ownerUid || !/^[a-zA-Z0-9_-]+$/.test(payload.ownerUid)) return 'ownerUid';
    if (payload.ownerEmail.length > 160) return 'ownerEmail';
    if (!payload.ownerName || payload.ownerName.length > 120) return 'ownerName';
    if (payload.ownerPhone.length > 40) return 'ownerPhone';
    if (!ALL_PORTAL_TRANSFER_TYPES.includes(payload.serviceType)) return 'serviceType';
    if (!payload.serviceName || payload.serviceName.length > 120) return 'serviceName';
    if (!(payload.direction === 'receive' || payload.direction === 'send' || payload.direction === 'exchange')) return 'direction';
    if (!(payload.amountValue > 0 && payload.amountValue <= 100000000)) return 'amountValue';
    if (!['EGP', 'ILS', 'USD', 'USDT', 'EUR'].includes(payload.currency)) return 'currency';
    if (payload.accountOrWallet.length > 200) return 'accountOrWallet';
    if (payload.partyName.length > 120) return 'partyName';
    if (payload.targetServiceType !== '' && !ALL_PORTAL_TRANSFER_TYPES.includes(payload.targetServiceType)) return 'targetServiceType';
    if (payload.targetAccount.length > 200) return 'targetAccount';
    if ((payload.targetPartyName || '').length > 120) return 'targetPartyName';
    if (payload.referenceNumber.length > 120) return 'referenceNumber';
    if (payload.notes.length > 1000) return 'notes';
    if (payload.proofSummary.length > 300) return 'proofSummary';
    if (payload.status !== 'pending') return 'status';
    if (!payload.createdAtCairo || payload.createdAtCairo.length > 32) return 'createdAtCairo';
    if (!Number.isInteger(payload.createdAtMs) || payload.createdAtMs < 0) return 'createdAtMs';
    if (!Number.isInteger(payload.updatedAtMs) || payload.updatedAtMs < 0) return 'updatedAtMs';
    if (payload.feePercent !== undefined && !(payload.feePercent >= 0 && payload.feePercent <= 50)) return 'feePercent';
    if (payload.feeAmount !== undefined && !(payload.feeAmount >= 0 && payload.feeAmount <= 100000000)) return 'feeAmount';
    if (payload.netAmount !== undefined && !(payload.netAmount >= 0 && payload.netAmount <= 100000000)) return 'netAmount';
    if (payload.targetAccounts && payload.targetAccounts.length > 0) {
      const first = payload.targetAccounts[0];
      if (!first.account || first.account.length > 200 || !first.partyName || first.partyName.length > 120) {
        return 'targetAccounts[0]';
      }
      if (first.amount !== undefined && !(first.amount >= 0 && first.amount <= 100000000)) {
        return 'targetAccounts[0].amount';
      }
    }
    if (payload.exchangeRate !== undefined && !(payload.exchangeRate >= 0 && payload.exchangeRate <= 100000)) return 'exchangeRate';
    if ((payload.exchangeRateSource || '').length > 60) return 'exchangeRateSource';
    if (payload.convertedNetAmount !== undefined && !(payload.convertedNetAmount >= 0 && payload.convertedNetAmount <= 100000000)) return 'convertedNetAmount';
    if (portalAuth.currentUser && payload.ownerUid !== portalAuth.currentUser.uid) return 'ownerUid_mismatch';
    return null;
  };

  const preflightViolation = findRuleViolation();
  if (preflightViolation) {
    throw new Error(`بيانات الطلب غير صالحة (${preflightViolation}). يرجى المراجعة والمحاولة مجدداً.`);
  }

  const REQUIRED_KEYS = [
    'id', 'refCode', 'ownerUid', 'ownerEmail', 'ownerName', 'ownerPhone',
    'serviceType', 'serviceName', 'direction', 'amountValue', 'currency',
    'accountOrWallet', 'partyName', 'targetServiceType', 'targetAccount',
    'referenceNumber', 'notes', 'proofSummary', 'status',
    'adminReply', 'assignedToName', 'handledByUid', 'handledAtCairo', 'repliedAtCairo',
    'createdAtCairo', 'createdAtMs', 'updatedAtMs',
  ];
  const ALLOWED_KEYS = new Set([
    ...REQUIRED_KEYS,
    'targetAccounts',
    'feePercent', 'feeAmount', 'netAmount', 'targetPartyName', 'proofImageData', 'proofUploadedAtCairo',
    'fromBankCurrency', 'fromBankName', 'fromBankMethod',
    'toBankCurrency', 'toBankName', 'toBankMethod',
    'targetCurrency', 'exchangeRate', 'exchangeRateSource', 'convertedNetAmount',
  ]);

  const buildNonPiiDiag = async (): Promise<string> => {
    const fbUser = portalAuth.currentUser;
    const keys = Object.keys(payload);
    const missing = REQUIRED_KEYS.filter((k) => !(k in payload));
    const extra = keys.filter((k) => !ALLOWED_KEYS.has(k));
    let docState = 'skip';
    let docActive = '?';
    let docRole = '?';
    if (fbUser?.uid) {
      try {
        const snap = await getDoc(doc(portalDb, 'portalUsers', fbUser.uid));
        if (snap.exists()) {
          const data = snap.data() as Record<string, unknown>;
          docState = '1';
          docActive = String(data.isActive);
          docRole = String(data.role || '?');
        } else {
          docState = '0';
        }
      } catch (readErr) {
        const rc = String((readErr as { code?: unknown })?.code || 'err');
        docState = `e:${rc}`;
      }
    }
    const rcv0 = payload.targetAccounts?.[0];
    const rcvKeys = rcv0 ? Object.keys(rcv0).join('+') : 'none';
    return [
      `auth=${fbUser ? 1 : 0}`,
      `uidM=${fbUser ? (payload.ownerUid === fbUser.uid ? 1 : 0) : 0}`,
      `ev=${fbUser?.emailVerified ? 1 : 0}`,
      `doc=${docState}`,
      `act=${docActive}`,
      `role=${docRole}`,
      `miss=${missing.length > 0 ? missing.join(',') : 0}`,
      `ext=${extra.length > 0 ? extra.join(',') : 0}`,
      `cur=${payload.currency}->${payload.targetCurrency || payload.currency}`,
      `st=${payload.serviceType}->${payload.targetServiceType}`,
      `acct=${payload.accountOrWallet.length}/${payload.partyName.length}`,
      `rcv=${payload.targetAccounts?.length || 0}(${rcvKeys})`,
      `fx=${payload.exchangeRate !== undefined ? typeof payload.exchangeRate : 'n'}`,
      `cna=${payload.convertedNetAmount !== undefined ? typeof payload.convertedNetAmount : 'n'}`,
      `ers=${(payload.exchangeRateSource || '').length}`,
      `amt=${payload.amountValue}`,
      `fee=${payload.feePercent ?? 'n'}`,
      `tsInt=${Number.isInteger(payload.createdAtMs) && Number.isInteger(payload.updatedAtMs) ? 1 : 0}`,
      `idLen=${payload.id.length}`,
    ].join(' | ');
  };

  try {
    await setDoc(doc(portalDb, 'portalRequests', id), payload);
    return payload;
  } catch (err) {
    const code = String((err as { code?: unknown })?.code || '').toLowerCase();
    const msgText = (err instanceof Error ? err.message : String(err)).toLowerCase();
    const isPermErr =
      code.includes('permission') ||
      msgText.includes('permission') ||
      msgText.includes('insufficient');
    if (isPermErr && portalAuth.currentUser) {
      await portalAuth.currentUser.getIdToken(true).catch(() => {});
      await ensurePortalUserProfile(portalAuth.currentUser, false).catch(() => {});
      try {
        await setDoc(doc(portalDb, 'portalRequests', id), payload);
        return payload;
      } catch (retryErr) {
        const diag = await buildNonPiiDiag();
        console.warn('portalRequests create denied diag:', diag);
        const rawMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
        throw new Error(
          JSON.stringify({
            error: rawMsg,
            diag,
            operationType: OperationType.CREATE,
            path: `portalRequests/${id}`,
          })
        );
      }
    }
    if (isPermErr) {
      const diag = await buildNonPiiDiag();
      console.warn('portalRequests create denied diag:', diag);
      const rawMsg = err instanceof Error ? err.message : String(err);
      throw new Error(
        JSON.stringify({
          error: rawMsg,
          diag,
          operationType: OperationType.CREATE,
          path: `portalRequests/${id}`,
        })
      );
    }
    handlePortalFirestoreError(err, OperationType.CREATE, `portalRequests/${id}`);
  }
}

export function subscribeMyPortalRequests(
  uid: string,
  onData: (requests: PortalRequestDoc[]) => void,
  onError: (err: unknown) => void
): () => void {
  const q = query(
    collection(portalDb, 'portalRequests'),
    where('ownerUid', '==', uid),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => mapPortalRequest(d.id, d.data() as Record<string, unknown>));
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => {
      onError(err);
    }
  );
}

export function subscribeAllPortalRequests(
  onData: (requests: PortalRequestDoc[]) => void,
  onError: (err: unknown) => void
): () => void {
  const q = query(
    collection(portalDb, 'portalRequests'),
    orderBy('createdAtMs', 'desc'),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => mapPortalRequest(d.id, d.data() as Record<string, unknown>));
      onData(list);
    },
    (err) => {
      onError(err);
    }
  );
}

export async function cancelMyPortalRequest(reqId: string): Promise<void> {
  const stamp = getCairoNowStamp();
  try {
    await updateDoc(doc(portalDb, 'portalRequests', reqId), {
      status: 'cancelled',
      updatedAtMs: stamp.ms,
    });
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.UPDATE, `portalRequests/${reqId}`);
  }
}

export async function updateMyPendingPortalRequest(
  reqId: string,
  input: {
    accountOrWallet: string;
    referenceNumber: string;
    notes: string;
    ownerPhone: string;
    proofSummary: string;
    partyName?: string;
    targetAccount?: string;
    targetPartyName?: string;
    targetAccounts?: PortalReceiverAccount[];
    proofImageData?: string;
  }
): Promise<void> {
  const stamp = getCairoNowStamp();
  const payload: Record<string, unknown> = {
    accountOrWallet: input.accountOrWallet.trim().slice(0, 200),
    referenceNumber: input.referenceNumber.trim().slice(0, 120),
    notes: input.notes.trim().slice(0, 1000),
    ownerPhone: input.ownerPhone.trim().slice(0, 40),
    proofSummary: input.proofSummary.trim().slice(0, 300),
    updatedAtMs: stamp.ms,
  };
  if (input.partyName !== undefined) {
    payload.partyName = input.partyName.trim().slice(0, 120);
  }
  if (input.targetAccounts !== undefined) {
    const safeList = sanitizeTargetAccounts(input.targetAccounts);
    payload.targetAccounts = safeList;
    if (safeList.length > 0) {
      payload.targetAccount = safeList[0].account;
      payload.targetPartyName = safeList[0].partyName;
    } else {
      if (input.targetAccount !== undefined) {
        payload.targetAccount = input.targetAccount.trim().slice(0, 200);
      }
      if (input.targetPartyName !== undefined) {
        payload.targetPartyName = input.targetPartyName.trim().slice(0, 120);
      }
    }
  } else {
    if (input.targetAccount !== undefined) {
      payload.targetAccount = input.targetAccount.trim().slice(0, 200);
    }
    if (input.targetPartyName !== undefined) {
      payload.targetPartyName = input.targetPartyName.trim().slice(0, 120);
    }
  }
  if (input.proofImageData !== undefined) {
    payload.proofImageData = input.proofImageData.slice(0, 600000);
    payload.proofUploadedAtCairo = input.proofImageData ? stamp.display : '';
  }
  try {
    await updateDoc(doc(portalDb, 'portalRequests', reqId), payload);
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.UPDATE, `portalRequests/${reqId}`);
  }
}

export async function uploadPortalRequestProof(
  reqId: string,
  input: {
    proofImageData: string;
    referenceNumber?: string;
    proofSummary?: string;
    notes?: string;
  }
): Promise<{ uploadedAtCairo: string }> {
  const stamp = getCairoNowStamp();
  const payload: Record<string, unknown> = {
    proofImageData: input.proofImageData,
    proofUploadedAtCairo: stamp.display,
    updatedAtMs: stamp.ms,
  };
  if (input.referenceNumber !== undefined) {
    payload.referenceNumber = input.referenceNumber.trim().slice(0, 120);
  }
  if (input.proofSummary !== undefined) {
    payload.proofSummary = input.proofSummary.trim().slice(0, 300);
  }
  if (input.notes !== undefined) {
    payload.notes = input.notes.trim().slice(0, 1000);
  }
  try {
    await updateDoc(doc(portalDb, 'portalRequests', reqId), payload);
    return { uploadedAtCairo: stamp.display };
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.UPDATE, `portalRequests/${reqId}`);
  }
}

export async function compressReceiptImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('يرجى اختيار ملف صورة صالح (JPG أو PNG أو WebP).');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('حجم الصورة كبير جداً. الحد الأقصى 15 ميجابايت قبل الضغط.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('تعذر قراءة الصورة المختارة.'));
      el.src = objectUrl;
    });

    const maxDim = 960;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذر معالجة الصورة في المتصفح.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let quality = 0.72;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    while (dataUrl.length > 480000 && quality > 0.35) {
      quality -= 0.1;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    if (dataUrl.length > 580000) {
      throw new Error('تعذر ضغط الصورة إلى الحجم المسموح. يرجى اختيار صورة أصغر.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function getRequestTargetServiceName(req: PortalRequestDoc): string {
  if (req.direction === 'exchange' && req.targetServiceType) {
    return PORTAL_TRANSFER_TYPE_LABELS[req.targetServiceType] || req.serviceName;
  }
  return req.serviceName;
}

export async function updatePortalRequestStaff(
  actor: PortalUserDoc,
  reqId: string,
  patch: {
    status?: PortalRequestStatus;
    adminReply?: string;
    assignedToName?: string;
  },
  fullReq?: PortalRequestDoc
): Promise<void> {
  const stamp = getCairoNowStamp();
  const payload: Record<string, unknown> = {
    handledByUid: actor.uid,
    updatedAtMs: stamp.ms,
  };
  if (patch.status !== undefined) {
    payload.status = patch.status;
    payload.handledAtCairo = stamp.display;
  }
  if (patch.assignedToName !== undefined) {
    payload.assignedToName = patch.assignedToName.trim().slice(0, 120);
  }
  if (patch.adminReply !== undefined) {
    payload.adminReply = patch.adminReply.trim().slice(0, 1000);
    payload.repliedAtCairo = stamp.display;
  }
  try {
    await updateDoc(doc(portalDb, 'portalRequests', reqId), payload);
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.UPDATE, `portalRequests/${reqId}`);
  }

  // Sync PII-free summary to portalPublicFeed strictly for real completed requests
  if (patch.status === 'completed' && fullReq) {
    const feedItem: PortalPublicFeedDoc = {
      id: reqId,
      maskedNumber: maskAccountIdentifier(fullReq.accountOrWallet || fullReq.ownerPhone).slice(0, 80),
      fromServiceName: (fullReq.serviceName || PORTAL_TRANSFER_TYPE_LABELS[fullReq.serviceType] || 'تحويل').slice(0, 120),
      toServiceName: getRequestTargetServiceName(fullReq).slice(0, 120),
      amountValue: Math.max(0.01, Math.round(Number(fullReq.amountValue || 0) * 100) / 100),
      currency: fullReq.currency,
      completedAtCairo: stamp.display,
      completedAtMs: stamp.ms,
      isPaused: false,
    };
    try {
      await setDoc(doc(portalDb, 'portalPublicFeed', reqId), feedItem);
    } catch (err) {
      console.warn('Could not sync completed request to portalPublicFeed:', err);
    }
  } else if (patch.status !== undefined && patch.status !== 'completed') {
    try {
      await deleteDoc(doc(portalDb, 'portalPublicFeed', reqId));
    } catch {
      // Ignore if feed doc did not exist
    }
  }
}

export async function deletePortalRequest(reqId: string): Promise<void> {
  try {
    await deleteDoc(doc(portalDb, 'portalRequests', reqId));
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.DELETE, `portalRequests/${reqId}`);
  }
  try {
    await deleteDoc(doc(portalDb, 'portalPublicFeed', reqId));
  } catch {
    // Ignore if feed doc did not exist
  }
}

export async function fetchAllPortalUsers(): Promise<PortalUserDoc[]> {
  try {
    const q = query(collection(portalDb, 'portalUsers'), limit(300));
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => mapPortalUser(d.id, d.data() as Record<string, unknown>));
    const rank: Record<PortalRole, number> = { admin: 0, supervisor: 1, member: 2 };
    list.sort((a, b) => rank[a.role] - rank[b.role] || b.updatedAtMs - a.updatedAtMs);
    return list;
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.LIST, 'portalUsers');
  }
}

export async function updatePortalUserAdmin(
  targetUid: string,
  patch: {
    role: PortalRole;
    isActive: boolean;
    permissions: PortalPermission[];
  }
): Promise<void> {
  const stamp = getCairoNowStamp();
  const safePerms = patch.role === 'admin' ? [...PORTAL_PERMISSIONS] : sanitizePermissions(patch.permissions);
  try {
    await updateDoc(doc(portalDb, 'portalUsers', targetUid), {
      role: patch.role,
      isActive: Boolean(patch.isActive),
      permissions: safePerms,
      updatedAtMs: stamp.ms,
    });
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.UPDATE, `portalUsers/${targetUid}`);
  }
}

function mapPortalPublicFeed(id: string, d: Record<string, unknown>): PortalPublicFeedDoc {
  const currency = sanitizePortalCurrency(d.currency);
  return {
    id,
    maskedNumber: String(d.maskedNumber || '****'),
    fromServiceName: String(d.fromServiceName || ''),
    toServiceName: String(d.toServiceName || ''),
    amountValue: typeof d.amountValue === 'number' ? d.amountValue : Number(d.amountValue || 0),
    currency,
    completedAtCairo: String(d.completedAtCairo || ''),
    completedAtMs: typeof d.completedAtMs === 'number' ? d.completedAtMs : 0,
    isPaused: d.isPaused === true,
  };
}

function mapPortalReview(id: string, d: Record<string, unknown>): PortalReviewDoc {
  return {
    id,
    requestId: String(d.requestId || id),
    refCode: String(d.refCode || ''),
    ownerUid: String(d.ownerUid || ''),
    reviewerName: String(d.reviewerName || 'عميل موثق'),
    fromServiceName: String(d.fromServiceName || ''),
    toServiceName: String(d.toServiceName || ''),
    amountSummary: String(d.amountSummary || ''),
    rating: Math.max(1, Math.min(5, Math.round(Number(d.rating || 5)))),
    comment: String(d.comment || ''),
    isApproved: d.isApproved !== false,
    source: d.source === 'admin' ? 'admin' : 'verified',
    createdAtCairo: String(d.createdAtCairo || ''),
    createdAtMs: typeof d.createdAtMs === 'number' ? d.createdAtMs : 0,
  };
}

export function subscribePortalPublicFeed(
  onData: (items: PortalPublicFeedDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(portalDb, 'portalPublicFeed'),
    orderBy('completedAtMs', 'desc'),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapPortalPublicFeed(d.id, d.data() as Record<string, unknown>))
        .filter((item) => !item.isPaused);
      onData(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeAllPortalPublicFeed(
  onData: (items: PortalPublicFeedDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(portalDb, 'portalPublicFeed'),
    orderBy('completedAtMs', 'desc'),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) =>
        mapPortalPublicFeed(d.id, d.data() as Record<string, unknown>)
      );
      onData(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function setPortalPublicFeedPaused(
  feedId: string,
  isPaused: boolean
): Promise<void> {
  try {
    await updateDoc(doc(portalDb, 'portalPublicFeed', feedId), {
      isPaused: Boolean(isPaused),
    });
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.UPDATE, `portalPublicFeed/${feedId}`);
  }
}

export async function deletePortalPublicFeed(feedId: string): Promise<void> {
  try {
    await deleteDoc(doc(portalDb, 'portalPublicFeed', feedId));
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.DELETE, `portalPublicFeed/${feedId}`);
  }
}

export function subscribeApprovedPortalReviews(
  onData: (reviews: PortalReviewDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(portalDb, 'portalReviews'),
    where('isApproved', '==', true),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => mapPortalReview(d.id, d.data() as Record<string, unknown>));
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeAllPortalReviews(
  onData: (reviews: PortalReviewDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(portalDb, 'portalReviews'),
    orderBy('createdAtMs', 'desc'),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => mapPortalReview(d.id, d.data() as Record<string, unknown>));
      onData(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeMyPortalReviews(
  uid: string,
  onData: (reviews: PortalReviewDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(portalDb, 'portalReviews'),
    where('ownerUid', '==', uid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => mapPortalReview(d.id, d.data() as Record<string, unknown>));
      list.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function submitPortalReview(
  user: PortalUserDoc,
  req: PortalRequestDoc,
  input: { rating: number; comment: string }
): Promise<PortalReviewDoc> {
  const cleanComment = input.comment.trim().slice(0, 400);
  if (cleanComment.length < 2) {
    throw new Error('يرجى كتابة تعليق قصير (حرفين على الأقل).');
  }
  const safeRating = Math.max(1, Math.min(5, Math.round(Number(input.rating) || 5)));
  const stamp = getCairoNowStamp();
  const payload: PortalReviewDoc = {
    id: req.id,
    requestId: req.id,
    refCode: req.refCode.slice(0, 40),
    ownerUid: user.uid,
    reviewerName: maskReviewerName(user.displayName).slice(0, 60),
    fromServiceName: (req.serviceName || PORTAL_TRANSFER_TYPE_LABELS[req.serviceType] || 'تحويل').slice(0, 120),
    toServiceName: getRequestTargetServiceName(req).slice(0, 120),
    amountSummary: `${Number(req.amountValue || 0).toLocaleString('en-US')} ${req.currency}`.slice(0, 60),
    rating: safeRating,
    comment: cleanComment,
    isApproved: true,
    source: 'verified',
    createdAtCairo: stamp.display,
    createdAtMs: stamp.ms,
  };
  try {
    await setDoc(doc(portalDb, 'portalReviews', req.id), payload);
    return payload;
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.CREATE, `portalReviews/${req.id}`);
  }
}

export async function createAdminPortalReview(
  actor: PortalUserDoc,
  input: {
    reviewerName: string;
    rating: number;
    comment: string;
    fromServiceName: string;
    toServiceName: string;
    amountSummary?: string;
    isApproved?: boolean;
  }
): Promise<PortalReviewDoc> {
  const cleanName = input.reviewerName.trim().slice(0, 60);
  if (!cleanName) {
    throw new Error('يرجى إدخال اسم صاحب التعليق.');
  }
  const cleanComment = input.comment.trim().slice(0, 400);
  if (cleanComment.length < 2) {
    throw new Error('يرجى كتابة تعليق (حرفين على الأقل).');
  }
  const cleanFrom = (input.fromServiceName || '').trim().slice(0, 120) || 'خدمة تحويل';
  const cleanTo = (input.toServiceName || '').trim().slice(0, 120) || cleanFrom;
  const safeRating = Math.max(1, Math.min(5, Math.round(Number(input.rating) || 5)));
  const stamp = getCairoNowStamp();
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const id = `admrev_${Date.now()}_${rand}`;

  const payload: PortalReviewDoc = {
    id,
    requestId: id,
    refCode: 'ADMIN',
    ownerUid: actor.uid,
    reviewerName: cleanName,
    fromServiceName: cleanFrom,
    toServiceName: cleanTo,
    amountSummary: (input.amountSummary || '').trim().slice(0, 60),
    rating: safeRating,
    comment: cleanComment,
    isApproved: input.isApproved !== false,
    source: 'admin',
    createdAtCairo: stamp.display,
    createdAtMs: stamp.ms,
  };
  try {
    await setDoc(doc(portalDb, 'portalReviews', id), payload);
    return payload;
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.CREATE, `portalReviews/${id}`);
  }
}

export async function setPortalReviewApproved(reviewId: string, isApproved: boolean): Promise<void> {
  try {
    await updateDoc(doc(portalDb, 'portalReviews', reviewId), { isApproved: Boolean(isApproved) });
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.UPDATE, `portalReviews/${reviewId}`);
  }
}

export async function deletePortalReview(reviewId: string): Promise<void> {
  try {
    await deleteDoc(doc(portalDb, 'portalReviews', reviewId));
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.DELETE, `portalReviews/${reviewId}`);
  }
}

// ==================== INTERNAL MEMBER-SUPERVISOR MESSAGING (/portalThreads) ====================

function mapPortalThread(id: string, d: Record<string, unknown>): PortalThreadDoc {
  return {
    memberUid: String(d.memberUid || id),
    memberName: String(d.memberName || 'عضو'),
    memberEmail: String(d.memberEmail || ''),
    lastMessageText: String(d.lastMessageText || ''),
    lastSenderRole: d.lastSenderRole === 'staff' ? 'staff' : 'member',
    lastMessageAtCairo: String(d.lastMessageAtCairo || ''),
    lastMessageAtMs: typeof d.lastMessageAtMs === 'number' ? d.lastMessageAtMs : 0,
    unreadByStaff: typeof d.unreadByStaff === 'number' ? Math.max(0, Math.trunc(d.unreadByStaff)) : 0,
    unreadByMember: typeof d.unreadByMember === 'number' ? Math.max(0, Math.trunc(d.unreadByMember)) : 0,
    updatedAtMs: typeof d.updatedAtMs === 'number' ? d.updatedAtMs : 0,
  };
}

function mapPortalMessage(id: string, d: Record<string, unknown>): PortalMessageDoc {
  return {
    id,
    memberUid: String(d.memberUid || ''),
    senderUid: String(d.senderUid || ''),
    senderName: String(d.senderName || 'مستخدم'),
    senderRole: d.senderRole === 'staff' ? 'staff' : 'member',
    text: String(d.text || ''),
    createdAtCairo: String(d.createdAtCairo || ''),
    createdAtMs: typeof d.createdAtMs === 'number' ? d.createdAtMs : 0,
  };
}

export function subscribeMyPortalThread(
  memberUid: string,
  onData: (thread: PortalThreadDoc | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const ref = doc(portalDb, 'portalThreads', memberUid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapPortalThread(snap.id, snap.data() as Record<string, unknown>));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeAllPortalThreads(
  onData: (threads: PortalThreadDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(portalDb, 'portalThreads'),
    orderBy('lastMessageAtMs', 'desc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => mapPortalThread(d.id, d.data() as Record<string, unknown>)));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribePortalThreadMessages(
  memberUid: string,
  onData: (messages: PortalMessageDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(portalDb, 'portalThreads', memberUid, 'messages'),
    orderBy('createdAtMs', 'asc'),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => mapPortalMessage(d.id, d.data() as Record<string, unknown>)));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function sendPortalMessage(params: {
  memberUid: string;
  memberName: string;
  memberEmail: string;
  sender: PortalUserDoc;
  senderRole: 'member' | 'staff';
  text: string;
}): Promise<PortalMessageDoc> {
  const cleanText = params.text.trim().slice(0, 2000);
  if (!cleanText) {
    throw new Error('يرجى كتابة نص الرسالة.');
  }
  const stamp = getCairoNowStamp();
  const stampMs = Math.max(0, Math.trunc(stamp.ms));
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const messageId = `msg_${stampMs}_${rand}`;
  const safeSenderUid = portalAuth.currentUser?.uid || params.sender.uid;
  const safeSenderName = (params.sender.displayName || params.sender.email || 'عضو').trim().slice(0, 120) || 'عضو';
  const safeMemberName = (params.memberName || 'عضو').trim().slice(0, 120) || 'عضو';
  const safeMemberEmail = (params.memberEmail || '').trim().slice(0, 160);

  const threadRef = doc(portalDb, 'portalThreads', params.memberUid);
  const msgRef = doc(portalDb, 'portalThreads', params.memberUid, 'messages', messageId);

  let prevUnreadByStaff = 0;
  let prevUnreadByMember = 0;
  try {
    const existingSnap = await getDoc(threadRef);
    if (existingSnap.exists()) {
      const d = existingSnap.data() as Record<string, unknown>;
      prevUnreadByStaff = typeof d.unreadByStaff === 'number' ? Math.max(0, Math.trunc(d.unreadByStaff)) : 0;
      prevUnreadByMember = typeof d.unreadByMember === 'number' ? Math.max(0, Math.trunc(d.unreadByMember)) : 0;
    }
  } catch {
    // proceed with zero baseline if thread is new
  }

  const nextThread: PortalThreadDoc = {
    memberUid: params.memberUid,
    memberName: safeMemberName,
    memberEmail: safeMemberEmail,
    lastMessageText: cleanText.slice(0, 280),
    lastSenderRole: params.senderRole,
    lastMessageAtCairo: stamp.display.slice(0, 32),
    lastMessageAtMs: stampMs,
    unreadByStaff: params.senderRole === 'member' ? Math.min(100000, prevUnreadByStaff + 1) : 0,
    unreadByMember: params.senderRole === 'staff' ? Math.min(100000, prevUnreadByMember + 1) : 0,
    updatedAtMs: stampMs,
  };

  const msgPayload: PortalMessageDoc = {
    id: messageId,
    memberUid: params.memberUid,
    senderUid: safeSenderUid,
    senderName: safeSenderName,
    senderRole: params.senderRole,
    text: cleanText,
    createdAtCairo: stamp.display.slice(0, 32),
    createdAtMs: stampMs,
  };

  try {
    const batch = writeBatch(portalDb);
    batch.set(threadRef, nextThread);
    batch.set(msgRef, msgPayload);
    await batch.commit();
    return msgPayload;
  } catch (err) {
    handlePortalFirestoreError(err, OperationType.WRITE, `portalThreads/${params.memberUid}/messages/${messageId}`);
  }
}

export async function markPortalThreadRead(
  memberUid: string,
  readerRole: 'member' | 'staff'
): Promise<void> {
  const threadRef = doc(portalDb, 'portalThreads', memberUid);
  const stamp = getCairoNowStamp();
  try {
    await updateDoc(
      threadRef,
      readerRole === 'member'
        ? { unreadByMember: 0, updatedAtMs: Math.max(0, Math.trunc(stamp.ms)) }
        : { unreadByStaff: 0, updatedAtMs: Math.max(0, Math.trunc(stamp.ms)) }
    );
  } catch {
    // ignore if thread does not exist yet or listener already cleared it
  }
}

