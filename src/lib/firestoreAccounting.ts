import { deleteApp, initializeApp } from 'firebase/app';
import {
  EmailAuthProvider,
  createUserWithEmailAndPassword,
  deleteUser as deleteAuthUser,
  getAuth,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { cleanWalletNumberInput, normalizeWalletNumberKey } from '../shared/limits.ts';
import {
  INTERNAL_TRANSFER_NOTE_PREFIX,
  INTERNAL_TRANSFER_REF_PREFIX,
  formatTransferEndpointLabel,
  getInternalTransferPairKey,
  isInternalTransfer,
} from '../shared/internalTransfer.ts';
import { calculatePercentageProfit, getCairoNow } from '../shared/money.ts';
import { ALL_PERMISSION_KEYS, type PermissionKey } from '../shared/permissions.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  FROZEN_DEFAULT_FEE_PERCENT_THOUSANDTHS,
  type AccountScope,
  type AppSettings,
  type AuditLogEntry,
  type AuthUser,
  type DashboardSummary,
  type FrozenChannel,
  type FrozenCurrency,
  type FrozenTransaction,
  type FrozenTxKind,
  type IncomingTransaction,
  type LoginLogEntry,
  type LoginLogRoleCategory,
  type OutgoingTransaction,
  type ProfitCollection,
  type ProfitMethod,
  type RecipientRecord,
  type ReconciliationAdjustment,
  type SavingsAutoMode,
  type SavingsAutoSchedule,
  type SavingsBox,
  type SavingsBoxCategory,
  type SavingsMovement,
  type SavingsMovementKind,
  type SavingsMovementType,
  type SavingsSourceType,
  type TransferChannel,
  type WalletBankLimitCard,
  type WalletBankLimitUnit,
  type WalletBankTrackingMode,
  type WalletRecord,
  type WalletType,
} from '../shared/types.ts';
import {
  FROZEN_CHANNELS,
  FROZEN_CURRENCIES,
  calculateFrozenFeeCents,
  computeImpliedRateText,
} from '../shared/frozenFunds.ts';
import {
  OperationType,
  auth,
  db,
  firebaseConfig,
  handleFirestoreError,
  usernameToAuthEmail,
} from './firebase.ts';

export class BusinessError extends Error {
  status: number;
  mustChangePassword?: boolean;
  code?: string;

  constructor(message: string, status = 400, opts?: { mustChangePassword?: boolean; code?: string }) {
    super(message);
    this.status = status;
    this.mustChangePassword = opts?.mustChangePassword;
    this.code = opts?.code;
  }
}

function isFirestorePermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('permission') || msg.includes('insufficient') || msg.includes('permission-denied');
}

function isFirestoreUnavailableError(err: unknown): boolean {
  const code = typeof (err as any)?.code === 'string' ? String((err as any).code).toLowerCase() : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    msg.includes('client is offline') ||
    msg.includes('could not reach cloud firestore') ||
    msg.includes('code=unavailable')
  );
}

async function readDocFromServerWithRetry<T = DocumentData>(
  ref: DocumentReference<T>,
  attempts = 2,
  delayMs = 1000
): Promise<DocumentSnapshot<T>> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await getDoc(ref);
    } catch (err) {
      lastErr = err;
      if (i + 1 < attempts && isFirestoreUnavailableError(err)) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function throwWrapped(err: unknown, op: OperationType, path: string): never {
  if (err instanceof BusinessError) throw err;
  if (isFirestorePermissionError(err)) {
    handleFirestoreError(err, op, path);
  }
  if (isFirestoreUnavailableError(err)) {
    throw new BusinessError(
      'تعذر الاتصال بقاعدة البيانات السحابية حالياً. يرجى التحقق من اتصال الإنترنت ثم إعادة المحاولة.',
      503,
      { code: 'unavailable' }
    );
  }
  throw err;
}

const VALID_CHANNELS: TransferChannel[] = [
  'instapay',
  'vodafone_cash',
  'orange_cash',
  'etisalat_cash',
  'bank_account',
  'usdt',
  'other',
];

function wsDocId(workspaceId: number): string {
  return `ws_${workspaceId}`;
}

function padCode(prefix: string, id: number): string {
  return `${prefix}-${String(id).padStart(4, '0')}`;
}

const NON_SESSION_AUDIT_TARGET_TYPES = [
  'incoming_transaction',
  'outgoing_transaction',
  'profit_collection',
  'savings_box',
  'savings_movement',
  'wallet',
  'recipient',
  'reconciliation_adjustment',
  'user',
  'settings',
  'system',
] as const;

const workspaceOwnerUidCache = new Map<number, string>();

function mapUserDoc(d: any): AuthUser {
  return {
    id: Number(d.numericId || 1),
    uid: d.uid ? String(d.uid) : undefined,
    username: String(d.username || ''),
    fullName: String(d.fullName || ''),
    contactInfo: String(d.contactInfo || ''),
    isSuperAdmin: Boolean(d.isSuperAdmin),
    isBranchOwner: Boolean(d.isBranchOwner),
    isActive: Boolean(d.isActive),
    mustChangePassword: Boolean(d.mustChangePassword),
    accountScope: d.accountScope === 'isolated_branch' ? 'isolated_branch' : 'shared_main',
    workspaceId: Number(d.workspaceId || 1),
    permissions: Array.isArray(d.permissions) ? (d.permissions as PermissionKey[]) : [],
    lastLoginCairo: d.lastLoginCairo ? String(d.lastLoginCairo) : null,
    createdAtCairo: String(d.createdAtCairo || ''),
  };
}

async function resolveIsBranchOwner(user: AuthUser, uid: string): Promise<boolean> {
  if (user.isSuperAdmin || user.accountScope !== 'isolated_branch' || user.workspaceId <= 1) {
    return false;
  }
  const cached = workspaceOwnerUidCache.get(user.workspaceId);
  if (cached !== undefined) {
    return cached === uid;
  }
  try {
    const wsSnap = await getDoc(doc(db, 'workspaces', wsDocId(user.workspaceId)));
    if (!wsSnap.exists()) return false;
    const ownerUid = String((wsSnap.data() as any)?.ownerUid || '');
    if (ownerUid) workspaceOwnerUidCache.set(user.workspaceId, ownerUid);
    return ownerUid === uid;
  } catch {
    return false;
  }
}

interface RawUserDoc extends ReturnType<typeof mapUserDoc> {
  uid: string;
  numericId: number;
  isBranchOwner: boolean;
}

async function getCurrentActorDoc(): Promise<RawUserDoc> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new BusinessError('يرجى تسجيل الدخول أولاً', 401);
  }
  const path = `users/${fbUser.uid}`;
  try {
    const snap = await readDocFromServerWithRetry(doc(db, 'users', fbUser.uid), 2, 1000);
    if (!snap.exists()) {
      throw new BusinessError('الحساب غير مسجل في قاعدة البيانات', 403);
    }
    const data = snap.data() as any;
    const mapped = mapUserDoc(data);
    if (!mapped.isActive) {
      throw new BusinessError('هذا الحساب موقوف حالياً، تواصل مع المدير الرئيسي', 403);
    }
    const isBranchOwner = await resolveIsBranchOwner(mapped, fbUser.uid);
    return { ...mapped, uid: fbUser.uid, numericId: mapped.id, isBranchOwner };
  } catch (err) {
    throwWrapped(err, OperationType.GET, path);
  }
}

function isMainSuperAdmin(actor: RawUserDoc): boolean {
  return actor.isSuperAdmin && actor.accountScope === 'shared_main';
}

function isIsolatedBranchAdmin(actor: RawUserDoc): boolean {
  return Boolean(
    actor.isBranchOwner &&
      !actor.isSuperAdmin &&
      actor.accountScope === 'isolated_branch' &&
      actor.workspaceId > 1
  );
}

async function findManagedUserDoc(actor: RawUserDoc, id: number): Promise<any | null> {
  if (isMainSuperAdmin(actor)) {
    const snap = await getDocs(query(collection(db, 'users'), limit(250)));
    return snap.docs.find((d) => Number(d.data()?.numericId) === id) ?? null;
  }
  if (isIsolatedBranchAdmin(actor)) {
    const snap = await getDocs(
      query(
        collection(db, 'users'),
        where('workspaceId', '==', actor.workspaceId),
        where('accountScope', '==', 'isolated_branch'),
        where('isSuperAdmin', '==', false),
        limit(100)
      )
    );
    const found = snap.docs.find((d) => Number(d.data()?.numericId) === id) ?? null;
    if (!found || found.id === actor.uid) return null;
    return found;
  }
  return null;
}

function parseCairoDisplayToMs(raw: string): number {
  const s = (raw || '').trim();
  if (!s) return 0;
  let m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (m) {
    const [, y, mo, d, h, mi, se = '00'] = m;
    return Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${se}+02:00`) || 0;
  }
  m = /^(\d{2})\/(\d{2})\/(\d{4})[ ,T]+(\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (m) {
    const [, d, mo, y, h, mi, se = '00'] = m;
    return Date.parse(`${y}-${mo}-${d}T${h}:${mi}:${se}+02:00`) || 0;
  }
  return Date.parse(s) || 0;
}

function resolveWorkspaceId(actor: AuthUser, requestedWorkspaceId: number | null): number {
  if (!actor.isSuperAdmin) return actor.workspaceId;
  if (requestedWorkspaceId && Number.isInteger(requestedWorkspaceId) && requestedWorkspaceId > 0) {
    return requestedWorkspaceId;
  }
  return actor.workspaceId;
}

function assertPerm(actor: AuthUser, perms: PermissionKey[]): void {
  if (!perms.some((p) => userHasPermission(actor, p))) {
    throw new BusinessError('ليس لديك الصلاحية المطلوبة لتنفيذ هذا الإجراء', 403);
  }
}

function validateAttachmentData(data: string | null | undefined): string | null {
  if (!data) return null;
  const trimmed = data.trim();
  if (!trimmed) return null;
  if (trimmed.length > 740_000) {
    throw new BusinessError('حجم صورة الإيصال يتجاوز الحد المسموح للتخزين السحابي (500 كيلوبايت)');
  }
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    throw new BusinessError('صيغة المرفق غير مدعومة (يُسمح فقط بصور PNG / JPG / WebP)');
  }
  return trimmed;
}

function computeProfitDetails(params: {
  amountPiasters: number;
  profitMethod: ProfitMethod;
  profitPercentThousandths?: number | null;
  profitFixedPiasters?: number | null;
  noProfitReason?: string | null;
}) {
  if (params.profitMethod === 'percentage') {
    const pct = params.profitPercentThousandths;
    if (pct === null || pct === undefined || !Number.isInteger(pct) || pct < 0 || pct > 100000) {
      throw new BusinessError('يرجى إدخال نسبة ربح صحيحة بين 0% و 100%');
    }
    const res = calculatePercentageProfit(params.amountPiasters, pct);
    return {
      profitMethod: 'percentage' as ProfitMethod,
      profitPercentThousandths: pct,
      profitFixedPiasters: null,
      rawProfitDisplay: res.rawProfitEgpStr,
      profitFormulaText: res.formulaText,
      profitPiasters: res.profitPiasters,
      noProfitReason: null,
    };
  }
  if (params.profitMethod === 'fixed') {
    const fixed = params.profitFixedPiasters;
    if (fixed === null || fixed === undefined || !Number.isInteger(fixed) || fixed < 0) {
      throw new BusinessError('يرجى إدخال مبلغ ربح ثابت صحيح (صفر أو أكبر)');
    }
    return {
      profitMethod: 'fixed' as ProfitMethod,
      profitPercentThousandths: null,
      profitFixedPiasters: fixed,
      rawProfitDisplay: null,
      profitFormulaText: `مبلغ ربح ثابت محفوظ مباشرة: ${(fixed / 100).toLocaleString('en-US')} ج.م`,
      profitPiasters: fixed,
      noProfitReason: null,
    };
  }
  if (params.profitMethod === 'none') {
    const reason = (params.noProfitReason || '').trim().slice(0, 300);
    return {
      profitMethod: 'none' as ProfitMethod,
      profitPercentThousandths: null,
      profitFixedPiasters: null,
      rawProfitDisplay: null,
      profitFormulaText: reason ? `بدون ربح (${reason})` : 'بدون ربح (0 ج.م)',
      profitPiasters: 0,
      noProfitReason: reason || null,
    };
  }
  throw new BusinessError('طريقة احتساب الربح غير صالحة');
}

function truncateJson(obj: unknown): string | null {
  if (obj === undefined) return null;
  try {
    const str = JSON.stringify(obj);
    return str.length > 19500 ? `${str.slice(0, 19450)}...` : str;
  } catch {
    return null;
  }
}

async function appendAuditLog(params: {
  workspaceId: number;
  userId: number | null;
  username: string;
  actionType: string;
  targetType: string;
  targetRef: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  outcome?: 'success' | 'denied';
}): Promise<void> {
  const wsId = wsDocId(params.workspaceId);
  const wsRef = doc(db, 'workspaces', wsId);
  const nowCairo = getCairoNow().cairoDisplay;
  try {
    await runTransaction(db, async (tx) => {
      const wsSnap = await tx.get(wsRef);
      if (!wsSnap.exists()) return;
      const wsData = wsSnap.data() as any;
      const nextId = Number(wsData.nextAuditLogId || 1);
      const logDoc = {
        id: nextId,
        workspaceId: params.workspaceId,
        userId: params.userId,
        username: (params.username || '').slice(0, 64),
        actionType: params.actionType.slice(0, 80),
        targetType: params.targetType.slice(0, 80),
        targetRef: (params.targetRef || '').slice(0, 120),
        beforeJson: truncateJson(params.before),
        afterJson: truncateJson(params.after),
        reason: params.reason ? String(params.reason).slice(0, 500) : null,
        clientInfo: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 180) : 'web',
        outcome: params.outcome || 'success',
        createdAtCairo: nowCairo,
      };
      tx.set(doc(db, 'workspaces', wsId, 'auditLogs', String(nextId)), logDoc);
      tx.update(wsRef, { nextAuditLogId: nextId + 1 });
    });
  } catch {
    // Do not block primary UX if auxiliary audit log fails
  }
}

async function appendLoginLog(params: {
  workspaceId: number;
  userId: number;
  userUid: string;
  username: string;
  fullName: string;
  actionType: 'auth.login' | 'auth.logout';
  outcome?: 'success' | 'denied';
}): Promise<void> {
  const wsKey = wsDocId(params.workspaceId);
  const nowMs = Date.now();
  const safeUidPart = params.userUid.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 12) || 'u';
  const randPart = Math.random().toString(36).slice(2, 8);
  const logId = `${nowMs}_${safeUidPart}_${randPart}`;
  const logDoc: LoginLogEntry = {
    id: logId,
    workspaceId: params.workspaceId,
    userId: params.userId,
    userUid: params.userUid,
    username: (params.username || '').slice(0, 64),
    fullName: (params.fullName || '').slice(0, 120),
    actionType: params.actionType,
    clientInfo: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 180) : 'web',
    outcome: params.outcome || 'success',
    createdAtCairo: getCairoNow().cairoDisplay,
    createdAtMs: nowMs,
  };
  try {
    await setDoc(doc(db, 'workspaces', wsKey, 'loginLogs', logId), logDoc);
  } catch {
    // Do not block login/logout UX if auxiliary login log fails
  }
}

function mapFirebaseAuthError(err: any): never {
  const code = err?.code || '';
  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    throw new BusinessError(
      'يجب تفعيل طريقة الدخول بالبريد وكلمة المرور (Email/Password) مرة واحدة من لوحة تحكم Firebase Authentication قبل تسجيل الدخول.',
      400,
      { code: 'AUTH_PROVIDER_DISABLED' }
    );
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    code === 'auth/invalid-email'
  ) {
    throw new BusinessError('اسم المستخدم أو كلمة المرور غير صحيحة', 401);
  }
  if (code === 'auth/too-many-requests') {
    throw new BusinessError('تم تجاوز عدد المحاولات المسموح بها مؤقتاً، يرجى الانتظار قليلاً ثم المحاولة مرة أخرى', 429);
  }
  if (code === 'auth/email-already-in-use') {
    throw new BusinessError('اسم المستخدم مسجل مسبقاً', 409, { code: 'EMAIL_EXISTS' });
  }
  if (code === 'auth/weak-password') {
    throw new BusinessError('كلمة المرور يجب أن تكون 6 أحرف على الأقل', 400);
  }
  if (code === 'auth/network-request-failed') {
    throw new BusinessError('تعذر الاتصال بخادم المصادقة، تأكد من اتصال الإنترنت', 503);
  }
  throw err;
}

// ==================== RAW COLLECTION LOADERS ====================

async function fetchGlobalSettings(): Promise<AppSettings> {
  const path = 'settings/global';
  try {
    let snap: DocumentSnapshot;
    try {
      snap = await readDocFromServerWithRetry(doc(db, 'settings', 'global'), 2, 900);
    } catch (err) {
      if (!isFirestoreUnavailableError(err)) throw err;
      snap = await getDoc(doc(db, 'settings', 'global'));
    }
    if (!snap.exists()) {
      return {
        defaultProfitPercentThousandths: 2500,
        dualApprovalEnabled: false,
        roundingRuleDoc: 'تقريب قياسي لأقرب جنيه مصري (0.50 ج.م تُقرّب لأعلى)',
      };
    }
    const d = snap.data() as any;
    return {
      defaultProfitPercentThousandths: Number(d.defaultProfitPercentThousandths ?? 2500),
      dualApprovalEnabled: Boolean(d.dualApprovalEnabled),
      roundingRuleDoc: String(d.roundingRuleDoc || ''),
    };
  } catch (err) {
    throwWrapped(err, OperationType.GET, path);
  }
}

async function fetchRawWallets(workspaceId: number): Promise<any[]> {
  const path = `workspaces/${wsDocId(workspaceId)}/wallets`;
  try {
    const q = query(collection(db, path), orderBy('id', 'asc'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data());
  } catch (err) {
    throwWrapped(err, OperationType.LIST, path);
  }
}

const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
const idempotencyInFlight = new Map<string, Promise<any>>();
const idempotencyRecent = new Map<string, { value: any; expiresAt: number }>();

async function runWithIdempotency<T>(rawKey: string | undefined, fn: () => Promise<T>): Promise<T> {
  const key = (rawKey || '').trim();
  if (!key) return fn();
  const now = Date.now();
  for (const [k, v] of idempotencyRecent) {
    if (v.expiresAt <= now) idempotencyRecent.delete(k);
  }
  const cached = idempotencyRecent.get(key);
  if (cached) return cached.value as T;
  const inflight = idempotencyInFlight.get(key);
  if (inflight) return inflight as Promise<T>;
  const promise = fn()
    .then((result) => {
      idempotencyRecent.set(key, { value: result, expiresAt: Date.now() + IDEMPOTENCY_TTL_MS });
      return result;
    })
    .finally(() => {
      idempotencyInFlight.delete(key);
    });
  idempotencyInFlight.set(key, promise);
  return promise;
}

async function fetchAllDocsByIdDesc(path: string, pageSize = 500, maxPages = 20): Promise<DocumentData[]> {
  const all: DocumentData[] = [];
  const colRef = collection(db, path);
  let cursor: DocumentSnapshot<DocumentData> | null = null;
  for (let page = 0; page < maxPages; page++) {
    const snap: QuerySnapshot<DocumentData> = cursor
      ? await getDocs(query(colRef, orderBy('id', 'desc'), startAfter(cursor), limit(pageSize)))
      : await getDocs(query(colRef, orderBy('id', 'desc'), limit(pageSize)));
    for (const d of snap.docs) all.push(d.data());
    if (snap.docs.length < pageSize) break;
    cursor = snap.docs[snap.docs.length - 1] ?? null;
  }
  return all;
}

async function fetchRawIncoming(workspaceId: number): Promise<IncomingTransaction[]> {
  const path = `workspaces/${wsDocId(workspaceId)}/incomingTransactions`;
  try {
    const docs = await fetchAllDocsByIdDesc(path, 500);
    return docs.map((data: any) => {
      return {
        ...data,
        entryKind: data.entryKind === 'reversal' ? 'reversal' : 'normal',
        hasReversal: Boolean(data.hasReversal),
        bankFeePiasters: Number(data.bankFeePiasters || 0),
        limitWalletNumber: String(data.limitWalletNumber || ''),
      } as IncomingTransaction;
    });
  } catch (err) {
    throwWrapped(err, OperationType.LIST, path);
  }
}

async function fetchRawOutgoing(workspaceId: number): Promise<OutgoingTransaction[]> {
  const path = `workspaces/${wsDocId(workspaceId)}/outgoingTransactions`;
  try {
    const docs = await fetchAllDocsByIdDesc(path, 500);
    return docs.map((data: any) => {
      return {
        ...data,
        entryKind: data.entryKind === 'reversal' ? 'reversal' : 'normal',
        hasReversal: Boolean(data.hasReversal),
        bankFeePiasters: Number(data.bankFeePiasters || 0),
        bankFeeSource: data.bankFeeSource === 'profit' ? 'profit' : 'balance',
        limitWalletNumber: String(data.limitWalletNumber || ''),
      } as OutgoingTransaction;
    });
  } catch (err) {
    throwWrapped(err, OperationType.LIST, path);
  }
}

async function fetchRawCollections(workspaceId: number): Promise<ProfitCollection[]> {
  const path = `workspaces/${wsDocId(workspaceId)}/profitCollections`;
  try {
    const docs = await fetchAllDocsByIdDesc(path, 500);
    return docs.map((d) => d as ProfitCollection);
  } catch (err) {
    throwWrapped(err, OperationType.LIST, path);
  }
}

async function fetchRawSavingsBoxes(workspaceId: number): Promise<SavingsBox[]> {
  const path = `workspaces/${wsDocId(workspaceId)}/savingsBoxes`;
  try {
    const q = query(collection(db, path), orderBy('id', 'asc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => normalizeSavingsBoxDoc(d.data(), workspaceId));
  } catch (err) {
    throwWrapped(err, OperationType.LIST, path);
  }
}

async function fetchRawSavingsMovements(workspaceId: number): Promise<SavingsMovement[]> {
  const path = `workspaces/${wsDocId(workspaceId)}/savingsMovements`;
  try {
    const docs = await fetchAllDocsByIdDesc(path, 1000, 10);
    return docs.map((data: any) => {
      return {
        ...data,
        id: Number(data.id),
        workspaceId: Number(data.workspaceId || workspaceId),
        boxId: Number(data.boxId),
        walletId: data.walletId === null || data.walletId === undefined ? null : Number(data.walletId),
        walletName: String(data.walletName || ''),
        amountPiasters: Number(data.amountPiasters || 0),
        notes: String(data.notes || ''),
        deductFromProfit: Boolean(data.deductFromProfit),
        autoKey: data.autoKey ? String(data.autoKey) : undefined,
        linkedIncomingTxId:
          data.linkedIncomingTxId === null || data.linkedIncomingTxId === undefined
            ? null
            : Number(data.linkedIncomingTxId),
        entryKind: (['normal', 'auto_deposit', 'retroactive', 'reversal'].includes(data.entryKind)
          ? data.entryKind
          : 'normal') as SavingsMovementKind,
      } as SavingsMovement;
    });
  } catch (err) {
    throwWrapped(err, OperationType.LIST, path);
  }
}

const VALID_SAVINGS_AUTO_MODES: SavingsAutoMode[] = ['none', 'percent', 'fixed'];
const VALID_SAVINGS_AUTO_SCHEDULES: SavingsAutoSchedule[] = ['per_deposit', 'daily', 'weekly'];

function normalizeSavingsBoxDoc(data: any, workspaceId: number): SavingsBox {
  const autoPercentThousandths = Math.max(0, Math.min(100000, Number(data.autoPercentThousandths || 0)));
  const autoFixedPiasters = Math.max(0, Math.round(Number(data.autoFixedPiasters || 0)));
  const rawMode = data.autoMode;
  const autoMode: SavingsAutoMode = VALID_SAVINGS_AUTO_MODES.includes(rawMode)
    ? rawMode
    : autoPercentThousandths > 0
    ? 'percent'
    : 'none';
  const rawSchedule = data.autoSchedule;
  const autoSchedule: SavingsAutoSchedule = VALID_SAVINGS_AUTO_SCHEDULES.includes(rawSchedule)
    ? rawSchedule
    : autoMode === 'fixed'
    ? 'daily'
    : 'per_deposit';
  const autoEnabled = data.autoEnabled !== undefined ? Boolean(data.autoEnabled) : autoMode !== 'none';
  return {
    ...data,
    id: Number(data.id),
    workspaceId: Number(data.workspaceId || workspaceId),
    targetAmountPiasters: Number(data.targetAmountPiasters || 0),
    monthlyPlanPiasters: Number(data.monthlyPlanPiasters || 0),
    autoPercentThousandths,
    autoMode,
    autoFixedPiasters,
    autoSchedule,
    autoEnabled,
    autoLastPeriodKey: data.autoLastPeriodKey ? String(data.autoLastPeriodKey) : undefined,
    autoRetroAppliedAtCairo: data.autoRetroAppliedAtCairo ? String(data.autoRetroAppliedAtCairo) : undefined,
    isLocked: Boolean(data.isLocked),
    isActive: data.isActive !== false,
    targetDate: String(data.targetDate || ''),
    notes: String(data.notes || ''),
  } as SavingsBox;
}

function computeRoundHalfUpShare(basePiasters: number, percentThousandths: number): number {
  const abs = BigInt(Math.max(0, Math.round(basePiasters)));
  const pct = BigInt(Math.max(0, Math.min(100000, Math.round(percentThousandths))));
  if (abs === 0n || pct === 0n) return 0;
  return Number((abs * pct + 50000n) / 100000n);
}

function getCairoIsoWeekKey(ymd: string): string {
  const [y, m, d] = (ymd || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return (ymd || '').slice(0, 10);
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function isThurayaOrNabilBoxName(name: string): 'thuraya' | 'nabil' | null {
  const n = (name || '').trim().toLowerCase();
  if (n.includes('ثريا') || n.includes('ثري')) return 'thuraya';
  if (n.includes('نبيل')) return 'nabil';
  return null;
}

async function applyAutoSavingsForApprovedIncoming(
  actor: RawUserDoc,
  wsId: number,
  txDoc: IncomingTransaction
): Promise<number> {
  if (txDoc.status !== 'approved' || txDoc.entryKind !== 'normal' || isInternalTransfer(txDoc)) return 0;
  const wsKey = wsDocId(wsId);
  const wsRef = doc(db, 'workspaces', wsKey);
  try {
    const [boxes, existingMovs] = await Promise.all([
      fetchRawSavingsBoxes(wsId),
      fetchRawSavingsMovements(wsId),
    ]);
    const baseProfitPiasters = Math.max(0, txDoc.profitPiasters);
    const activeBoxes = boxes.filter((b) => b.isActive);

    // Match Thuraya (33%) and Nabil (33%) savings boxes first — leaves remaining ~34% in site net profit.
    // Bank fees are deducted from the main incoming balance, NOT from this profit.
    const thurayaBox = activeBoxes.find((b) => isThurayaOrNabilBoxName(b.name) === 'thuraya');
    const nabilBox = activeBoxes.find((b) => isThurayaOrNabilBoxName(b.name) === 'nabil');

    const targets = new Map<number, { box: SavingsBox; mode: 'percent' | 'fixed'; pctThousandths: number; fixedPiasters: number; isCoreSplit: boolean }>();

    if (thurayaBox && baseProfitPiasters > 0) {
      const pct =
        thurayaBox.autoEnabled && thurayaBox.autoMode === 'percent' && thurayaBox.autoPercentThousandths > 0
          ? thurayaBox.autoPercentThousandths
          : 33000;
      targets.set(thurayaBox.id, { box: thurayaBox, mode: 'percent', pctThousandths: pct, fixedPiasters: 0, isCoreSplit: true });
    }
    if (nabilBox && baseProfitPiasters > 0) {
      const pct =
        nabilBox.autoEnabled && nabilBox.autoMode === 'percent' && nabilBox.autoPercentThousandths > 0
          ? nabilBox.autoPercentThousandths
          : 33000;
      targets.set(nabilBox.id, { box: nabilBox, mode: 'percent', pctThousandths: pct, fixedPiasters: 0, isCoreSplit: true });
    }

    for (const b of activeBoxes) {
      if (targets.has(b.id)) continue;
      if (!b.autoEnabled || b.autoSchedule !== 'per_deposit') continue;
      if (b.autoMode === 'percent' && b.autoPercentThousandths > 0 && baseProfitPiasters > 0) {
        targets.set(b.id, { box: b, mode: 'percent', pctThousandths: b.autoPercentThousandths, fixedPiasters: 0, isCoreSplit: false });
      } else if (b.autoMode === 'fixed' && (b.autoFixedPiasters || 0) > 0) {
        targets.set(b.id, { box: b, mode: 'fixed', pctThousandths: 0, fixedPiasters: Math.round(b.autoFixedPiasters || 0), isCoreSplit: false });
      }
    }

    if (targets.size === 0) return 0;

    const existingKeys = new Set(existingMovs.map((m) => m.autoKey).filter(Boolean) as string[]);
    const nowCairo = getCairoNow().cairoDisplay;
    let allocatedPercentTotal = 0;
    let createdCount = 0;

    for (const target of targets.values()) {
      const { box } = target;
      const autoKey = `inc:${txDoc.id}:box:${box.id}`;
      if (existingKeys.has(autoKey)) continue;

      let amountPiasters = 0;
      if (target.mode === 'percent') {
        const rawShare = computeRoundHalfUpShare(baseProfitPiasters, target.pctThousandths);
        const remainingProfit = Math.max(0, baseProfitPiasters - allocatedPercentTotal);
        amountPiasters = Math.min(rawShare, remainingProfit);
        allocatedPercentTotal += amountPiasters;
      } else {
        amountPiasters = target.fixedPiasters;
      }
      if (amountPiasters <= 0) continue;

      const pctLabel =
        target.mode === 'percent'
          ? `${(target.pctThousandths / 1000).toString()}%`
          : `${(amountPiasters / 100).toLocaleString('en-US')} ج.م`;
      const note = target.isCoreSplit
        ? `تقسيم تلقائي (${pctLabel}) من ربح الوارد ${txDoc.txCode} — الباقي يُضاف لربح الموقع`
        : target.mode === 'percent'
        ? `استقطاع تلقائي (${pctLabel}) من ربح الوارد ${txDoc.txCode}`
        : `استقطاع ثابت تلقائي (${pctLabel}) من الأرباح مع الوارد ${txDoc.txCode}`;

      await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) return;
        const nextId = Number(wsSnap.data()?.nextSavingsMovementId || 1);
        const movDoc: SavingsMovement = {
          id: nextId,
          workspaceId: wsId,
          movementCode: padCode('SAV', nextId),
          boxId: box.id,
          boxName: String(box.name || '').slice(0, 120),
          type: 'deposit',
          sourceType: 'profit',
          walletId: null,
          walletName: '',
          amountPiasters,
          movementDateCairo: (txDoc.txDateCairo || nowCairo).slice(0, 32),
          notes: note.slice(0, 500),
          deductFromProfit: true,
          autoKey,
          linkedIncomingTxId: txDoc.id,
          entryKind: 'auto_deposit',
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'savingsMovements', String(nextId)), movDoc);
        tx.update(wsRef, { nextSavingsMovementId: nextId + 1 });
      });
      createdCount += 1;
    }
    return createdCount;
  } catch {
    return 0;
  }
}

async function reverseLinkedSavingsForIncoming(
  actor: RawUserDoc,
  wsId: number,
  origTx: IncomingTransaction,
  reason: string
): Promise<void> {
  const wsKey = wsDocId(wsId);
  const wsRef = doc(db, 'workspaces', wsKey);
  try {
    const movs = await fetchRawSavingsMovements(wsId);
    const linkedDeposits = movs.filter(
      (m) => m.linkedIncomingTxId === origTx.id && m.type === 'deposit' && m.entryKind === 'auto_deposit'
    );
    if (linkedDeposits.length === 0) return;
    const existingKeys = new Set(movs.map((m) => m.autoKey).filter(Boolean) as string[]);
    const nowCairo = getCairoNow().cairoDisplay;

    for (const m of linkedDeposits) {
      const revKey = `rev_inc:${origTx.id}:box:${m.boxId}:mov:${m.id}`;
      if (existingKeys.has(revKey)) continue;
      await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) return;
        const nextId = Number(wsSnap.data()?.nextSavingsMovementId || 1);
        const revDoc: SavingsMovement = {
          id: nextId,
          workspaceId: wsId,
          movementCode: padCode('SAV', nextId),
          boxId: m.boxId,
          boxName: String(m.boxName || '').slice(0, 120),
          type: 'withdrawal',
          sourceType: 'profit',
          walletId: null,
          walletName: '',
          amountPiasters: m.amountPiasters,
          movementDateCairo: nowCairo,
          notes: `عكس استقطاع تلقائي للوارد ${origTx.txCode} — ${reason}`.slice(0, 500),
          deductFromProfit: Boolean(m.deductFromProfit),
          autoKey: revKey,
          linkedIncomingTxId: origTx.id,
          entryKind: 'reversal',
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'savingsMovements', String(nextId)), revDoc);
        tx.update(wsRef, { nextSavingsMovementId: nextId + 1 });
      });
    }
  } catch {
    // Non-fatal auxiliary sync
  }
}

async function syncLinkedSavingsForEditedIncoming(
  wsId: number,
  incomingTxId: number,
  newProfitPiasters: number,
  _bankFeePiasters = 0
): Promise<void> {
  const wsKey = wsDocId(wsId);
  try {
    const [boxes, movs] = await Promise.all([
      fetchRawSavingsBoxes(wsId),
      fetchRawSavingsMovements(wsId),
    ]);
    const boxMap = new Map(boxes.map((b) => [b.id, b]));
    const linked = movs.filter(
      (m) => m.linkedIncomingTxId === incomingTxId && m.type === 'deposit' && m.entryKind === 'auto_deposit'
    );
    const baseProfit = Math.max(0, newProfitPiasters);
    for (const m of linked) {
      const box = boxMap.get(m.boxId);
      if (!box) continue;
      const isCoreSplit = isThurayaOrNabilBoxName(box.name) !== null;
      const pctThousandths =
        box.autoMode === 'percent' && box.autoPercentThousandths > 0
          ? box.autoPercentThousandths
          : isCoreSplit
          ? 33000
          : 0;
      if (pctThousandths <= 0) continue;
      const nextAmount = computeRoundHalfUpShare(baseProfit, pctThousandths);
      const movRef = doc(db, 'workspaces', wsKey, 'savingsMovements', String(m.id));
      if (nextAmount <= 0) {
        await deleteDoc(movRef);
      } else if (nextAmount !== m.amountPiasters) {
        await updateDoc(movRef, { amountPiasters: nextAmount });
      }
    }
  } catch {
    // Non-fatal auxiliary sync
  }
}

/**
 * Triggers automatic per-transaction savings deposits ONLY after an approved outgoing transaction,
 * using the weighted effective profit rate from approved incoming minus bank fees deducted from profit.
 * Caps against (net profit before savings * box%) minus already-saved auto/retroactive amounts so
 * historical incoming-based or retroactive savings are NEVER double-counted or modified.
 */
async function applyAutoSavingsForApprovedOutgoing(
  actor: RawUserDoc,
  wsId: number,
  outTx: OutgoingTransaction
): Promise<number> {
  if (
    outTx.status !== 'approved' ||
    outTx.entryKind !== 'normal' ||
    outTx.amountPiasters <= 0 ||
    isInternalTransfer(outTx)
  ) {
    return 0;
  }
  const wsKey = wsDocId(wsId);
  const wsRef = doc(db, 'workspaces', wsKey);
  try {
    const [boxes, existingMovs, inc, out] = await Promise.all([
      fetchRawSavingsBoxes(wsId),
      fetchRawSavingsMovements(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
    ]);
    const boxesHandledByIncoming = new Set(
      existingMovs
        .filter((m) => m.entryKind === 'auto_deposit' && m.linkedIncomingTxId !== null && m.linkedIncomingTxId !== undefined)
        .map((m) => m.boxId)
    );
    const eligible = boxes.filter((b) => {
      if (!b.isActive || !b.autoEnabled || b.autoSchedule !== 'per_deposit') return false;
      // Avoid double-deducting boxes already split immediately on approved incoming
      if (isThurayaOrNabilBoxName(b.name) !== null || boxesHandledByIncoming.has(b.id)) return false;
      if (b.autoMode === 'percent') return b.autoPercentThousandths > 0;
      if (b.autoMode === 'fixed') return (b.autoFixedPiasters || 0) > 0;
      return false;
    });
    if (eligible.length === 0) return 0;

    const approvedInc = inc.filter((t) => t.status === 'approved' && !isInternalTransfer(t));
    const totalIncAmount = approvedInc.reduce((a, t) => a + t.amountPiasters, 0);
    const totalIncProfit = approvedInc.reduce((a, t) => a + t.profitPiasters, 0);

    const hasPercentEligible = eligible.some((b) => b.autoMode === 'percent');
    if (hasPercentEligible && (totalIncAmount <= 0 || totalIncProfit <= 0)) {
      if (!eligible.some((b) => b.autoMode === 'fixed')) return 0;
    }

    const expectedGrossProfitForOut =
      totalIncAmount > 0 && totalIncProfit > 0
        ? Math.round((outTx.amountPiasters * totalIncProfit) / totalIncAmount)
        : 0;
    // Unified bank fee policy: all bank fees are deducted from main incoming balance, never from profit
    const netOutProfitAfterFee = Math.max(0, expectedGrossProfitForOut);

    const totalNetProfitBeforeSavings = Math.max(0, totalIncProfit);

    const existingKeys = new Set(existingMovs.map((m) => m.autoKey).filter(Boolean) as string[]);
    const nowCairo = getCairoNow().cairoDisplay;
    let createdCount = 0;

    for (const box of eligible) {
      const autoKey = `out:${outTx.id}:box:${box.id}`;
      if (existingKeys.has(autoKey)) continue;

      let amountPiasters = 0;
      if (box.autoMode === 'percent') {
        if (netOutProfitAfterFee <= 0 || totalNetProfitBeforeSavings <= 0) continue;
        const alreadyAutoForBox = Math.max(
          0,
          existingMovs
            .filter(
              (m) =>
                m.boxId === box.id &&
                m.deductFromProfit &&
                (m.entryKind === 'auto_deposit' || m.entryKind === 'retroactive' || m.entryKind === 'reversal')
            )
            .reduce((a, m) => a + (m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters), 0)
        );
        const maxTotalForBox = computeRoundHalfUpShare(totalNetProfitBeforeSavings, box.autoPercentThousandths);
        const remainingAllowed = Math.max(0, maxTotalForBox - alreadyAutoForBox);
        const desired = computeRoundHalfUpShare(netOutProfitAfterFee, box.autoPercentThousandths);
        amountPiasters = Math.min(desired, remainingAllowed);
      } else {
        amountPiasters = Math.round(box.autoFixedPiasters || 0);
      }
      if (amountPiasters <= 0) continue;

      const pctLabel =
        box.autoMode === 'percent'
          ? `${(box.autoPercentThousandths / 1000).toString()}%`
          : `${(amountPiasters / 100).toLocaleString('en-US')} ج.م`;
      const note =
        box.autoMode === 'percent'
          ? `استقطاع تلقائي (${pctLabel}) من صافي ربح الصادر ${outTx.txCode}`
          : `استقطاع ثابت تلقائي (${pctLabel}) من الأرباح مع الصادر ${outTx.txCode}`;

      await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) return;
        const nextId = Number(wsSnap.data()?.nextSavingsMovementId || 1);
        const movDoc: SavingsMovement = {
          id: nextId,
          workspaceId: wsId,
          movementCode: padCode('SAV', nextId),
          boxId: box.id,
          boxName: String(box.name || '').slice(0, 120),
          type: 'deposit',
          sourceType: 'profit',
          walletId: null,
          walletName: '',
          amountPiasters,
          movementDateCairo: (outTx.txDateCairo || nowCairo).slice(0, 32),
          notes: note.slice(0, 500),
          deductFromProfit: true,
          autoKey,
          linkedIncomingTxId: null,
          entryKind: 'auto_deposit',
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'savingsMovements', String(nextId)), movDoc);
        tx.update(wsRef, { nextSavingsMovementId: nextId + 1 });
      });
      createdCount += 1;
    }
    return createdCount;
  } catch {
    return 0;
  }
}

async function reverseLinkedSavingsForOutgoing(
  actor: RawUserDoc,
  wsId: number,
  origTx: OutgoingTransaction,
  reason: string
): Promise<void> {
  const wsKey = wsDocId(wsId);
  const wsRef = doc(db, 'workspaces', wsKey);
  try {
    const movs = await fetchRawSavingsMovements(wsId);
    const prefix = `out:${origTx.id}:box:`;
    const linkedDeposits = movs.filter(
      (m) => Boolean(m.autoKey?.startsWith(prefix)) && m.type === 'deposit' && m.entryKind === 'auto_deposit'
    );
    if (linkedDeposits.length === 0) return;
    const existingKeys = new Set(movs.map((m) => m.autoKey).filter(Boolean) as string[]);
    const nowCairo = getCairoNow().cairoDisplay;

    for (const m of linkedDeposits) {
      const revKey = `rev_out:${origTx.id}:box:${m.boxId}:mov:${m.id}`;
      if (existingKeys.has(revKey)) continue;
      await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) return;
        const nextId = Number(wsSnap.data()?.nextSavingsMovementId || 1);
        const revDoc: SavingsMovement = {
          id: nextId,
          workspaceId: wsId,
          movementCode: padCode('SAV', nextId),
          boxId: m.boxId,
          boxName: String(m.boxName || '').slice(0, 120),
          type: 'withdrawal',
          sourceType: 'profit',
          walletId: null,
          walletName: '',
          amountPiasters: m.amountPiasters,
          movementDateCairo: nowCairo,
          notes: `عكس استقطاع تلقائي للصادر ${origTx.txCode} — ${reason}`.slice(0, 500),
          deductFromProfit: Boolean(m.deductFromProfit),
          autoKey: revKey,
          linkedIncomingTxId: null,
          entryKind: 'reversal',
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'savingsMovements', String(nextId)), revDoc);
        tx.update(wsRef, { nextSavingsMovementId: nextId + 1 });
      });
    }
  } catch {
    // Non-fatal auxiliary sync
  }
}

async function syncLinkedSavingsForEditedOutgoing(
  wsId: number,
  outTx: OutgoingTransaction
): Promise<void> {
  const wsKey = wsDocId(wsId);
  try {
    const [boxes, movs, inc, out] = await Promise.all([
      fetchRawSavingsBoxes(wsId),
      fetchRawSavingsMovements(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
    ]);
    const prefix = `out:${outTx.id}:box:`;
    const linked = movs.filter(
      (m) => Boolean(m.autoKey?.startsWith(prefix)) && m.type === 'deposit' && m.entryKind === 'auto_deposit'
    );
    if (linked.length === 0) return;

    const approvedInc = inc.filter((t) => t.status === 'approved');
    const totalIncAmount = approvedInc.reduce((a, t) => a + t.amountPiasters, 0);
    const totalIncProfit = approvedInc.reduce((a, t) => a + t.profitPiasters, 0);

    const expectedGrossProfitForOut =
      totalIncAmount > 0 && totalIncProfit > 0
        ? Math.round((outTx.amountPiasters * totalIncProfit) / totalIncAmount)
        : 0;
    // Unified bank fee policy: all bank fees are deducted from main incoming balance, never from profit
    const netOutProfitAfterFee = Math.max(0, expectedGrossProfitForOut);
    const totalNetProfitBeforeSavings = Math.max(0, totalIncProfit);

    const boxMap = new Map(boxes.map((b) => [b.id, b]));
    for (const m of linked) {
      const box = boxMap.get(m.boxId);
      if (!box || box.autoMode !== 'percent' || box.autoPercentThousandths <= 0) continue;
      const otherAutoForBox = Math.max(
        0,
        movs
          .filter(
            (om) =>
              om.id !== m.id &&
              om.boxId === box.id &&
              om.deductFromProfit &&
              (om.entryKind === 'auto_deposit' || om.entryKind === 'retroactive' || om.entryKind === 'reversal')
          )
          .reduce((a, om) => a + (om.type === 'deposit' ? om.amountPiasters : -om.amountPiasters), 0)
      );
      const maxTotalForBox = computeRoundHalfUpShare(totalNetProfitBeforeSavings, box.autoPercentThousandths);
      const remainingAllowed = Math.max(0, maxTotalForBox - otherAutoForBox);
      const nextAmount = Math.min(
        computeRoundHalfUpShare(netOutProfitAfterFee, box.autoPercentThousandths),
        remainingAllowed
      );
      const movRef = doc(db, 'workspaces', wsKey, 'savingsMovements', String(m.id));
      if (nextAmount <= 0) {
        await deleteDoc(movRef);
      } else if (nextAmount !== m.amountPiasters) {
        await updateDoc(movRef, { amountPiasters: nextAmount });
      }
    }
  } catch {
    // Non-fatal auxiliary sync
  }
}

async function applyRetroactiveSavingsInternal(
  actor: RawUserDoc,
  wsId: number,
  boxId: number
): Promise<{ applied: boolean; amountPiasters: number; baseGrossProfitPiasters: number; txCount: number; message: string }> {
  const wsKey = wsDocId(wsId);
  const wsRef = doc(db, 'workspaces', wsKey);
  const [boxes, inc, out, movs] = await Promise.all([
    fetchRawSavingsBoxes(wsId),
    fetchRawIncoming(wsId),
    fetchRawOutgoing(wsId),
    fetchRawSavingsMovements(wsId),
  ]);
  const box = boxes.find((b) => b.id === boxId);
  if (!box) throw new BusinessError('صندوق التوفير غير موجود', 404);
  if (box.autoMode !== 'percent' || box.autoPercentThousandths <= 0) {
    throw new BusinessError('التطبيق بأثر رجعي متاح للصناديق المفعَّل عليها نسبة من الأرباح فقط');
  }

  // Unified bank fee policy: bank fees are deducted from main incoming balance, never from profit
  const approvedInc = inc.filter((t) => t.status === 'approved');
  const eligibleInc = approvedInc.filter(
    (t) => t.entryKind === 'normal' && !t.hasReversal && t.profitPiasters > 0
  );
  const grossProfitPiasters = approvedInc.reduce((acc, t) => acc + t.profitPiasters, 0);
  const baseGrossProfitPiasters = Math.max(0, grossProfitPiasters);
  const expectedTotal = computeRoundHalfUpShare(baseGrossProfitPiasters, box.autoPercentThousandths);

  const alreadyAllocated = movs
    .filter(
      (m) =>
        m.boxId === box.id &&
        m.deductFromProfit &&
        (m.entryKind === 'auto_deposit' || m.entryKind === 'retroactive' || m.entryKind === 'reversal')
    )
    .reduce((acc, m) => acc + (m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters), 0);

  const delta = expectedTotal - Math.max(0, alreadyAllocated);
  const nowCairo = getCairoNow().cairoDisplay;

  if (delta <= 0) {
    await updateDoc(doc(db, 'workspaces', wsKey, 'savingsBoxes', String(box.id)), {
      autoRetroAppliedAtCairo: nowCairo,
      updatedAtCairo: nowCairo,
    });
    return {
      applied: false,
      amountPiasters: 0,
      baseGrossProfitPiasters,
      txCount: eligibleInc.length,
      message:
        baseGrossProfitPiasters === 0
          ? 'لا توجد أرباح صافية بعد عمولات البنك لتطبيق النسبة عليها بأثر رجعي.'
          : 'تم تطبيق النسبة المستحقة على الربح بعد عمولات البنك بالفعل دون فروق إضافية.',
    };
  }

  const pctStr = `${(box.autoPercentThousandths / 1000).toString()}%`;
  const netStr = `${(baseGrossProfitPiasters / 100).toLocaleString('en-US')} ج.م`;
  const note = `خصم بأثر رجعي (${pctStr}) من صندوق الربح بعد عمولات البنك وقبل السحب (${netStr} من ${eligibleInc.length} عملية وارد)`;

  const created = await runTransaction(db, async (tx) => {
    const wsSnap = await tx.get(wsRef);
    if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
    const nextId = Number(wsSnap.data()?.nextSavingsMovementId || 1);
    const movDoc: SavingsMovement = {
      id: nextId,
      workspaceId: wsId,
      movementCode: padCode('SAV', nextId),
      boxId: box.id,
      boxName: String(box.name || '').slice(0, 120),
      type: 'deposit',
      sourceType: 'profit',
      walletId: null,
      walletName: '',
      amountPiasters: delta,
      movementDateCairo: nowCairo,
      notes: note.slice(0, 500),
      deductFromProfit: true,
      autoKey: `retro:box:${box.id}:${Date.now()}`,
      linkedIncomingTxId: null,
      entryKind: 'retroactive',
      createdByUserId: actor.id,
      createdByUsername: actor.username,
      createdAtCairo: nowCairo,
    };
    tx.set(doc(db, 'workspaces', wsKey, 'savingsMovements', String(nextId)), movDoc);
    tx.update(wsRef, { nextSavingsMovementId: nextId + 1 });
    tx.update(doc(db, 'workspaces', wsKey, 'savingsBoxes', String(box.id)), {
      autoRetroAppliedAtCairo: nowCairo,
      updatedAtCairo: nowCairo,
    });
    return movDoc;
  });

  await appendAuditLog({
    workspaceId: wsId,
    userId: actor.id,
    username: actor.username,
    actionType: 'savings.retroactive.apply',
    targetType: 'savings_movement',
    targetRef: created.movementCode,
    after: {
      boxId: box.id,
      boxName: box.name,
      percentThousandths: box.autoPercentThousandths,
      baseGrossProfitPiasters,
      amountPiasters: delta,
      txCount: eligibleInc.length,
    },
  });

  return {
    applied: true,
    amountPiasters: delta,
    baseGrossProfitPiasters,
    txCount: eligibleInc.length,
    message: `تم خصم ${(delta / 100).toLocaleString('en-US')} ج.م بأثر رجعي وإضافتها إلى «${box.name}».`,
  };
}

async function syncScheduledSavingsInternal(
  actor: RawUserDoc,
  wsId: number
): Promise<{ createdCount: number; totalAddedPiasters: number }> {
  const wsKey = wsDocId(wsId);
  const wsRef = doc(db, 'workspaces', wsKey);
  const { cairoDate, cairoDisplay } = getCairoNow();
  const weekKey = getCairoIsoWeekKey(cairoDate);

  const [boxes, movs, inc, out] = await Promise.all([
    fetchRawSavingsBoxes(wsId),
    fetchRawSavingsMovements(wsId),
    fetchRawIncoming(wsId),
    fetchRawOutgoing(wsId),
  ]);

  const scheduledBoxes = boxes.filter(
    (b) => b.isActive && b.autoEnabled && (b.autoSchedule === 'daily' || b.autoSchedule === 'weekly')
  );
  if (scheduledBoxes.length === 0) return { createdCount: 0, totalAddedPiasters: 0 };

  const existingKeys = new Set(movs.map((m) => m.autoKey).filter(Boolean) as string[]);
  const approvedInc = inc.filter((t) => t.status === 'approved');

  let createdCount = 0;
  let totalAddedPiasters = 0;

  for (const box of scheduledBoxes) {
    const isDaily = box.autoSchedule === 'daily';
    const periodKey = isDaily ? `daily:${cairoDate}` : `weekly:${weekKey}`;
    if (box.autoLastPeriodKey === periodKey) continue;

    const autoKey = `${periodKey}:box:${box.id}`;
    if (existingKeys.has(autoKey)) {
      await updateDoc(doc(db, 'workspaces', wsKey, 'savingsBoxes', String(box.id)), {
        autoLastPeriodKey: periodKey,
        updatedAtCairo: cairoDisplay,
      }).catch(() => {});
      continue;
    }

    let amountPiasters = 0;
    let note = '';
    if (box.autoMode === 'fixed' && (box.autoFixedPiasters || 0) > 0) {
      amountPiasters = Math.round(box.autoFixedPiasters || 0);
      note = isDaily
        ? `استقطاع يومي ثابت من الأرباح (${cairoDate})`
        : `استقطاع أسبوعي ثابت من الأرباح (${weekKey})`;
    } else if (box.autoMode === 'percent' && box.autoPercentThousandths > 0) {
      const periodInc = approvedInc.filter((t) => {
        const d = (t.txDateCairo || '').slice(0, 10);
        return isDaily ? d === cairoDate : getCairoIsoWeekKey(d) === weekKey;
      });
      const periodGross = periodInc.reduce((acc, t) => acc + t.profitPiasters, 0);
      const periodNetProfit = Math.max(0, periodGross);
      amountPiasters = computeRoundHalfUpShare(periodNetProfit, box.autoPercentThousandths);
      const pctStr = `${(box.autoPercentThousandths / 1000).toString()}%`;
      note = isDaily
        ? `استقطاع يومي تلقائي (${pctStr}) من أرباح ${cairoDate}`
        : `استقطاع أسبوعي تلقائي (${pctStr}) من أرباح ${weekKey}`;
    }

    if (amountPiasters <= 0) continue;

    await runTransaction(db, async (tx) => {
      const wsSnap = await tx.get(wsRef);
      if (!wsSnap.exists()) return;
      const nextId = Number(wsSnap.data()?.nextSavingsMovementId || 1);
      const movDoc: SavingsMovement = {
        id: nextId,
        workspaceId: wsId,
        movementCode: padCode('SAV', nextId),
        boxId: box.id,
        boxName: String(box.name || '').slice(0, 120),
        type: 'deposit',
        sourceType: 'profit',
        walletId: null,
        walletName: '',
        amountPiasters,
        movementDateCairo: cairoDisplay,
        notes: note.slice(0, 500),
        deductFromProfit: true,
        autoKey,
        linkedIncomingTxId: null,
        entryKind: 'auto_deposit',
        createdByUserId: actor.id,
        createdByUsername: actor.username,
        createdAtCairo: cairoDisplay,
      };
      tx.set(doc(db, 'workspaces', wsKey, 'savingsMovements', String(nextId)), movDoc);
      tx.update(wsRef, { nextSavingsMovementId: nextId + 1 });
      tx.update(doc(db, 'workspaces', wsKey, 'savingsBoxes', String(box.id)), {
        autoLastPeriodKey: periodKey,
        updatedAtCairo: cairoDisplay,
      });
    });

    createdCount += 1;
    totalAddedPiasters += amountPiasters;
  }

  return { createdCount, totalAddedPiasters };
}

const VALID_SAVINGS_CATEGORIES: SavingsBoxCategory[] = ['emergency', 'goal', 'reserve', 'equipment', 'zakat', 'other'];
const VALID_SAVINGS_SOURCES: SavingsSourceType[] = ['profit', 'cash', 'wallet', 'manual'];

function assertCanManageCollections(actor: RawUserDoc): void {
  if (actor.isSuperAdmin || actor.isBranchOwner) return;
  assertPerm(actor, ['op.profit.collect', 'fin.tx.correct']);
}

function assertCanReadSavings(actor: RawUserDoc): void {
  if (actor.isSuperAdmin || actor.isBranchOwner) return;
  assertPerm(actor, [
    'view.dashboard',
    'view.profits',
    'view.wallets',
    'view.reconciliation',
    'view.reports',
    'fin.profits.view_totals',
    'fin.reversal.create',
    'fin.adjustment.approve',
    'fin.wallets.manage',
    'op.incoming.create',
    'op.incoming.approve',
    'op.outgoing.create',
    'op.outgoing.approve',
    'op.profit.collect',
    'admin.backups',
  ]);
}

function assertCanManageSavings(actor: RawUserDoc): void {
  if (actor.isSuperAdmin || actor.isBranchOwner) return;
  assertPerm(actor, ['op.profit.collect', 'fin.tx.correct', 'fin.wallets.manage']);
}

async function fetchRawAdjustments(workspaceId: number): Promise<ReconciliationAdjustment[]> {
  const path = `workspaces/${wsDocId(workspaceId)}/reconciliationAdjustments`;
  try {
    const docs = await fetchAllDocsByIdDesc(path, 300);
    return docs.map((d) => d as ReconciliationAdjustment);
  } catch (err) {
    throwWrapped(err, OperationType.LIST, path);
  }
}

async function fetchRawRecipients(workspaceId: number): Promise<any[]> {
  const path = `workspaces/${wsDocId(workspaceId)}/recipients`;
  try {
    return await fetchAllDocsByIdDesc(path, 500);
  } catch (err) {
    throwWrapped(err, OperationType.LIST, path);
  }
}

function computeWalletsWithStats(
  rawWallets: any[],
  inc: IncomingTransaction[],
  out: OutgoingTransaction[],
  adj: ReconciliationAdjustment[],
  cols: ProfitCollection[]
): WalletRecord[] {
  return rawWallets.map((w) => {
    const wid = Number(w.id);
    const walletApprovedInc = inc.filter((t) => t.walletId === wid && t.status === 'approved');
    const totalIncomingPiasters = walletApprovedInc.reduce((acc, t) => acc + t.amountPiasters, 0);
    const totalIncomingBankFeesPiasters = walletApprovedInc.reduce(
      (acc, t) => acc + Number(t.bankFeePiasters || 0),
      0
    );
    const walletApprovedOut = out.filter((t) => t.walletId === wid && t.status === 'approved');
    const totalOutgoingPiasters = walletApprovedOut.reduce((acc, t) => acc + t.amountPiasters, 0);
    // Unified bank fee policy: all bank fees are deducted from main incoming balance
    const totalOutgoingBankFeesFromBalancePiasters = walletApprovedOut.reduce(
      (acc, t) => acc + Number(t.bankFeePiasters || 0),
      0
    );
    const totalOutgoingBankFeesFromProfitPiasters = 0;
    const totalOutgoingBankFeesPiasters = totalOutgoingBankFeesFromBalancePiasters;
    const totalAdjustmentsPiasters = adj
      .filter((a) => a.walletId === wid && a.status === 'approved')
      .reduce((acc, a) => acc + a.adjustmentPiasters, 0);
    const grossProfitDuePiasters = walletApprovedInc.reduce((acc, t) => acc + t.profitPiasters, 0);
    const totalProfitDuePiasters = grossProfitDuePiasters;
    const collectedProfitPiasters = cols
      .filter((c) => c.walletId === wid)
      .reduce((acc, c) => acc + c.amountPiasters, 0);
    const opening = Number(w.openingBalancePiasters || 0);
    const bookBalancePiasters =
      opening +
      totalIncomingPiasters -
      totalOutgoingPiasters -
      totalOutgoingBankFeesPiasters -
      totalIncomingBankFeesPiasters +
      totalAdjustmentsPiasters;
    return {
      id: wid,
      workspaceId: Number(w.workspaceId || 1),
      name: String(w.name || ''),
      walletType: w.walletType as WalletType,
      bankOrNetwork: String(w.bankOrNetwork || ''),
      ownerName: String(w.ownerName || ''),
      accountIdentifier: String(w.accountIdentifier || ''),
      openingBalancePiasters: opening,
      totalIncomingPiasters,
      totalOutgoingPiasters,
      totalOutgoingBankFeesPiasters,
      totalOutgoingBankFeesFromBalancePiasters,
      totalOutgoingBankFeesFromProfitPiasters,
      totalAdjustmentsPiasters,
      bookBalancePiasters,
      grossProfitDuePiasters,
      totalProfitDuePiasters,
      netBalanceAfterProfitPiasters: bookBalancePiasters - totalProfitDuePiasters,
      collectedProfitPiasters,
      isActive: Boolean(w.isActive),
      createdAtCairo: String(w.createdAtCairo || ''),
    };
  });
}

function computeSummaryFromData(
  wallets: WalletRecord[],
  inc: IncomingTransaction[],
  out: OutgoingTransaction[],
  adj: ReconciliationAdjustment[],
  cols: ProfitCollection[],
  savMovs: SavingsMovement[] = []
): DashboardSummary {
  const { cairoDate } = getCairoNow();
  const monthPrefix = cairoDate.slice(0, 7);
  const yearPrefix = cairoDate.slice(0, 4);

  const totalOpeningBalancePiasters = wallets.reduce((a, w) => a + w.openingBalancePiasters, 0);
  const approvedInc = inc.filter((t) => t.status === 'approved');
  const approvedOut = out.filter((t) => t.status === 'approved');
  const externalApprovedInc = approvedInc.filter((t) => !isInternalTransfer(t));
  const externalApprovedOut = approvedOut.filter((t) => !isInternalTransfer(t));
  const approvedAdj = adj.filter((a) => a.status === 'approved');

  // External volume (excludes internal account-to-account transfers so totals aren't inflated)
  const totalIncomingPiasters = externalApprovedInc.reduce((a, t) => a + t.amountPiasters, 0);
  const totalOutgoingPiasters = externalApprovedOut.reduce((a, t) => a + t.amountPiasters, 0);
  // Real cash ledger totals (includes internal transfers so net wallet shift & transfer fees stay exact)
  const allIncomingPiasters = approvedInc.reduce((a, t) => a + t.amountPiasters, 0);
  const allOutgoingPiasters = approvedOut.reduce((a, t) => a + t.amountPiasters, 0);
  // Unified bank fee policy: all bank fees are deducted from main incoming balance
  const totalOutgoingBankFeesFromBalancePiasters = approvedOut.reduce(
    (a, t) => a + Number(t.bankFeePiasters || 0),
    0
  );
  const totalOutgoingBankFeesFromProfitPiasters = 0;
  const totalOutgoingBankFeesPiasters = totalOutgoingBankFeesFromBalancePiasters;
  const totalAdjustmentsPiasters = approvedAdj.reduce((a, t) => a + t.adjustmentPiasters, 0);
  const availableBookBalancePiasters =
    totalOpeningBalancePiasters +
    allIncomingPiasters -
    allOutgoingPiasters -
    totalOutgoingBankFeesPiasters +
    totalAdjustmentsPiasters;

  const profitSavingsMovs = savMovs.filter((m) => Boolean(m.deductFromProfit));
  const totalSavingsDeductedFromProfitPiasters = profitSavingsMovs.reduce(
    (a, m) => a + (m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters),
    0
  );

  const totalIncomingBankFeesPiasters = approvedInc.reduce((a, t) => a + Number(t.bankFeePiasters || 0), 0);
  const totalBankFeesPiasters = totalIncomingBankFeesPiasters + totalOutgoingBankFeesPiasters;
  const availableBookBalanceAfterAllFeesPiasters =
    availableBookBalancePiasters - totalIncomingBankFeesPiasters;
  const grossProfitDuePiasters = approvedInc.reduce((a, t) => a + t.profitPiasters, 0);
  const profitDueBeforeSavingsPiasters = grossProfitDuePiasters;
  const totalProfitDuePiasters = profitDueBeforeSavingsPiasters - totalSavingsDeductedFromProfitPiasters;
  const netProfitAfterBankFeesPiasters =
    grossProfitDuePiasters - totalSavingsDeductedFromProfitPiasters;
  const netAvailableAfterProfitPiasters =
    availableBookBalanceAfterAllFeesPiasters - profitDueBeforeSavingsPiasters;
  const totalProfitCollectedPiasters = cols.reduce((a, c) => a + c.amountPiasters, 0);
  const uncollectedProfitPiasters = netProfitAfterBankFeesPiasters - totalProfitCollectedPiasters;

  const normalApprovedInc = externalApprovedInc.filter((t) => t.entryKind === 'normal' && !t.hasReversal);
  const normalApprovedOut = externalApprovedOut.filter((t) => t.entryKind === 'normal' && !t.hasReversal);

  const savDeductedForPrefix = (prefix: string) =>
    profitSavingsMovs
      .filter((m) => (m.movementDateCairo || '').startsWith(prefix))
      .reduce((a, m) => a + (m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters), 0);

  return {
    totalOpeningBalancePiasters,
    totalIncomingPiasters,
    totalOutgoingPiasters,
    totalOutgoingBankFeesPiasters,
    totalOutgoingBankFeesFromBalancePiasters,
    totalOutgoingBankFeesFromProfitPiasters,
    totalAdjustmentsPiasters,
    availableBookBalancePiasters,
    netAvailableAfterProfitPiasters,
    grossProfitDuePiasters,
    totalProfitDuePiasters,
    totalIncomingBankFeesPiasters,
    totalBankFeesPiasters,
    netProfitAfterBankFeesPiasters,
    totalProfitCollectedPiasters,
    totalSavingsDeductedFromProfitPiasters,
    uncollectedProfitPiasters,
    overCollectedWarning: uncollectedProfitPiasters < 0,
    incomingCount: normalApprovedInc.length,
    outgoingCount: normalApprovedOut.length,
    pendingIncomingCount: inc.filter((t) => t.status === 'pending').length,
    pendingOutgoingCount: out.filter((t) => t.status === 'pending').length,
    pendingAdjustmentsCount: adj.filter((a) => a.status === 'pending').length,
    profitStats: (() => {
      const incProfitForPrefix = (prefix: string) =>
        approvedInc
          .filter((t) => (t.txDateCairo || '').trim().startsWith(prefix))
          .reduce((a, t) => a + t.profitPiasters, 0);

      // Daily profit always equals the total profit earned from today's approved incoming
      // transactions (never overridden by today's outgoing volume). Bank fees deduct from
      // the main incoming balance, never from earned profit.
      const todayIncomingNetBeforeSavings = incProfitForPrefix(cairoDate);
      const todayProfitDisplayPiasters = todayIncomingNetBeforeSavings;
      const todayProfitSource: 'outgoing' | 'incoming' | 'none' =
        todayIncomingNetBeforeSavings !== 0 ? 'incoming' : 'none';

      const todaySavingsDeductedPiasters = savDeductedForPrefix(cairoDate);
      const monthProfitBeforeSavingsPiasters = incProfitForPrefix(monthPrefix);
      const monthSavingsDeductedPiasters = savDeductedForPrefix(monthPrefix);
      const yearProfitBeforeSavingsPiasters = incProfitForPrefix(yearPrefix);
      const yearSavingsDeductedPiasters = savDeductedForPrefix(yearPrefix);

      return {
        todayProfitPiasters: todayProfitDisplayPiasters,
        monthProfitPiasters: monthProfitBeforeSavingsPiasters - monthSavingsDeductedPiasters,
        yearProfitPiasters: yearProfitBeforeSavingsPiasters - yearSavingsDeductedPiasters,
        todaySavingsDeductedPiasters,
        todayProfitSource,
        todayIncomingExpectedPiasters: todayIncomingNetBeforeSavings,
        monthProfitBeforeSavingsPiasters,
        monthSavingsDeductedPiasters,
        yearProfitBeforeSavingsPiasters,
        yearSavingsDeductedPiasters,
        percentageCount: normalApprovedInc.filter((t) => t.profitMethod === 'percentage').length,
        fixedCount: normalApprovedInc.filter((t) => t.profitMethod === 'fixed').length,
        noneCount: normalApprovedInc.filter((t) => t.profitMethod === 'none').length,
      };
    })(),
  };
}

// ==================== PUBLIC API METHODS ====================

export const firestoreApi = {
  async authStatus(): Promise<{ needsBootstrap: boolean; defaultUsername: string }> {
    const path = 'system/bootstrap';
    try {
      const snap = await readDocFromServerWithRetry(doc(db, 'system', 'bootstrap'), 2, 1000);
      return {
        needsBootstrap: !snap.exists(),
        defaultUsername: snap.exists() ? String(snap.data()?.defaultUsername || 'zadtoo') : 'zadtoo',
      };
    } catch (err) {
      // Fallback to getDoc only if transient offline error occurs during initial boot
      try {
        const snap = await getDoc(doc(db, 'system', 'bootstrap'));
        return {
          needsBootstrap: !snap.exists(),
          defaultUsername: snap.exists() ? String(snap.data()?.defaultUsername || 'zadtoo') : 'zadtoo',
        };
      } catch {
        throwWrapped(err, OperationType.GET, path);
      }
    }
  },

  async bootstrapAdmin(body: {
    username: string;
    fullName: string;
    password: string;
  }): Promise<{ token: string; user: AuthUser }> {
    const username = (body.username || 'zadtoo').trim();
    const fullName = (body.fullName || 'المدير الرئيسي').trim().slice(0, 120);
    const password = body.password || '';

    if (!/^[a-zA-Z0-9_.\-]{3,50}$/.test(username)) {
      throw new BusinessError('اسم المستخدم يجب أن يكون 3 أحرف على الأقل (أحرف إنجليزية وأرقام فقط)');
    }
    if (password.length < 6) {
      throw new BusinessError('كلمة المرور يجب أن تكون 6 أحرف على الأقل');
    }

    const bootSnap = await getDocFromServer(doc(db, 'system', 'bootstrap'));
    if (bootSnap.exists()) {
      throw new BusinessError('تم إعداد حساب المدير الرئيسي مسبقاً، يرجى تسجيل الدخول باسم المستخدم وكلمة المرور', 403);
    }

    const email = usernameToAuthEmail(username);
    let uid: string;
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      uid = cred.user.uid;
    } catch (err: any) {
      if (err?.code === 'auth/email-already-in-use') {
        try {
          const cred = await signInWithEmailAndPassword(auth, email, password);
          uid = cred.user.uid;
        } catch (signErr) {
          mapFirebaseAuthError(signErr);
        }
      } else {
        mapFirebaseAuthError(err);
      }
    }

    const nowCairo = getCairoNow().cairoDisplay;
    const userDoc = {
      uid,
      numericId: 1,
      username,
      fullName: fullName || 'المدير الرئيسي',
      contactInfo: '',
      isSuperAdmin: true,
      isActive: true,
      mustChangePassword: false,
      accountScope: 'shared_main' as const,
      workspaceId: 1,
      permissions: [] as PermissionKey[],
      lastLoginCairo: nowCairo,
      createdAtCairo: nowCairo,
    };

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', uid), userDoc);
      batch.set(doc(db, 'system', 'bootstrap'), {
        initialized: true,
        defaultUsername: username,
        createdAtCairo: nowCairo,
      });
      batch.set(doc(db, 'system', 'meta'), {
        nextUserNumericId: 2,
        nextWorkspaceId: 2,
      });
      batch.set(doc(db, 'settings', 'global'), {
        defaultProfitPercentThousandths: 2500,
        dualApprovalEnabled: false,
        roundingRuleDoc: 'تقريب قياسي لأقرب جنيه مصري (0.50 ج.م تُقرّب لأعلى)',
        updatedAtCairo: nowCairo,
      });
      batch.set(doc(db, 'workspaces', 'ws_1'), {
        workspaceId: 1,
        name: 'الحساب الرئيسي',
        ownerUid: uid,
        nextWalletId: 2,
        nextRecipientId: 1,
        nextIncomingId: 1,
        nextOutgoingId: 1,
        nextCollectionId: 1,
        nextAdjustmentId: 1,
        nextAuditLogId: 1,
        createdAtCairo: nowCairo,
      });
      batch.set(doc(db, 'workspaces', 'ws_1', 'wallets', '1'), {
        id: 1,
        workspaceId: 1,
        name: 'الخزنة الرئيسية',
        walletType: 'other',
        bankOrNetwork: '',
        ownerName: 'الإدارة',
        accountIdentifier: '',
        openingBalancePiasters: 0,
        isActive: true,
        createdAtCairo: nowCairo,
      });
      await batch.commit();
      await appendAuditLog({
        workspaceId: 1,
        userId: 1,
        username,
        actionType: 'auth.bootstrap_admin',
        targetType: 'user',
        targetRef: username,
      });
      return { token: uid, user: mapUserDoc(userDoc) };
    } catch (err) {
      throwWrapped(err, OperationType.WRITE, 'system/bootstrap');
    }
  },

  async login(username: string, password: string): Promise<{ token: string; user: AuthUser }> {
    const cleanUser = (username || '').trim();
    if (!cleanUser || !password) {
      throw new BusinessError('يرجى إدخال اسم المستخدم وكلمة المرور');
    }
    let uid: string;
    try {
      const cred = await signInWithEmailAndPassword(auth, usernameToAuthEmail(cleanUser), password);
      uid = cred.user.uid;
    } catch (err) {
      mapFirebaseAuthError(err);
    }

    const userPath = `users/${uid}`;
    try {
      const snap = await readDocFromServerWithRetry(doc(db, 'users', uid), 2, 1000);
      if (!snap.exists()) {
        await signOut(auth);
        throw new BusinessError('بيانات الحساب غير موجودة في قاعدة البيانات', 403);
      }
      const user = mapUserDoc(snap.data());
      if (!user.isActive) {
        await signOut(auth);
        throw new BusinessError('هذا الحساب موقوف حالياً، تواصل مع المدير الرئيسي', 403);
      }
      const nowCairo = getCairoNow().cairoDisplay;
      await updateDoc(doc(db, 'users', uid), { lastLoginCairo: nowCairo });
      const isBranchOwner = await resolveIsBranchOwner(user, uid);
      await appendLoginLog({
        workspaceId: user.workspaceId,
        userId: user.id,
        userUid: uid,
        username: user.username,
        fullName: user.fullName,
        actionType: 'auth.login',
      });
      return { token: uid, user: { ...user, uid, isBranchOwner, lastLoginCairo: nowCairo } };
    } catch (err) {
      throwWrapped(err, OperationType.GET, userPath);
    }
  },

  async me(): Promise<{ user: AuthUser }> {
    const actor = await getCurrentActorDoc();
    return { user: actor };
  },

  async updateOwnProfile(fullName: string): Promise<{ user: AuthUser }> {
    const fbUser = auth.currentUser;
    if (!fbUser) throw new BusinessError('يرجى تسجيل الدخول أولاً', 401);
    const cleanName = (fullName || '').trim().replace(/\s+/g, ' ');
    if (!cleanName) {
      throw new BusinessError('يرجى إدخال الاسم الشخصي');
    }
    if (cleanName.length > 120) {
      throw new BusinessError('الاسم الشخصي يجب ألا يتجاوز 120 حرفاً');
    }
    const actor = await getCurrentActorDoc();
    if (cleanName === actor.fullName) {
      return { user: actor };
    }
    const path = `users/${fbUser.uid}`;
    try {
      await updateDoc(doc(db, 'users', fbUser.uid), { fullName: cleanName });
      await appendAuditLog({
        workspaceId: actor.workspaceId,
        userId: actor.id,
        username: actor.username,
        actionType: 'user.update_profile',
        targetType: 'user',
        targetRef: actor.username,
        before: { fullName: actor.fullName },
        after: { fullName: cleanName },
      });
      return { user: { ...actor, fullName: cleanName } };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, path);
    }
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<{ user: AuthUser }> {
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.email) throw new BusinessError('يرجى تسجيل الدخول أولاً', 401);
    if (!currentPassword) {
      throw new BusinessError('يرجى إدخال كلمة المرور الحالية');
    }
    if (newPassword.length < 6) {
      throw new BusinessError('كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل');
    }
    const actor = await getCurrentActorDoc();
    try {
      const cred = EmailAuthProvider.credential(fbUser.email, currentPassword);
      await reauthenticateWithCredential(fbUser, cred);
      await updatePassword(fbUser, newPassword);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
        throw new BusinessError('كلمة المرور الحالية غير صحيحة', 401);
      }
      if (code === 'auth/requires-recent-login') {
        throw new BusinessError('يرجى تسجيل الخروج ثم إعادة الدخول قبل تغيير كلمة المرور', 401);
      }
      mapFirebaseAuthError(err);
    }
    try {
      if (actor.mustChangePassword) {
        await updateDoc(doc(db, 'users', fbUser.uid), { mustChangePassword: false });
      }
      await appendAuditLog({
        workspaceId: actor.workspaceId,
        userId: actor.id,
        username: actor.username,
        actionType: 'auth.change_password',
        targetType: 'user',
        targetRef: actor.username,
      });
      return { user: { ...actor, mustChangePassword: false } };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `users/${fbUser.uid}`);
    }
  },

  async logout(): Promise<{ ok: boolean }> {
    try {
      const fbUser = auth.currentUser;
      if (fbUser) {
        const snap = await getDoc(doc(db, 'users', fbUser.uid)).catch(() => null);
        if (snap?.exists()) {
          const u = mapUserDoc(snap.data());
          await appendLoginLog({
            workspaceId: u.workspaceId,
            userId: u.id,
            userUid: fbUser.uid,
            username: u.username,
            fullName: u.fullName,
            actionType: 'auth.logout',
          });
        }
      }
      workspaceOwnerUidCache.clear();
      await signOut(auth);
      return { ok: true };
    } catch {
      return { ok: true };
    }
  },

  async dashboard(requestedWsId: number | null): Promise<{
    summary: DashboardSummary;
    canViewProfitTotals: boolean;
    settings: AppSettings;
    wallets: WalletRecord[];
  }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['view.dashboard']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const canViewProfitTotals = userHasPermission(actor, 'fin.profits.view_totals');
    const canViewWallets = userHasPermission(actor, 'view.wallets');

    const [settings, rawWallets, inc, out, adj, cols, savMovs] = await Promise.all([
      fetchGlobalSettings(),
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
      fetchRawSavingsMovements(wsId).catch(() => [] as SavingsMovement[]),
    ]);

    const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const summary = computeSummaryFromData(wallets, inc, out, adj, cols, savMovs);

    const maskedWallets = canViewProfitTotals
      ? wallets
      : wallets.map((w) => ({
          ...w,
          grossProfitDuePiasters: 0,
          totalProfitDuePiasters: 0,
          totalOutgoingBankFeesFromProfitPiasters: 0,
          netBalanceAfterProfitPiasters: w.bookBalancePiasters,
        }));

    return {
      summary: canViewProfitTotals
        ? summary
        : {
            ...summary,
            netAvailableAfterProfitPiasters: 0,
            grossProfitDuePiasters: 0,
            totalProfitDuePiasters: 0,
            totalOutgoingBankFeesFromProfitPiasters: 0,
            totalIncomingBankFeesPiasters: 0,
            totalBankFeesPiasters: 0,
            netProfitAfterBankFeesPiasters: 0,
            totalProfitCollectedPiasters: 0,
            totalSavingsDeductedFromProfitPiasters: 0,
            uncollectedProfitPiasters: 0,
            overCollectedWarning: false,
            profitStats: {
              todayProfitPiasters: 0,
              monthProfitPiasters: 0,
              yearProfitPiasters: 0,
              todaySavingsDeductedPiasters: 0,
              todayProfitSource: 'none',
              todayIncomingExpectedPiasters: 0,
              monthProfitBeforeSavingsPiasters: 0,
              monthSavingsDeductedPiasters: 0,
              yearProfitBeforeSavingsPiasters: 0,
              yearSavingsDeductedPiasters: 0,
              percentageCount: 0,
              fixedCount: 0,
              noneCount: 0,
            },
          },
      canViewProfitTotals,
      settings,
      wallets: canViewWallets ? maskedWallets : [],
    };
  },

  async getSettings(): Promise<{ settings: AppSettings }> {
    await getCurrentActorDoc();
    const settings = await fetchGlobalSettings();
    return { settings };
  },

  async updateSettings(body: {
    defaultProfitPercentThousandths?: number;
    dualApprovalEnabled?: boolean;
  }): Promise<{ settings: AppSettings }> {
    const actor = await getCurrentActorDoc();
    if (actor.accountScope !== 'shared_main') {
      throw new BusinessError('إعدادات البرنامج العامة متاحة ضمن الحساب الرئيسي فقط', 403);
    }
    assertPerm(actor, ['admin.settings']);
    const current = await fetchGlobalSettings();
    const nextPct =
      body.defaultProfitPercentThousandths !== undefined
        ? Math.round(body.defaultProfitPercentThousandths)
        : current.defaultProfitPercentThousandths;
    if (!Number.isInteger(nextPct) || nextPct < 0 || nextPct > 100000) {
      throw new BusinessError('نسبة الربح الافتراضية غير صالحة');
    }
    const nextDual =
      body.dualApprovalEnabled !== undefined ? Boolean(body.dualApprovalEnabled) : current.dualApprovalEnabled;
    const updated = {
      defaultProfitPercentThousandths: nextPct,
      dualApprovalEnabled: nextDual,
      roundingRuleDoc: current.roundingRuleDoc,
      updatedAtCairo: getCairoNow().cairoDisplay,
    };
    try {
      await setDoc(doc(db, 'settings', 'global'), updated);
      await appendAuditLog({
        workspaceId: 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'settings.update',
        targetType: 'settings',
        targetRef: 'global',
        before: current,
        after: updated,
      });
      return {
        settings: {
          defaultProfitPercentThousandths: nextPct,
          dualApprovalEnabled: nextDual,
          roundingRuleDoc: current.roundingRuleDoc,
        },
      };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, 'settings/global');
    }
  },

  async listIncoming(requestedWsId: number | null): Promise<{ transactions: IncomingTransaction[] }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['view.incoming', 'view.profits', 'view.reports', 'view.monthly_stats', 'view.magdy_statement']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const rows = await fetchRawIncoming(wsId);
    rows.sort((a, b) => (b.txDateCairo !== a.txDateCairo ? b.txDateCairo.localeCompare(a.txDateCairo) : b.id - a.id));
    return { transactions: rows };
  },

  async createIncoming(
    requestedWsId: number | null,
    body: {
      idempotencyKey?: string;
      amountPiasters: number;
      txDateCairo?: string;
      channel: TransferChannel;
      senderName?: string;
      senderPhone?: string;
      walletId: number;
      limitWalletNumber?: string;
      referenceNumber?: string;
      attachmentData?: string | null;
      notes?: string;
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      bankFeePiasters?: number;
      noProfitReason?: string | null;
      approveImmediately: boolean;
    }
  ): Promise<{ transaction: IncomingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.incoming.create']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    return runWithIdempotency(
      body.idempotencyKey ? `inc:${wsId}:${body.idempotencyKey}` : undefined,
      async () => {
    if (!Number.isInteger(body.amountPiasters) || body.amountPiasters <= 0) {
      throw new BusinessError('مبلغ الوارد يجب أن يكون أكبر من صفر');
    }
    const bankFeePiasters = body.bankFeePiasters === undefined ? 0 : Math.round(Number(body.bankFeePiasters));
    if (!Number.isInteger(bankFeePiasters) || bankFeePiasters < 0) {
      throw new BusinessError('عمولة البنك يجب أن تكون رقماً غير سالب');
    }
    if (!VALID_CHANNELS.includes(body.channel)) {
      throw new BusinessError('وسيلة التحويل غير صالحة');
    }
    const attachment = validateAttachmentData(body.attachmentData);
    if (attachment && !userHasPermission(actor, 'op.attachments.upload')) {
      throw new BusinessError('ليس لديك صلاحية رفع الإيصالات والمرفقات', 403);
    }
    const settings = await fetchGlobalSettings();
    let profitInfo: ReturnType<typeof computeProfitDetails>;
    if (userHasPermission(actor, 'fin.profit.set')) {
      profitInfo = computeProfitDetails({
        amountPiasters: body.amountPiasters,
        profitMethod: body.profitMethod,
        profitPercentThousandths: body.profitPercentThousandths,
        profitFixedPiasters: body.profitFixedPiasters,
        noProfitReason: body.noProfitReason,
      });
    } else {
      profitInfo = computeProfitDetails({
        amountPiasters: body.amountPiasters,
        profitMethod: 'percentage',
        profitPercentThousandths: settings.defaultProfitPercentThousandths,
      });
    }

    const wantsImmediateApprove = Boolean(body.approveImmediately);
    const canApproveDirectly =
      wantsImmediateApprove &&
      (!settings.dualApprovalEnabled || userHasPermission(actor, 'op.incoming.approve'));
    const status = canApproveDirectly ? 'approved' : 'pending';

    const [rawWallets, existingInc, existingOut, existingAdj, existingCols, existingSavMovs] = await Promise.all([
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
      fetchRawSavingsMovements(wsId).catch(() => [] as SavingsMovement[]),
    ]);
    const wallets = computeWalletsWithStats(rawWallets, existingInc, existingOut, existingAdj, existingCols);
    const wallet = wallets.find((w) => w.id === body.walletId);
    if (!wallet || !wallet.isActive) {
      throw new BusinessError('المحفظة أو الحساب المختار غير متاح');
    }

    const summaryBefore = computeSummaryFromData(
      wallets,
      existingInc,
      existingOut,
      existingAdj,
      existingCols,
      existingSavMovs
    );
    const walletBefore = status === 'approved' ? wallet.bookBalancePiasters : null;
    const walletAfter = status === 'approved' && walletBefore !== null ? walletBefore + body.amountPiasters : null;
    const cumIncBefore = status === 'approved' ? summaryBefore.totalIncomingPiasters : null;
    const cumIncAfter = status === 'approved' && cumIncBefore !== null ? cumIncBefore + body.amountPiasters : null;
    const cumProfBefore = status === 'approved' ? summaryBefore.totalProfitDuePiasters : null;
    const cumProfAfter = status === 'approved' && cumProfBefore !== null ? cumProfBefore + profitInfo.profitPiasters : null;

    const nowCairo = getCairoNow().cairoDisplay;
    const txDateCairo = (body.txDateCairo || nowCairo).slice(0, 32);
    const wsKey = wsDocId(wsId);
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const wsData = wsSnap.data() as any;
        const nextId = Number(wsData.nextIncomingId || 1);
        const txCode = padCode('INC', nextId);
        const docData: IncomingTransaction & { workspaceId: number } = {
          id: nextId,
          workspaceId: wsId,
          txCode,
          entryKind: 'normal',
          reversedTxId: null,
          reversalReason: null,
          hasReversal: false,
          amountPiasters: body.amountPiasters,
          txDateCairo,
          channel: body.channel,
          senderName: (body.senderName || '').trim().slice(0, 120),
          senderPhone: (body.senderPhone || '').trim().slice(0, 64),
          walletId: wallet.id,
          walletName: wallet.name.slice(0, 120),
          limitWalletNumber: cleanWalletNumberInput(body.limitWalletNumber),
          referenceNumber: (body.referenceNumber || '').trim().slice(0, 120),
          attachmentData: attachment,
          notes: (body.notes || '').trim().slice(0, 1000),
          profitMethod: profitInfo.profitMethod,
          profitPercentThousandths: profitInfo.profitPercentThousandths,
          profitFixedPiasters: profitInfo.profitFixedPiasters,
          rawProfitDisplay: profitInfo.rawProfitDisplay,
          profitFormulaText: profitInfo.profitFormulaText,
          profitPiasters: profitInfo.profitPiasters,
          bankFeePiasters,
          noProfitReason: profitInfo.noProfitReason,
          status,
          walletBalanceBeforePiasters: walletBefore,
          walletBalanceAfterPiasters: walletAfter,
          cumulativeIncomingBeforePiasters: cumIncBefore,
          cumulativeIncomingAfterPiasters: cumIncAfter,
          cumulativeProfitBeforePiasters: cumProfBefore,
          cumulativeProfitAfterPiasters: cumProfAfter,
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
          approvedByUserId: status === 'approved' ? actor.id : null,
          approvedByUsername: status === 'approved' ? actor.username : null,
          approvedAtCairo: status === 'approved' ? nowCairo : null,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'incomingTransactions', String(nextId)), docData);
        tx.update(wsRef, { nextIncomingId: nextId + 1 });
        return docData;
      });

      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: status === 'approved' ? 'incoming.create_approved' : 'incoming.create_pending',
        targetType: 'incoming_transaction',
        targetRef: created.txCode,
        after: {
          amountPiasters: created.amountPiasters,
          profitPiasters: created.profitPiasters,
          bankFeePiasters: created.bankFeePiasters,
          walletId: created.walletId,
          status: created.status,
        },
      });
      if (status === 'approved') {
        await applyAutoSavingsForApprovedIncoming(actor, wsId, created);
      }
      return { transaction: created };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/incomingTransactions`);
    }
      }
    );
  },

  async updateIncomingPending(
    requestedWsId: number | null,
    id: number,
    body: {
      amountPiasters: number;
      txDateCairo: string;
      channel: TransferChannel;
      senderName?: string;
      senderPhone?: string;
      walletId: number;
      limitWalletNumber?: string;
      referenceNumber?: string;
      notes?: string;
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      bankFeePiasters?: number;
      noProfitReason?: string | null;
    }
  ): Promise<{ transaction: IncomingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.incoming.edit_pending']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const txRef = doc(db, 'workspaces', wsKey, 'incomingTransactions', String(id));
    const snap = await getDoc(txRef);
    if (!snap.exists()) throw new BusinessError('العملية غير موجودة', 404);
    const existing = snap.data() as any;
    if (existing.status !== 'pending') {
      throw new BusinessError('لا يمكن تعديل عملية بعد اعتمادها، استخدم القيد العكسي أو تعديل الربح الموثق');
    }
    if (!Number.isInteger(body.amountPiasters) || body.amountPiasters <= 0) {
      throw new BusinessError('المبلغ غير صالح');
    }
    const walletSnap = await getDoc(doc(db, 'workspaces', wsKey, 'wallets', String(body.walletId)));
    if (!walletSnap.exists() || !walletSnap.data()?.isActive) {
      throw new BusinessError('المحفظة غير متاحة');
    }
    const walletData = walletSnap.data() as any;

    const profitInfo = userHasPermission(actor, 'fin.profit.set')
      ? computeProfitDetails({
          amountPiasters: body.amountPiasters,
          profitMethod: body.profitMethod,
          profitPercentThousandths: body.profitPercentThousandths,
          profitFixedPiasters: body.profitFixedPiasters,
          noProfitReason: body.noProfitReason,
        })
      : {
          profitMethod: existing.profitMethod,
          profitPercentThousandths: existing.profitPercentThousandths,
          profitFixedPiasters: existing.profitFixedPiasters,
          rawProfitDisplay: existing.rawProfitDisplay,
          profitFormulaText: existing.profitFormulaText,
          profitPiasters: existing.profitPiasters,
          noProfitReason: existing.noProfitReason,
        };

    const bankFeePiasters =
      body.bankFeePiasters !== undefined
        ? Math.round(Number(body.bankFeePiasters))
        : Number(existing.bankFeePiasters || 0);
    if (!Number.isInteger(bankFeePiasters) || bankFeePiasters < 0) {
      throw new BusinessError('عمولة البنك يجب أن تكون رقماً غير سالب');
    }

    const updated: IncomingTransaction & { workspaceId: number } = {
      ...existing,
      amountPiasters: body.amountPiasters,
      txDateCairo: (body.txDateCairo || existing.txDateCairo).slice(0, 32),
      channel: body.channel,
      senderName: (body.senderName || '').trim().slice(0, 120),
      senderPhone: (body.senderPhone || '').trim().slice(0, 64),
      walletId: body.walletId,
      walletName: String(walletData.name || '').slice(0, 120),
      limitWalletNumber:
        body.limitWalletNumber !== undefined
          ? cleanWalletNumberInput(body.limitWalletNumber)
          : cleanWalletNumberInput(existing.limitWalletNumber),
      referenceNumber: (body.referenceNumber || '').trim().slice(0, 120),
      notes: (body.notes || '').trim().slice(0, 1000),
      profitMethod: profitInfo.profitMethod,
      profitPercentThousandths: profitInfo.profitPercentThousandths,
      profitFixedPiasters: profitInfo.profitFixedPiasters,
      rawProfitDisplay: profitInfo.rawProfitDisplay,
      profitFormulaText: profitInfo.profitFormulaText,
      profitPiasters: profitInfo.profitPiasters,
      bankFeePiasters,
      noProfitReason: profitInfo.noProfitReason,
    };

    try {
      await setDoc(txRef, updated);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'incoming.edit_pending',
        targetType: 'incoming_transaction',
        targetRef: existing.txCode,
        before: { amountPiasters: existing.amountPiasters, profitPiasters: existing.profitPiasters },
        after: { amountPiasters: updated.amountPiasters, profitPiasters: updated.profitPiasters },
      });
      return { transaction: updated };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/incomingTransactions/${id}`);
    }
  },

  async approveIncoming(requestedWsId: number | null, id: number): Promise<{ transaction: IncomingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.incoming.approve']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const [rawWallets, inc, out, adj, cols, savMovs] = await Promise.all([
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
      fetchRawSavingsMovements(wsId).catch(() => [] as SavingsMovement[]),
    ]);
    const existing = inc.find((t) => t.id === id);
    if (!existing) throw new BusinessError('العملية غير موجودة', 404);
    if (existing.status === 'approved') throw new BusinessError('العملية معتمدة بالفعل');

    const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const wallet = wallets.find((w) => w.id === existing.walletId);
    const summaryBefore = computeSummaryFromData(wallets, inc, out, adj, cols, savMovs);
    const walletBefore = wallet ? wallet.bookBalancePiasters : 0;
    const walletAfter = walletBefore + existing.amountPiasters;
    const cumIncBefore = summaryBefore.totalIncomingPiasters;
    const cumIncAfter = cumIncBefore + existing.amountPiasters;
    const cumProfBefore = summaryBefore.totalProfitDuePiasters;
    const cumProfAfter = cumProfBefore + existing.profitPiasters;
    const nowInfo = getCairoNow();
    const nowCairo = nowInfo.cairoDisplay;
    const approveYear = nowInfo.cairoDate.slice(0, 4);
    const origTxDateCairo = String(existing.txDateCairo || '');
    const origYear = origTxDateCairo.slice(0, 4);
    const isPriorYearRollover =
      /^\d{4}$/.test(origYear) && /^\d{4}$/.test(approveYear) && origYear < approveYear;

    const effectiveTxDateCairo = isPriorYearRollover ? nowCairo : origTxDateCairo;
    let effectiveNotes = String(existing.notes || '');
    if (isPriorYearRollover) {
      const rolloverTag = `[مُرحَّل من انتظار ${origTxDateCairo} إلى خزنة ${approveYear}]`;
      if (!effectiveNotes.includes(rolloverTag)) {
        const joined = effectiveNotes.trim()
          ? `${effectiveNotes.trim()}\n${rolloverTag}`
          : rolloverTag;
        effectiveNotes = joined.slice(0, 1000);
      }
    }

    const updated: IncomingTransaction & { workspaceId: number } = {
      ...(existing as any),
      workspaceId: wsId,
      status: 'approved',
      txDateCairo: effectiveTxDateCairo,
      notes: effectiveNotes,
      walletBalanceBeforePiasters: walletBefore,
      walletBalanceAfterPiasters: walletAfter,
      cumulativeIncomingBeforePiasters: cumIncBefore,
      cumulativeIncomingAfterPiasters: cumIncAfter,
      cumulativeProfitBeforePiasters: cumProfBefore,
      cumulativeProfitAfterPiasters: cumProfAfter,
      approvedByUserId: actor.id,
      approvedByUsername: actor.username,
      approvedAtCairo: nowCairo,
    };

    try {
      await setDoc(doc(db, 'workspaces', wsKey, 'incomingTransactions', String(id)), updated);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'incoming.approve',
        targetType: 'incoming_transaction',
        targetRef: existing.txCode,
        before: { status: 'pending', ...(isPriorYearRollover ? { txDateCairo: origTxDateCairo } : {}) },
        after: {
          status: 'approved',
          walletBalanceAfterPiasters: walletAfter,
          ...(isPriorYearRollover
            ? {
                originalTxDateCairo: origTxDateCairo,
                txDateCairo: effectiveTxDateCairo,
                rolledToYear: approveYear,
              }
            : {}),
        },
      });
      await applyAutoSavingsForApprovedIncoming(actor, wsId, updated);
      return { transaction: updated };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/incomingTransactions/${id}`);
    }
  },

  async getIncomingSavingsStatus(
    requestedWsId: number | null,
    id: number
  ): Promise<{
    movements: Array<{ id: number; boxName: string; amountPiasters: number; movementDateCairo: string }>;
  }> {
    const actor = await getCurrentActorDoc();
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const movs = await fetchRawSavingsMovements(wsId);
    const linked = movs
      .filter((m) => m.linkedIncomingTxId === id && m.type === 'deposit' && m.entryKind === 'auto_deposit')
      .map((m) => ({
        id: m.id,
        boxName: m.boxName,
        amountPiasters: m.amountPiasters,
        movementDateCairo: m.movementDateCairo,
      }));
    return { movements: linked };
  },

  async distributeIncomingProfitToSavings(
    requestedWsId: number | null,
    id: number
  ): Promise<{
    createdCount: number;
    movements: Array<{ id: number; boxName: string; amountPiasters: number; movementDateCairo: string }>;
    message: string;
  }> {
    const actor = await getCurrentActorDoc();
    if (!actor.isSuperAdmin && !actor.isBranchOwner) {
      assertPerm(actor, ['op.incoming.approve', 'op.profit.collect', 'fin.tx.correct']);
    }
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const snap = await getDoc(doc(db, 'workspaces', wsKey, 'incomingTransactions', String(id)));
    if (!snap.exists()) throw new BusinessError('العملية غير موجودة', 404);
    const txDoc = snap.data() as IncomingTransaction;
    if (txDoc.status !== 'approved' || txDoc.entryKind !== 'normal') {
      throw new BusinessError('يمكن توزيع الأرباح للعمليات الواردة المعتمدة العادية فقط');
    }
    if (txDoc.hasReversal) {
      throw new BusinessError('هذه العملية معكوسة ولا يمكن توزيع أرباحها');
    }
    if (txDoc.profitPiasters <= 0) {
      throw new BusinessError('لا يوجد ربح مسجل لهذه العملية لتوزيعه');
    }

    const createdCount = await applyAutoSavingsForApprovedIncoming(actor, wsId, txDoc);
    const movs = await fetchRawSavingsMovements(wsId);
    const linked = movs
      .filter((m) => m.linkedIncomingTxId === id && m.type === 'deposit' && m.entryKind === 'auto_deposit')
      .map((m) => ({
        id: m.id,
        boxName: m.boxName,
        amountPiasters: m.amountPiasters,
        movementDateCairo: m.movementDateCairo,
      }));

    if (createdCount > 0) {
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'savings.retroactive.apply',
        targetType: 'incoming_transaction',
        targetRef: txDoc.txCode,
        after: {
          createdCount,
          profitPiasters: txDoc.profitPiasters,
          distributedTotalPiasters: linked.reduce((a, m) => a + m.amountPiasters, 0),
        },
      });
    }

    const message =
      createdCount > 0
        ? `تم توزيع نسبة الربح وإضافة ${createdCount} حركة توفير بنجاح (والباقي مضاف لربح الموقع).`
        : linked.length > 0
        ? 'تم توزيع نسبة هذا الوارد بالفعل ولا حاجة لإعادة التوزيع.'
        : 'لم يتم العثور على صناديق توفير نشطة باسم «ثريا» أو «نبيل» — يرجى التأكد من تفعيل الصندوقين في قسم التوفير.';

    return { createdCount, movements: linked, message };
  },

  async deleteIncomingPending(requestedWsId: number | null, id: number): Promise<{ deletedId: number }> {
    const actor = await getCurrentActorDoc();
    if (!actor.isSuperAdmin) {
      assertPerm(actor, ['op.incoming.edit_pending', 'op.incoming.approve']);
    }
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const txRef = doc(db, 'workspaces', wsKey, 'incomingTransactions', String(id));
    const snap = await getDoc(txRef);
    if (!snap.exists()) throw new BusinessError('العملية غير موجودة', 404);
    const existing = snap.data() as any;
    if (existing.status !== 'pending') {
      throw new BusinessError('لا يمكن حذف عملية بعد اعتمادها؛ استخدم القيد العكسي للتصحيح');
    }

    try {
      await deleteDoc(txRef);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'incoming.delete_pending',
        targetType: 'incoming_transaction',
        targetRef: existing.txCode,
        before: {
          amountPiasters: existing.amountPiasters,
          profitPiasters: existing.profitPiasters,
          txDateCairo: existing.txDateCairo,
          senderName: existing.senderName,
          walletName: existing.walletName,
          status: existing.status,
        },
      });
      return { deletedId: id };
    } catch (err) {
      throwWrapped(err, OperationType.DELETE, `workspaces/${wsKey}/incomingTransactions/${id}`);
    }
  },

  async deleteIncomingApproved(
    requestedWsId: number | null,
    id: number,
    reason?: string
  ): Promise<{ deletedId: number }> {
    const actor = await getCurrentActorDoc();
    if (!actor.isSuperAdmin) {
      throw new BusinessError('الحذف النهائي للعمليات المعتمدة متاح للمدير العام فقط', 403);
    }
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const txRef = doc(db, 'workspaces', wsKey, 'incomingTransactions', String(id));
    const snap = await getDoc(txRef);
    if (!snap.exists()) throw new BusinessError('العملية غير موجودة', 404);
    const existing = snap.data() as IncomingTransaction;
    if (existing.hasReversal) {
      throw new BusinessError('لا يمكن حذف عملية لها قيد عكسي مرتبط');
    }
    const cleanReason =
      (reason || '').trim().slice(0, 300) || 'تم الحذف النهائي بواسطة المدير العام (إدخال بالخطأ)';

    try {
      await deleteDoc(txRef);
      try {
        await reverseLinkedSavingsForIncoming(actor, wsId, existing, cleanReason);
      } catch {
        // Ignore if no linked legacy savings movement exists
      }
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'incoming.delete_approved',
        targetType: 'incoming_transaction',
        targetRef: existing.txCode,
        before: {
          amountPiasters: existing.amountPiasters,
          profitPiasters: existing.profitPiasters,
          bankFeePiasters: Number(existing.bankFeePiasters || 0),
          txDateCairo: existing.txDateCairo,
          senderName: existing.senderName,
          walletName: existing.walletName,
          limitWalletNumber: existing.limitWalletNumber || '',
          status: existing.status,
          entryKind: existing.entryKind,
        },
        reason: cleanReason,
      });
      return { deletedId: id };
    } catch (err) {
      throwWrapped(err, OperationType.DELETE, `workspaces/${wsKey}/incomingTransactions/${id}`);
    }
  },

  async editIncomingProfit(
    requestedWsId: number | null,
    id: number,
    body: {
      profitMethod: ProfitMethod;
      profitPercentThousandths?: number | null;
      profitFixedPiasters?: number | null;
      noProfitReason?: string | null;
      reason: string;
    }
  ): Promise<{ transaction: IncomingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.profit.edit_method']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const reason = (body.reason || '').trim();
    if (!reason) throw new BusinessError('يجب إدخال سبب تعديل طريقة الربح لتوثيقه في سجل التدقيق');

    const txRef = doc(db, 'workspaces', wsKey, 'incomingTransactions', String(id));
    const snap = await getDoc(txRef);
    if (!snap.exists()) throw new BusinessError('العملية غير موجودة', 404);
    const existing = snap.data() as any;
    if (existing.entryKind !== 'normal' || existing.hasReversal) {
      throw new BusinessError('لا يمكن تعديل ربح عملية معكوسة');
    }

    const profitInfo = computeProfitDetails({
      amountPiasters: existing.amountPiasters,
      profitMethod: body.profitMethod,
      profitPercentThousandths: body.profitPercentThousandths,
      profitFixedPiasters: body.profitFixedPiasters,
      noProfitReason: body.noProfitReason,
    });

    try {
      await updateDoc(txRef, {
        profitMethod: profitInfo.profitMethod,
        profitPercentThousandths: profitInfo.profitPercentThousandths,
        profitFixedPiasters: profitInfo.profitFixedPiasters,
        rawProfitDisplay: profitInfo.rawProfitDisplay,
        profitFormulaText: profitInfo.profitFormulaText,
        profitPiasters: profitInfo.profitPiasters,
        noProfitReason: profitInfo.noProfitReason,
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'incoming.edit_profit_post_approval',
        targetType: 'incoming_transaction',
        targetRef: existing.txCode,
        before: { profitMethod: existing.profitMethod, profitPiasters: existing.profitPiasters },
        after: { profitMethod: profitInfo.profitMethod, profitPiasters: profitInfo.profitPiasters },
        reason,
      });
      await syncLinkedSavingsForEditedIncoming(
        wsId,
        id,
        profitInfo.profitPiasters,
        Number(existing.bankFeePiasters || 0)
      );
      return {
        transaction: {
          ...existing,
          bankFeePiasters: Number(existing.bankFeePiasters || 0),
          ...profitInfo,
        },
      };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/incomingTransactions/${id}`);
    }
  },

  async updateIncomingLimitWallet(
    requestedWsId: number | null,
    id: number,
    body: { limitWalletNumber: string; channel?: TransferChannel }
  ): Promise<{ transaction: IncomingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.incoming.create', 'op.incoming.approve', 'fin.tx.correct']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const txRef = doc(db, 'workspaces', wsKey, 'incomingTransactions', String(id));
    const snap = await getDoc(txRef);
    if (!snap.exists()) throw new BusinessError('عملية الوارد غير موجودة', 404);
    const raw = snap.data() as any;
    const existing: IncomingTransaction = {
      ...raw,
      entryKind: raw.entryKind === 'reversal' ? 'reversal' : 'normal',
      hasReversal: Boolean(raw.hasReversal),
      bankFeePiasters: Number(raw.bankFeePiasters || 0),
      limitWalletNumber: String(raw.limitWalletNumber || ''),
    };
    if (existing.entryKind !== 'normal' || existing.hasReversal) {
      throw new BusinessError('لا يمكن تعديل رقم المحفظة لعملية معكوسة أو قيد عكسي');
    }
    if (
      existing.status === 'approved' &&
      !userHasPermission(actor, 'op.incoming.approve') &&
      !userHasPermission(actor, 'fin.tx.correct')
    ) {
      throw new BusinessError('ليس لديك صلاحية تعديل رقم المحفظة لعملية معتمدة', 403);
    }

    const nextWalletNumber = cleanWalletNumberInput(body.limitWalletNumber);
    const nextChannel: TransferChannel = body.channel ?? existing.channel;
    if (!VALID_CHANNELS.includes(nextChannel)) {
      throw new BusinessError('وسيلة الاستلام غير صالحة');
    }

    const oldWalletNumber = String(existing.limitWalletNumber || '');
    const patch: Record<string, any> = {};
    if (nextWalletNumber !== oldWalletNumber) patch.limitWalletNumber = nextWalletNumber;
    if (nextChannel !== existing.channel) patch.channel = nextChannel;
    if (Object.keys(patch).length === 0) {
      return { transaction: existing };
    }

    try {
      await updateDoc(txRef, patch);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'incoming.update_limit_wallet',
        targetType: 'incoming_transaction',
        targetRef: existing.txCode,
        before: { limitWalletNumber: oldWalletNumber, channel: existing.channel },
        after: { limitWalletNumber: nextWalletNumber, channel: nextChannel },
        reason: 'تحديث رقم المحفظة أو الوسيلة لإحصائيات الحدود',
      });
      return {
        transaction: {
          ...existing,
          limitWalletNumber: nextWalletNumber,
          channel: nextChannel,
        },
      };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/incomingTransactions/${id}`);
    }
  },

  async reverseIncoming(
    requestedWsId: number | null,
    id: number,
    reason: string
  ): Promise<{ transaction: IncomingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.reversal.create']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const cleanReason = (reason || '').trim().slice(0, 300);
    if (!cleanReason) throw new BusinessError('يجب كتابة سبب القيد العكسي لتوثيقه في سجل التدقيق');

    const [rawWallets, inc, out, adj, cols, savMovs] = await Promise.all([
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
      fetchRawSavingsMovements(wsId).catch(() => [] as SavingsMovement[]),
    ]);
    const orig = inc.find((t) => t.id === id);
    if (!orig) throw new BusinessError('العملية الأصلية غير موجودة', 404);
    if (orig.entryKind === 'reversal') throw new BusinessError('لا يمكن عكس قيد عكسي');
    if (orig.hasReversal) throw new BusinessError('تم إنشاء قيد عكسي لهذه العملية مسبقاً');
    if (orig.status !== 'approved') throw new BusinessError('القيد العكسي يطبق فقط على العمليات المعتمدة');

    const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const wallet = wallets.find((w) => w.id === orig.walletId);
    const summaryBefore = computeSummaryFromData(wallets, inc, out, adj, cols, savMovs);
    const toCleanInt = (v: unknown): number => {
      const n = Math.round(Number(v) || 0);
      return n === 0 ? 0 : n;
    };
    const revAmount = toCleanInt(-toCleanInt(orig.amountPiasters));
    const revProfit = toCleanInt(-toCleanInt(orig.profitPiasters));
    const revBankFee = toCleanInt(-toCleanInt(orig.bankFeePiasters));
    const walletBefore = toCleanInt(wallet ? wallet.bookBalancePiasters : 0);
    const walletAfter = toCleanInt(walletBefore + revAmount);
    const nowCairo = getCairoNow().cairoDisplay;
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextIncomingId || 1);
        const revTx: IncomingTransaction & { workspaceId: number } = {
          id: nextId,
          workspaceId: wsId,
          txCode: `REV-${orig.txCode}`,
          entryKind: 'reversal',
          reversedTxId: orig.id,
          reversalReason: cleanReason,
          hasReversal: false,
          amountPiasters: revAmount,
          txDateCairo: nowCairo,
          channel: orig.channel,
          senderName: orig.senderName,
          senderPhone: orig.senderPhone,
          walletId: orig.walletId,
          walletName: orig.walletName,
          limitWalletNumber: cleanWalletNumberInput(orig.limitWalletNumber),
          referenceNumber: orig.referenceNumber,
          attachmentData: null,
          notes: `قيد عكسي للعملية ${orig.txCode} — ${cleanReason}`.slice(0, 1000),
          profitMethod: orig.profitMethod,
          profitPercentThousandths:
            orig.profitPercentThousandths === null ? null : toCleanInt(orig.profitPercentThousandths),
          profitFixedPiasters: revProfit,
          rawProfitDisplay: null,
          profitFormulaText: `عكس ربح العملية ${orig.txCode}: ${(revProfit / 100).toLocaleString('en-US')} ج.م`,
          profitPiasters: revProfit,
          bankFeePiasters: revBankFee,
          noProfitReason: cleanReason,
          status: 'approved',
          walletBalanceBeforePiasters: walletBefore,
          walletBalanceAfterPiasters: walletAfter,
          cumulativeIncomingBeforePiasters: toCleanInt(summaryBefore.totalIncomingPiasters),
          cumulativeIncomingAfterPiasters: toCleanInt(summaryBefore.totalIncomingPiasters + revAmount),
          cumulativeProfitBeforePiasters: toCleanInt(summaryBefore.totalProfitDuePiasters),
          cumulativeProfitAfterPiasters: toCleanInt(summaryBefore.totalProfitDuePiasters + revProfit),
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
          approvedByUserId: actor.id,
          approvedByUsername: actor.username,
          approvedAtCairo: nowCairo,
        };
        tx.update(doc(db, 'workspaces', wsKey, 'incomingTransactions', String(orig.id)), { hasReversal: true });
        tx.set(doc(db, 'workspaces', wsKey, 'incomingTransactions', String(nextId)), revTx);
        tx.update(wsRef, { nextIncomingId: nextId + 1 });
        return revTx;
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'incoming.reverse',
        targetType: 'incoming_transaction',
        targetRef: orig.txCode,
        after: { reversalCode: created.txCode, amountPiasters: revAmount, profitPiasters: revProfit },
        reason: cleanReason,
      });
      await reverseLinkedSavingsForIncoming(actor, wsId, orig, cleanReason);
      return { transaction: created };
    } catch (err) {
      throwWrapped(err, OperationType.WRITE, `workspaces/${wsKey}/incomingTransactions`);
    }
  },

  async listOutgoing(requestedWsId: number | null): Promise<{ transactions: OutgoingTransaction[] }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['view.outgoing', 'view.reports', 'view.monthly_stats', 'view.magdy_statement']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const rows = await fetchRawOutgoing(wsId);
    rows.sort((a, b) => (b.txDateCairo !== a.txDateCairo ? b.txDateCairo.localeCompare(a.txDateCairo) : b.id - a.id));
    return { transactions: rows };
  },

  async createOutgoing(
    requestedWsId: number | null,
    body: {
      idempotencyKey?: string;
      amountPiasters: number;
      bankFeePiasters?: number;
      bankFeeSource?: 'balance' | 'profit';
      txDateCairo?: string;
      recipientName: string;
      recipientPhone?: string;
      channel: TransferChannel;
      walletId: number;
      limitWalletNumber?: string;
      referenceNumber?: string;
      attachmentData?: string | null;
      notes?: string;
      approveImmediately: boolean;
    }
  ): Promise<{ transaction: OutgoingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.outgoing.create']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    return runWithIdempotency(
      body.idempotencyKey ? `out:${wsId}:${body.idempotencyKey}` : undefined,
      async () => {
    if (!Number.isInteger(body.amountPiasters) || body.amountPiasters <= 0) {
      throw new BusinessError('مبلغ التحويل الصادر يجب أن يكون أكبر من صفر');
    }
    const bankFeePiasters = body.bankFeePiasters === undefined ? 0 : Math.round(Number(body.bankFeePiasters));
    if (!Number.isInteger(bankFeePiasters) || bankFeePiasters < 0) {
      throw new BusinessError('عمولة البنك يجب أن تكون رقماً صحيحاً أكبر من أو يساوي صفر');
    }
    // Unified bank fee policy: all outgoing bank fees are stored as 'balance'
    const bankFeeSource: 'balance' | 'profit' = 'balance';
    const recipientName = (body.recipientName || '').trim().slice(0, 120);
    if (!recipientName) throw new BusinessError('اسم المستلم مطلوب');
    if (!VALID_CHANNELS.includes(body.channel)) throw new BusinessError('وسيلة التحويل غير صالحة');

    const attachment = validateAttachmentData(body.attachmentData);
    if (attachment && !userHasPermission(actor, 'op.attachments.upload')) {
      throw new BusinessError('ليس لديك صلاحية رفع الإيصالات والمرفقات', 403);
    }

    const [settings, rawWallets, inc, out, adj, cols] = await Promise.all([
      fetchGlobalSettings(),
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
    ]);
    const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const wallet = wallets.find((w) => w.id === body.walletId);
    if (!wallet || !wallet.isActive) {
      throw new BusinessError('المحفظة أو الحساب المصدر غير متاح');
    }
    const totalDeduction = body.amountPiasters + bankFeePiasters;
    if (totalDeduction > wallet.bookBalancePiasters) {
      const neededLabel =
        bankFeePiasters > 0
          ? `إجمالي المطلوب خصمه (${(body.amountPiasters / 100).toLocaleString('en-US')} + عمولة البنك ${(bankFeePiasters / 100).toLocaleString('en-US')} = ${(totalDeduction / 100).toLocaleString('en-US')} ج.م)`
          : `المبلغ المطلوب (${(body.amountPiasters / 100).toLocaleString('en-US')} ج.م)`;
      throw new BusinessError(
        `رصيد الحساب "${wallet.name}" غير كافٍ. ${neededLabel} يتجاوز الرصيد المتاح حالياً (${(wallet.bookBalancePiasters / 100).toLocaleString('en-US')} ج.م)`
      );
    }

    const wantsImmediateApprove = Boolean(body.approveImmediately);
    const canApproveDirectly =
      wantsImmediateApprove &&
      (!settings.dualApprovalEnabled || userHasPermission(actor, 'op.outgoing.approve'));
    const status = canApproveDirectly ? 'approved' : 'pending';
    const summaryBefore = computeSummaryFromData(wallets, inc, out, adj, cols);

    const walletBefore = status === 'approved' ? wallet.bookBalancePiasters : null;
    const walletAfter = status === 'approved' && walletBefore !== null ? walletBefore - totalDeduction : null;
    const totalBefore = status === 'approved' ? summaryBefore.availableBookBalancePiasters : null;
    const totalAfter = status === 'approved' && totalBefore !== null ? totalBefore - totalDeduction : null;
    const nowCairo = getCairoNow().cairoDisplay;
    const txDateCairo = (body.txDateCairo || nowCairo).slice(0, 32);
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextOutgoingId || 1);
        const docData: OutgoingTransaction & { workspaceId: number } = {
          id: nextId,
          workspaceId: wsId,
          txCode: padCode('OUT', nextId),
          entryKind: 'normal',
          reversedTxId: null,
          reversalReason: null,
          hasReversal: false,
          amountPiasters: body.amountPiasters,
          bankFeePiasters,
          bankFeeSource,
          txDateCairo,
          recipientName,
          recipientPhone: (body.recipientPhone || '').trim().slice(0, 64),
          channel: body.channel,
          walletId: wallet.id,
          walletName: wallet.name.slice(0, 120),
          limitWalletNumber: cleanWalletNumberInput(body.limitWalletNumber),
          referenceNumber: (body.referenceNumber || '').trim().slice(0, 120),
          attachmentData: attachment,
          notes: (body.notes || '').trim().slice(0, 1000),
          status,
          walletBalanceBeforePiasters: walletBefore,
          walletBalanceAfterPiasters: walletAfter,
          totalBalanceBeforePiasters: totalBefore,
          totalBalanceAfterPiasters: totalAfter,
          cumulativeIncomingAtTxPiasters: status === 'approved' ? summaryBefore.totalIncomingPiasters : null,
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
          approvedByUserId: status === 'approved' ? actor.id : null,
          approvedByUsername: status === 'approved' ? actor.username : null,
          approvedAtCairo: status === 'approved' ? nowCairo : null,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'outgoingTransactions', String(nextId)), docData);
        tx.update(wsRef, { nextOutgoingId: nextId + 1 });
        return docData;
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: status === 'approved' ? 'outgoing.create_approved' : 'outgoing.create_pending',
        targetType: 'outgoing_transaction',
        targetRef: created.txCode,
        after: {
          amountPiasters: created.amountPiasters,
          bankFeePiasters: created.bankFeePiasters,
          bankFeeSource: created.bankFeeSource,
          recipientName,
          walletId: wallet.id,
          status,
        },
      });
      if (status === 'approved') {
        await applyAutoSavingsForApprovedOutgoing(actor, wsId, created);
      }
      return { transaction: created };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/outgoingTransactions`);
    }
      }
    );
  },

  async approveOutgoing(requestedWsId: number | null, id: number): Promise<{ transaction: OutgoingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.outgoing.approve']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const [rawWallets, inc, out, adj, cols] = await Promise.all([
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
    ]);
    const existing = out.find((t) => t.id === id);
    if (!existing) throw new BusinessError('التحويل غير موجود', 404);
    if (existing.status === 'approved') throw new BusinessError('التحويل معتمد بالفعل');

    const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const wallet = wallets.find((w) => w.id === existing.walletId);
    const walletBefore = wallet ? wallet.bookBalancePiasters : 0;
    const bankFee = Number(existing.bankFeePiasters || 0);
    const totalDeduction = existing.amountPiasters + bankFee;
    if (totalDeduction > walletBefore) {
      const neededLabel =
        bankFee > 0
          ? `المبلغ + عمولة البنك (${(totalDeduction / 100).toLocaleString('en-US')} ج.م)`
          : `المبلغ المطلوب (${(existing.amountPiasters / 100).toLocaleString('en-US')} ج.م)`;
      throw new BusinessError(
        `لا يمكن اعتماد التحويل؛ الرصيد المتاح في المحفظة (${(walletBefore / 100).toLocaleString('en-US')} ج.م) أقل من ${neededLabel}`
      );
    }
    const summaryBefore = computeSummaryFromData(wallets, inc, out, adj, cols);
    const walletAfter = walletBefore - totalDeduction;
    const totalBefore = summaryBefore.availableBookBalancePiasters;
    const totalAfter = totalBefore - totalDeduction;
    const nowCairo = getCairoNow().cairoDisplay;

    const updated: OutgoingTransaction & { workspaceId: number } = {
      ...(existing as any),
      workspaceId: wsId,
      bankFeePiasters: bankFee,
      bankFeeSource: 'balance',
      status: 'approved',
      walletBalanceBeforePiasters: walletBefore,
      walletBalanceAfterPiasters: walletAfter,
      totalBalanceBeforePiasters: totalBefore,
      totalBalanceAfterPiasters: totalAfter,
      cumulativeIncomingAtTxPiasters: summaryBefore.totalIncomingPiasters,
      approvedByUserId: actor.id,
      approvedByUsername: actor.username,
      approvedAtCairo: nowCairo,
    };

    try {
      await setDoc(doc(db, 'workspaces', wsKey, 'outgoingTransactions', String(id)), updated);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'outgoing.approve',
        targetType: 'outgoing_transaction',
        targetRef: existing.txCode,
        before: { status: 'pending' },
        after: { status: 'approved', bankFeePiasters: bankFee, walletBalanceAfterPiasters: walletAfter },
      });
      await applyAutoSavingsForApprovedOutgoing(actor, wsId, updated);
      return { transaction: updated };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/outgoingTransactions/${id}`);
    }
  },

  async editOutgoingBankFee(
    requestedWsId: number | null,
    id: number,
    body: {
      bankFeePiasters: number;
      bankFeeSource: 'balance' | 'profit';
      reason?: string;
    }
  ): Promise<{ transaction: OutgoingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.outgoing.create', 'op.outgoing.approve', 'fin.tx.correct']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    const newBankFee = Math.round(Number(body.bankFeePiasters));
    if (!Number.isInteger(newBankFee) || newBankFee < 0) {
      throw new BusinessError('عمولة البنك يجب أن تكون رقماً صحيحاً أكبر من أو يساوي صفر');
    }
    // Unified bank fee policy: all outgoing bank fees are stored as 'balance'
    const newSource: 'balance' | 'profit' = 'balance';
    const cleanReason = (body.reason || '').trim().slice(0, 300) || 'تعديل عمولة البنك وجهة الخصم';

    const [rawWallets, inc, out, adj, cols] = await Promise.all([
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
    ]);
    const existing = out.find((t) => t.id === id);
    if (!existing) throw new BusinessError('التحويل الصادر غير موجود', 404);
    if (existing.entryKind !== 'normal' || existing.hasReversal) {
      throw new BusinessError('لا يمكن تعديل عمولة البنك لتحويل معكوس أو قيد عكسي');
    }
    if (
      existing.status === 'approved' &&
      !userHasPermission(actor, 'op.outgoing.approve') &&
      !userHasPermission(actor, 'fin.tx.correct')
    ) {
      throw new BusinessError('ليس لديك صلاحية تعديل عمولة البنك لتحويل معتمد', 403);
    }

    const oldBankFee = Number(existing.bankFeePiasters || 0);
    const oldSource: 'balance' | 'profit' = existing.bankFeeSource === 'profit' ? 'profit' : 'balance';
    if (oldBankFee === newBankFee && oldSource === newSource) {
      return { transaction: existing };
    }
    const feeDelta = newBankFee - oldBankFee;

    if (existing.status === 'approved' && feeDelta > 0) {
      const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
      const wallet = wallets.find((w) => w.id === existing.walletId);
      const currentBook = wallet ? wallet.bookBalancePiasters : 0;
      if (feeDelta > currentBook) {
        throw new BusinessError(
          `رصيد الحساب "${existing.walletName}" (${(currentBook / 100).toLocaleString('en-US')} ج.م) لا يكفي لزيادة عمولة البنك بمقدار ${(feeDelta / 100).toLocaleString('en-US')} ج.م`
        );
      }
    }

    const patch: Record<string, any> = {
      bankFeePiasters: newBankFee,
      bankFeeSource: newSource,
    };
    if (existing.status === 'approved') {
      if (typeof existing.walletBalanceBeforePiasters === 'number' && Number.isFinite(existing.walletBalanceBeforePiasters)) {
        patch.walletBalanceAfterPiasters = existing.walletBalanceBeforePiasters - (existing.amountPiasters + newBankFee);
      }
      if (typeof existing.totalBalanceBeforePiasters === 'number' && Number.isFinite(existing.totalBalanceBeforePiasters)) {
        patch.totalBalanceAfterPiasters = existing.totalBalanceBeforePiasters - (existing.amountPiasters + newBankFee);
      }
    }

    try {
      await updateDoc(doc(db, 'workspaces', wsKey, 'outgoingTransactions', String(id)), patch);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'outgoing.edit_bank_fee',
        targetType: 'outgoing_transaction',
        targetRef: existing.txCode,
        before: { bankFeePiasters: oldBankFee, bankFeeSource: oldSource },
        after: { bankFeePiasters: newBankFee, bankFeeSource: newSource },
        reason: cleanReason,
      });
      const updatedTx: OutgoingTransaction = {
        ...existing,
        ...patch,
        bankFeePiasters: newBankFee,
        bankFeeSource: newSource,
      };
      if (updatedTx.status === 'approved' && updatedTx.entryKind === 'normal') {
        await syncLinkedSavingsForEditedOutgoing(wsId, updatedTx);
      }
      return { transaction: updatedTx };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/outgoingTransactions/${id}`);
    }
  },

  async updateOutgoingLimitWallet(
    requestedWsId: number | null,
    id: number,
    body: { limitWalletNumber: string; channel?: TransferChannel }
  ): Promise<{ transaction: OutgoingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.outgoing.create', 'op.outgoing.approve', 'fin.tx.correct']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const txRef = doc(db, 'workspaces', wsKey, 'outgoingTransactions', String(id));
    const snap = await getDoc(txRef);
    if (!snap.exists()) throw new BusinessError('التحويل الصادر غير موجود', 404);
    const raw = snap.data() as any;
    const existing: OutgoingTransaction = {
      ...raw,
      entryKind: raw.entryKind === 'reversal' ? 'reversal' : 'normal',
      hasReversal: Boolean(raw.hasReversal),
      bankFeePiasters: Number(raw.bankFeePiasters || 0),
      bankFeeSource: raw.bankFeeSource === 'profit' ? 'profit' : 'balance',
      limitWalletNumber: String(raw.limitWalletNumber || ''),
    };
    if (existing.entryKind !== 'normal' || existing.hasReversal) {
      throw new BusinessError('لا يمكن تعديل رقم المحفظة لتحويل معكوس أو قيد عكسي');
    }
    if (
      existing.status === 'approved' &&
      !userHasPermission(actor, 'op.outgoing.approve') &&
      !userHasPermission(actor, 'fin.tx.correct')
    ) {
      throw new BusinessError('ليس لديك صلاحية تعديل رقم المحفظة لتحويل معتمد', 403);
    }

    const nextWalletNumber = cleanWalletNumberInput(body.limitWalletNumber);
    const nextChannel: TransferChannel = body.channel ?? existing.channel;
    if (!VALID_CHANNELS.includes(nextChannel)) {
      throw new BusinessError('وسيلة التحويل غير صالحة');
    }

    const oldWalletNumber = String(existing.limitWalletNumber || '');
    const patch: Record<string, any> = {};
    if (nextWalletNumber !== oldWalletNumber) patch.limitWalletNumber = nextWalletNumber;
    if (nextChannel !== existing.channel) patch.channel = nextChannel;
    if (Object.keys(patch).length === 0) {
      return { transaction: existing };
    }

    try {
      await updateDoc(txRef, patch);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'outgoing.update_limit_wallet',
        targetType: 'outgoing_transaction',
        targetRef: existing.txCode,
        before: { limitWalletNumber: oldWalletNumber, channel: existing.channel },
        after: { limitWalletNumber: nextWalletNumber, channel: nextChannel },
        reason: 'تحديث رقم المحفظة أو الوسيلة لإحصائيات الحدود',
      });
      return {
        transaction: {
          ...existing,
          limitWalletNumber: nextWalletNumber,
          channel: nextChannel,
        },
      };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/outgoingTransactions/${id}`);
    }
  },

  async reverseOutgoing(
    requestedWsId: number | null,
    id: number,
    reason: string
  ): Promise<{ transaction: OutgoingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.reversal.create']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const cleanReason = (reason || '').trim().slice(0, 300);
    if (!cleanReason) throw new BusinessError('يجب إدخال سبب القيد العكسي');

    const [rawWallets, inc, out, adj, cols] = await Promise.all([
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
    ]);
    const orig = out.find((t) => t.id === id);
    if (!orig) throw new BusinessError('التحويل الأصلي غير موجود', 404);
    if (orig.entryKind === 'reversal') throw new BusinessError('لا يمكن عكس قيد عكسي');
    if (orig.hasReversal) throw new BusinessError('تم عكس هذا التحويل مسبقاً');
    if (orig.status !== 'approved') throw new BusinessError('القيد العكسي يطبق فقط على التحويلات المعتمدة');

    const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const wallet = wallets.find((w) => w.id === orig.walletId);
    const summaryBefore = computeSummaryFromData(wallets, inc, out, adj, cols);
    const toCleanInt = (v: unknown): number => {
      const n = Math.round(Number(v) || 0);
      return n === 0 ? 0 : n;
    };
    const revAmount = toCleanInt(-toCleanInt(orig.amountPiasters));
    const revBankFee = toCleanInt(-toCleanInt(orig.bankFeePiasters));
    const revTotal = toCleanInt(revAmount + revBankFee);
    const walletBefore = toCleanInt(wallet ? wallet.bookBalancePiasters : 0);
    const walletAfter = toCleanInt(walletBefore - revTotal);
    const totalBefore = toCleanInt(summaryBefore.availableBookBalancePiasters);
    const totalAfter = toCleanInt(totalBefore - revTotal);
    const nowCairo = getCairoNow().cairoDisplay;
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextOutgoingId || 1);
        const revTx: OutgoingTransaction & { workspaceId: number } = {
          id: nextId,
          workspaceId: wsId,
          txCode: `REV-${orig.txCode}`,
          entryKind: 'reversal',
          reversedTxId: orig.id,
          reversalReason: cleanReason,
          hasReversal: false,
          amountPiasters: revAmount,
          bankFeePiasters: revBankFee,
          bankFeeSource: 'balance',
          txDateCairo: nowCairo,
          recipientName: orig.recipientName,
          recipientPhone: orig.recipientPhone,
          channel: orig.channel,
          walletId: orig.walletId,
          walletName: orig.walletName,
          limitWalletNumber: cleanWalletNumberInput(orig.limitWalletNumber),
          referenceNumber: orig.referenceNumber,
          attachmentData: null,
          notes: `قيد عكسي للتحويل ${orig.txCode} — ${cleanReason}`.slice(0, 1000),
          status: 'approved',
          walletBalanceBeforePiasters: walletBefore,
          walletBalanceAfterPiasters: walletAfter,
          totalBalanceBeforePiasters: totalBefore,
          totalBalanceAfterPiasters: totalAfter,
          cumulativeIncomingAtTxPiasters: toCleanInt(summaryBefore.totalIncomingPiasters),
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
          approvedByUserId: actor.id,
          approvedByUsername: actor.username,
          approvedAtCairo: nowCairo,
        };
        tx.update(doc(db, 'workspaces', wsKey, 'outgoingTransactions', String(orig.id)), { hasReversal: true });
        tx.set(doc(db, 'workspaces', wsKey, 'outgoingTransactions', String(nextId)), revTx);
        tx.update(wsRef, { nextOutgoingId: nextId + 1 });
        return revTx;
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'outgoing.reverse',
        targetType: 'outgoing_transaction',
        targetRef: orig.txCode,
        after: {
          reversalCode: created.txCode,
          amountPiasters: revAmount,
          bankFeePiasters: revBankFee,
          bankFeeSource: created.bankFeeSource,
        },
        reason: cleanReason,
      });
      await reverseLinkedSavingsForOutgoing(actor, wsId, orig, cleanReason);
      return { transaction: created };
    } catch (err) {
      throwWrapped(err, OperationType.WRITE, `workspaces/${wsKey}/outgoingTransactions`);
    }
  },

  async createInternalTransfer(
    requestedWsId: number | null,
    body: {
      idempotencyKey?: string;
      amountPiasters: number;
      bankFeePiasters?: number;
      txDateCairo?: string;
      toTxDateCairo?: string;
      fromWalletId: number;
      fromChannel: TransferChannel;
      fromWalletNumber?: string;
      toWalletId: number;
      toChannel: TransferChannel;
      toWalletNumber?: string;
      notes?: string;
    }
  ): Promise<{ refCode: string; outgoingTx: OutgoingTransaction; incomingTx: IncomingTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.outgoing.create']);
    assertPerm(actor, ['op.incoming.create']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    return runWithIdempotency(
      body.idempotencyKey ? `xfer:${wsId}:${body.idempotencyKey}` : undefined,
      async () => {
        if (!Number.isInteger(body.amountPiasters) || body.amountPiasters <= 0) {
          throw new BusinessError('مبلغ التحويل الداخلي يجب أن يكون أكبر من صفر');
        }
        const bankFeePiasters =
          body.bankFeePiasters === undefined ? 0 : Math.round(Number(body.bankFeePiasters));
        if (!Number.isInteger(bankFeePiasters) || bankFeePiasters < 0) {
          throw new BusinessError('عمولة البنك يجب أن تكون رقماً صحيحاً أكبر من أو يساوي صفر');
        }
        if (!VALID_CHANNELS.includes(body.fromChannel) || !VALID_CHANNELS.includes(body.toChannel)) {
          throw new BusinessError('وسيلة التحويل غير صالحة');
        }

        const [rawWallets, inc, out, adj, cols, savMovs] = await Promise.all([
          fetchRawWallets(wsId),
          fetchRawIncoming(wsId),
          fetchRawOutgoing(wsId),
          fetchRawAdjustments(wsId),
          fetchRawCollections(wsId),
          fetchRawSavingsMovements(wsId).catch(() => [] as SavingsMovement[]),
        ]);
        const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
        const fromWallet = wallets.find((w) => w.id === body.fromWalletId);
        const toWallet = wallets.find((w) => w.id === body.toWalletId);
        if (!fromWallet || !fromWallet.isActive) {
          throw new BusinessError('الحساب أو المحفظة المصدر غير متاحة');
        }
        if (!toWallet || !toWallet.isActive) {
          throw new BusinessError('الحساب أو المحفظة المستلمة غير متاحة');
        }

        const fromNumber = cleanWalletNumberInput(body.fromWalletNumber);
        const toNumber = cleanWalletNumberInput(body.toWalletNumber);
        const fromNorm = normalizeWalletNumberKey(fromNumber || fromWallet.accountIdentifier || '');
        const toNorm = normalizeWalletNumberKey(toNumber || toWallet.accountIdentifier || '');

        if (
          fromWallet.id === toWallet.id &&
          body.fromChannel === body.toChannel &&
          fromNorm === toNorm
        ) {
          throw new BusinessError('لا يمكن التحويل من نفس الحساب ونفس الرقم إلى نفسه. اختر حساباً أو رقماً مختلفاً.');
        }

        const totalDeduction = body.amountPiasters + bankFeePiasters;
        if (totalDeduction > fromWallet.bookBalancePiasters) {
          const neededLabel =
            bankFeePiasters > 0
              ? `إجمالي المطلوب خصمه (${(body.amountPiasters / 100).toLocaleString('en-US')} + عمولة البنك ${(bankFeePiasters / 100).toLocaleString('en-US')} = ${(totalDeduction / 100).toLocaleString('en-US')} ج.م)`
              : `المبلغ المطلوب (${(body.amountPiasters / 100).toLocaleString('en-US')} ج.م)`;
          throw new BusinessError(
            `رصيد الحساب "${fromWallet.name}" غير كافٍ. ${neededLabel} يتجاوز الرصيد المتاح حالياً (${(fromWallet.bookBalancePiasters / 100).toLocaleString('en-US')} ج.م)`
          );
        }

        const summaryBefore = computeSummaryFromData(wallets, inc, out, adj, cols, savMovs);
        const nowCairo = getCairoNow().cairoDisplay;
        const txDateCairo = ((body.txDateCairo || '').trim() || nowCairo).slice(0, 32);
        const toTxDateCairo = ((body.toTxDateCairo || '').trim() || txDateCairo).slice(0, 32);
        const userNotes = (body.notes || '').trim();

        const fromEffectiveNumber = fromNumber || (fromWallet.accountIdentifier || '').trim();
        const toEffectiveNumber = toNumber || (toWallet.accountIdentifier || '').trim();
        const fromLabel = formatTransferEndpointLabel({
          channel: body.fromChannel,
          walletName: fromWallet.name,
          limitWalletNumber: fromEffectiveNumber,
        });
        const toLabel = formatTransferEndpointLabel({
          channel: body.toChannel,
          walletName: toWallet.name,
          limitWalletNumber: toEffectiveNumber,
        });

        const outNotes = `${INTERNAL_TRANSFER_NOTE_PREFIX} إلى ${toLabel}${userNotes ? ` | ${userNotes}` : ''}`.slice(0, 1000);
        const inNotes = `${INTERNAL_TRANSFER_NOTE_PREFIX} من ${fromLabel}${userNotes ? ` | ${userNotes}` : ''}`.slice(0, 1000);
        const sameWallet = fromWallet.id === toWallet.id;

        const outWalletBefore = fromWallet.bookBalancePiasters;
        const outWalletAfter = outWalletBefore - totalDeduction;
        const inWalletBefore = sameWallet ? outWalletAfter : toWallet.bookBalancePiasters;
        const inWalletAfter = inWalletBefore + body.amountPiasters;

        const wsRef = doc(db, 'workspaces', wsKey);

        try {
          const result = await runTransaction(db, async (tx) => {
            const wsSnap = await tx.get(wsRef);
            if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
            const wsData = wsSnap.data() || {};
            const nextOutId = Number(wsData.nextOutgoingId || 1);
            const nextInId = Number(wsData.nextIncomingId || 1);
            const refCode = `${INTERNAL_TRANSFER_REF_PREFIX}${String(nextOutId).padStart(4, '0')}`;

            const outgoingTx: OutgoingTransaction & { workspaceId: number } = {
              id: nextOutId,
              workspaceId: wsId,
              txCode: padCode('OUT', nextOutId),
              entryKind: 'normal',
              reversedTxId: null,
              reversalReason: null,
              hasReversal: false,
              amountPiasters: body.amountPiasters,
              bankFeePiasters,
              bankFeeSource: 'balance',
              txDateCairo,
              recipientName: `تحويل داخلي ← ${toLabel}`.slice(0, 120),
              recipientPhone: toEffectiveNumber.slice(0, 64),
              channel: body.fromChannel,
              walletId: fromWallet.id,
              walletName: fromWallet.name.slice(0, 120),
              limitWalletNumber: fromEffectiveNumber.slice(0, 64),
              referenceNumber: refCode.slice(0, 120),
              attachmentData: null,
              notes: outNotes,
              status: 'approved',
              walletBalanceBeforePiasters: outWalletBefore,
              walletBalanceAfterPiasters: outWalletAfter,
              totalBalanceBeforePiasters: summaryBefore.availableBookBalancePiasters,
              totalBalanceAfterPiasters: summaryBefore.availableBookBalancePiasters - totalDeduction,
              cumulativeIncomingAtTxPiasters: summaryBefore.totalIncomingPiasters,
              createdByUserId: actor.id,
              createdByUsername: actor.username,
              createdAtCairo: nowCairo,
              approvedByUserId: actor.id,
              approvedByUsername: actor.username,
              approvedAtCairo: nowCairo,
            };

            const incomingTx: IncomingTransaction & { workspaceId: number } = {
              id: nextInId,
              workspaceId: wsId,
              txCode: padCode('INC', nextInId),
              entryKind: 'normal',
              reversedTxId: null,
              reversalReason: null,
              hasReversal: false,
              amountPiasters: body.amountPiasters,
              txDateCairo: toTxDateCairo,
              channel: body.toChannel,
              senderName: `تحويل داخلي من ${fromLabel}`.slice(0, 120),
              senderPhone: fromEffectiveNumber.slice(0, 64),
              walletId: toWallet.id,
              walletName: toWallet.name.slice(0, 120),
              limitWalletNumber: toEffectiveNumber.slice(0, 64),
              referenceNumber: refCode.slice(0, 120),
              attachmentData: null,
              notes: inNotes,
              profitMethod: 'none',
              profitPercentThousandths: null,
              profitFixedPiasters: null,
              rawProfitDisplay: null,
              profitFormulaText: null,
              profitPiasters: 0,
              bankFeePiasters: 0,
              noProfitReason: 'تحويل داخلي بين الحسابات',
              status: 'approved',
              walletBalanceBeforePiasters: inWalletBefore,
              walletBalanceAfterPiasters: inWalletAfter,
              cumulativeIncomingBeforePiasters: summaryBefore.totalIncomingPiasters,
              cumulativeIncomingAfterPiasters: summaryBefore.totalIncomingPiasters,
              cumulativeProfitBeforePiasters: summaryBefore.totalProfitDuePiasters,
              cumulativeProfitAfterPiasters: summaryBefore.totalProfitDuePiasters,
              createdByUserId: actor.id,
              createdByUsername: actor.username,
              createdAtCairo: nowCairo,
              approvedByUserId: actor.id,
              approvedByUsername: actor.username,
              approvedAtCairo: nowCairo,
            };

            tx.set(doc(db, 'workspaces', wsKey, 'outgoingTransactions', String(nextOutId)), outgoingTx);
            tx.set(doc(db, 'workspaces', wsKey, 'incomingTransactions', String(nextInId)), incomingTx);
            tx.update(wsRef, {
              nextOutgoingId: nextOutId + 1,
              nextIncomingId: nextInId + 1,
            });

            return { refCode, outgoingTx, incomingTx };
          });

          await appendAuditLog({
            workspaceId: wsId,
            userId: actor.id,
            username: actor.username,
            actionType: 'wallet.internal_transfer',
            targetType: 'internal_transfer',
            targetRef: result.refCode,
            after: {
              fromWallet: fromWallet.name,
              fromChannel: body.fromChannel,
              fromNumber: fromEffectiveNumber,
              toWallet: toWallet.name,
              toChannel: body.toChannel,
              toNumber: toEffectiveNumber,
              amountPiasters: body.amountPiasters,
              bankFeePiasters,
              outTxCode: result.outgoingTx.txCode,
              inTxCode: result.incomingTx.txCode,
            },
            reason: userNotes || `تحويل داخلي من ${fromLabel} إلى ${toLabel}`,
          });

          return result;
        } catch (err) {
          throwWrapped(err, OperationType.WRITE, `workspaces/${wsKey}/internalTransfer`);
        }
      }
    );
  },

  async reverseInternalTransfer(
    requestedWsId: number | null,
    refCode: string,
    reason: string
  ): Promise<{ refCode: string }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.reversal.create']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const cleanRef = (refCode || '').trim();
    const cleanReason = (reason || '').trim().slice(0, 300);
    if (!cleanRef || !getInternalTransferPairKey({ referenceNumber: cleanRef })) {
      throw new BusinessError('مرجع التحويل الداخلي غير صالح');
    }
    if (!cleanReason) {
      throw new BusinessError('يجب إدخال سبب عكس/إلغاء التحويل الداخلي');
    }

    const [rawWallets, inc, out, adj, cols, savMovs] = await Promise.all([
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
      fetchRawSavingsMovements(wsId).catch(() => [] as SavingsMovement[]),
    ]);
    const origOut = out.find(
      (t) => t.entryKind === 'normal' && t.status === 'approved' && t.referenceNumber === cleanRef
    );
    const origIn = inc.find(
      (t) => t.entryKind === 'normal' && t.status === 'approved' && t.referenceNumber === cleanRef
    );
    if (!origOut && !origIn) {
      throw new BusinessError('التحويل الداخلي غير موجود', 404);
    }
    if ((origOut && origOut.hasReversal) || (origIn && origIn.hasReversal)) {
      throw new BusinessError('تم عكس هذا التحويل الداخلي مسبقاً');
    }

    const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const summaryBefore = computeSummaryFromData(wallets, inc, out, adj, cols, savMovs);
    const toCleanInt = (v: unknown): number => {
      const n = Math.round(Number(v) || 0);
      return n === 0 ? 0 : n;
    };
    const nowCairo = getCairoNow().cairoDisplay;
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const wsData = wsSnap.data() || {};
        let nextOutId = Number(wsData.nextOutgoingId || 1);
        let nextInId = Number(wsData.nextIncomingId || 1);
        const wsUpdates: Record<string, number> = {};

        if (origOut) {
          const wOut = wallets.find((w) => w.id === origOut.walletId);
          const revAmount = toCleanInt(-toCleanInt(origOut.amountPiasters));
          const revBankFee = toCleanInt(-toCleanInt(origOut.bankFeePiasters));
          const revTotal = toCleanInt(revAmount + revBankFee);
          const wBefore = toCleanInt(wOut ? wOut.bookBalancePiasters : 0);
          const wAfter = toCleanInt(wBefore - revTotal);

          const revOut: OutgoingTransaction & { workspaceId: number } = {
            id: nextOutId,
            workspaceId: wsId,
            txCode: `REV-${origOut.txCode}`,
            entryKind: 'reversal',
            reversedTxId: origOut.id,
            reversalReason: cleanReason,
            hasReversal: false,
            amountPiasters: revAmount,
            bankFeePiasters: revBankFee,
            bankFeeSource: 'balance',
            txDateCairo: nowCairo,
            recipientName: origOut.recipientName,
            recipientPhone: origOut.recipientPhone,
            channel: origOut.channel,
            walletId: origOut.walletId,
            walletName: origOut.walletName,
            limitWalletNumber: cleanWalletNumberInput(origOut.limitWalletNumber),
            referenceNumber: origOut.referenceNumber,
            attachmentData: null,
            notes: `${INTERNAL_TRANSFER_NOTE_PREFIX} قيد عكسي للتحويل ${cleanRef} — ${cleanReason}`.slice(0, 1000),
            status: 'approved',
            walletBalanceBeforePiasters: wBefore,
            walletBalanceAfterPiasters: wAfter,
            totalBalanceBeforePiasters: toCleanInt(summaryBefore.availableBookBalancePiasters),
            totalBalanceAfterPiasters: toCleanInt(summaryBefore.availableBookBalancePiasters - revTotal),
            cumulativeIncomingAtTxPiasters: toCleanInt(summaryBefore.totalIncomingPiasters),
            createdByUserId: actor.id,
            createdByUsername: actor.username,
            createdAtCairo: nowCairo,
            approvedByUserId: actor.id,
            approvedByUsername: actor.username,
            approvedAtCairo: nowCairo,
          };
          tx.update(doc(db, 'workspaces', wsKey, 'outgoingTransactions', String(origOut.id)), { hasReversal: true });
          tx.set(doc(db, 'workspaces', wsKey, 'outgoingTransactions', String(nextOutId)), revOut);
          nextOutId += 1;
          wsUpdates.nextOutgoingId = nextOutId;
        }

        if (origIn) {
          const wIn = wallets.find((w) => w.id === origIn.walletId);
          const revAmount = toCleanInt(-toCleanInt(origIn.amountPiasters));
          const wBefore = toCleanInt(wIn ? wIn.bookBalancePiasters : 0);
          const wAfter = toCleanInt(wBefore + revAmount);

          const revIn: IncomingTransaction & { workspaceId: number } = {
            id: nextInId,
            workspaceId: wsId,
            txCode: `REV-${origIn.txCode}`,
            entryKind: 'reversal',
            reversedTxId: origIn.id,
            reversalReason: cleanReason,
            hasReversal: false,
            amountPiasters: revAmount,
            txDateCairo: nowCairo,
            channel: origIn.channel,
            senderName: origIn.senderName,
            senderPhone: origIn.senderPhone,
            walletId: origIn.walletId,
            walletName: origIn.walletName,
            limitWalletNumber: cleanWalletNumberInput(origIn.limitWalletNumber),
            referenceNumber: origIn.referenceNumber,
            attachmentData: null,
            notes: `${INTERNAL_TRANSFER_NOTE_PREFIX} قيد عكسي للتحويل ${cleanRef} — ${cleanReason}`.slice(0, 1000),
            profitMethod: 'none',
            profitPercentThousandths: null,
            profitFixedPiasters: null,
            rawProfitDisplay: null,
            profitFormulaText: null,
            profitPiasters: 0,
            bankFeePiasters: 0,
            noProfitReason: cleanReason,
            status: 'approved',
            walletBalanceBeforePiasters: wBefore,
            walletBalanceAfterPiasters: wAfter,
            cumulativeIncomingBeforePiasters: toCleanInt(summaryBefore.totalIncomingPiasters),
            cumulativeIncomingAfterPiasters: toCleanInt(summaryBefore.totalIncomingPiasters),
            cumulativeProfitBeforePiasters: toCleanInt(summaryBefore.totalProfitDuePiasters),
            cumulativeProfitAfterPiasters: toCleanInt(summaryBefore.totalProfitDuePiasters),
            createdByUserId: actor.id,
            createdByUsername: actor.username,
            createdAtCairo: nowCairo,
            approvedByUserId: actor.id,
            approvedByUsername: actor.username,
            approvedAtCairo: nowCairo,
          };
          tx.update(doc(db, 'workspaces', wsKey, 'incomingTransactions', String(origIn.id)), { hasReversal: true });
          tx.set(doc(db, 'workspaces', wsKey, 'incomingTransactions', String(nextInId)), revIn);
          nextInId += 1;
          wsUpdates.nextIncomingId = nextInId;
        }

        if (Object.keys(wsUpdates).length > 0) {
          tx.update(wsRef, wsUpdates);
        }
      });

      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'wallet.internal_transfer_reverse',
        targetType: 'internal_transfer',
        targetRef: cleanRef,
        after: {
          amountPiasters: origOut?.amountPiasters ?? origIn?.amountPiasters ?? 0,
          bankFeePiasters: origOut?.bankFeePiasters ?? 0,
        },
        reason: cleanReason,
      });

      return { refCode: cleanRef };
    } catch (err) {
      throwWrapped(err, OperationType.WRITE, `workspaces/${wsKey}/internalTransfer`);
    }
  },

  async listProfits(requestedWsId: number | null): Promise<{
    summary: DashboardSummary;
    incoming: IncomingTransaction[];
    outgoing: OutgoingTransaction[];
    collections: ProfitCollection[];
    canViewTotals: boolean;
  }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['view.profits', 'view.reports', 'fin.profits.view_totals']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const canViewTotals = userHasPermission(actor, 'fin.profits.view_totals');
    const [rawWallets, inc, out, adj, cols, savMovs] = await Promise.all([
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
      fetchRawSavingsMovements(wsId).catch(() => [] as SavingsMovement[]),
    ]);
    const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const summary = computeSummaryFromData(wallets, inc, out, adj, cols, savMovs);
    inc.sort((a, b) => (b.txDateCairo !== a.txDateCairo ? b.txDateCairo.localeCompare(a.txDateCairo) : b.id - a.id));
    out.sort((a, b) => (b.txDateCairo !== a.txDateCairo ? b.txDateCairo.localeCompare(a.txDateCairo) : b.id - a.id));
    cols.sort((a, b) => (b.collectedAtCairo !== a.collectedAtCairo ? b.collectedAtCairo.localeCompare(a.collectedAtCairo) : b.id - a.id));

    return {
      summary: canViewTotals
        ? summary
        : {
            ...summary,
            netAvailableAfterProfitPiasters: 0,
            grossProfitDuePiasters: 0,
            totalProfitDuePiasters: 0,
            totalOutgoingBankFeesFromProfitPiasters: 0,
            totalIncomingBankFeesPiasters: 0,
            totalBankFeesPiasters: 0,
            netProfitAfterBankFeesPiasters: 0,
            totalProfitCollectedPiasters: 0,
            totalSavingsDeductedFromProfitPiasters: 0,
            uncollectedProfitPiasters: 0,
            overCollectedWarning: false,
          },
      incoming: inc,
      outgoing: out,
      collections: cols,
      canViewTotals,
    };
  },

  async collectProfit(
    requestedWsId: number | null,
    body: {
      idempotencyKey?: string;
      amountPiasters: number;
      walletId: number;
      collectionMethod: string;
      referenceNumber?: string;
      notes?: string;
      collectedAtCairo?: string;
    }
  ): Promise<{ collection: ProfitCollection }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.profit.collect']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    if (!Number.isInteger(body.amountPiasters) || body.amountPiasters <= 0) {
      throw new BusinessError('مبلغ تحصيل الربح يجب أن يكون أكبر من صفر');
    }

    const [inc, out, cols, savMovs] = await Promise.all([
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawCollections(wsId),
      fetchRawSavingsMovements(wsId).catch(() => [] as SavingsMovement[]),
    ]);
    const approvedInc = inc.filter((t) => t.status === 'approved');
    const grossProfit = approvedInc.reduce((a, t) => a + t.profitPiasters, 0);
    const savFromProfit = savMovs
      .filter((m) => Boolean(m.deductFromProfit))
      .reduce((a, m) => a + (m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters), 0);
    // Unified bank fee policy: bank fees never reduce collectible profit
    const netProfitAfterFeesAndSavings = grossProfit - savFromProfit;
    const totalCollected = cols.reduce((a, c) => a + c.amountPiasters, 0);
    const availableUncollected = netProfitAfterFeesAndSavings - totalCollected;
    const fmtEgp = (p: number) =>
      `${(Math.max(0, p) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج.م`;

    if (availableUncollected <= 0) {
      throw new BusinessError(
        'لا يوجد رصيد ربح غير محصل متاح للسحب حالياً — السحب يتم من الرصيد غير المحصل فقط ولا يُخصم من التوفير أو أي رصيد آخر.'
      );
    }
    if (body.amountPiasters > availableUncollected) {
      throw new BusinessError(
        `المبلغ المطلوب سحبه يتجاوز الرصيد غير المحصل المتاح (${fmtEgp(availableUncollected)}). لم تتم عملية السحب ولن يُخصم من التوفير أو أي رصيد آخر.`
      );
    }

    const walletSnap = await getDoc(doc(db, 'workspaces', wsKey, 'wallets', String(body.walletId)));
    if (!walletSnap.exists()) throw new BusinessError('المحفظة المختارة غير موجودة');
    const wallet = walletSnap.data() as any;

    const nowCairo = getCairoNow().cairoDisplay;
    const collectedAtCairo = (body.collectedAtCairo || nowCairo).slice(0, 32);
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextCollectionId || 1);
        const colDoc: ProfitCollection & { workspaceId: number } = {
          id: nextId,
          workspaceId: wsId,
          collectionCode: padCode('COL', nextId),
          amountPiasters: body.amountPiasters,
          walletId: body.walletId,
          walletName: String(wallet.name || '').slice(0, 120),
          collectionMethod: (body.collectionMethod || 'سحب أرباح').trim().slice(0, 80),
          referenceNumber: (body.referenceNumber || '').trim().slice(0, 120),
          notes: (body.notes || '').trim().slice(0, 1000),
          collectedAtCairo,
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'profitCollections', String(nextId)), colDoc);
        tx.update(wsRef, { nextCollectionId: nextId + 1 });
        return colDoc;
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'profit.collect',
        targetType: 'profit_collection',
        targetRef: created.collectionCode,
        after: { amountPiasters: created.amountPiasters, walletId: created.walletId },
      });
      return { collection: created };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/profitCollections`);
    }
  },

  async updateProfitCollection(
    requestedWsId: number | null,
    id: number,
    body: {
      amountPiasters: number;
      walletId: number;
      collectionMethod: string;
      referenceNumber?: string;
      notes?: string;
      collectedAtCairo: string;
      reason?: string;
    }
  ): Promise<{ collection: ProfitCollection }> {
    const actor = await getCurrentActorDoc();
    assertCanManageCollections(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    if (!Number.isInteger(body.amountPiasters) || body.amountPiasters <= 0) {
      throw new BusinessError('مبلغ تحصيل الربح يجب أن يكون أكبر من صفر');
    }
    const colRef = doc(db, 'workspaces', wsKey, 'profitCollections', String(id));
    const existingSnap = await getDoc(colRef);
    if (!existingSnap.exists()) throw new BusinessError('سند تحصيل الربح غير موجود', 404);
    const existing = existingSnap.data() as ProfitCollection & { workspaceId: number };

    const [inc, out, cols, savMovs] = await Promise.all([
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawCollections(wsId),
      fetchRawSavingsMovements(wsId).catch(() => [] as SavingsMovement[]),
    ]);
    const approvedInc = inc.filter((t) => t.status === 'approved');
    const grossProfit = approvedInc.reduce((a, t) => a + t.profitPiasters, 0);
    const savFromProfit = savMovs
      .filter((m) => Boolean(m.deductFromProfit))
      .reduce((a, m) => a + (m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters), 0);
    // Unified bank fee policy: bank fees never reduce collectible profit
    const netProfitAfterFeesAndSavings = grossProfit - savFromProfit;
    const totalOtherCollected = cols
      .filter((c) => Number(c.id) !== Number(id))
      .reduce((a, c) => a + c.amountPiasters, 0);
    const maxAllowed = netProfitAfterFeesAndSavings - totalOtherCollected;
    const fmtEgp = (p: number) =>
      `${(Math.max(0, p) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج.م`;

    if (body.amountPiasters > maxAllowed) {
      throw new BusinessError(
        `المبلغ المطلوب يتجاوز الرصيد غير المحصل المتاح لهذا السند (${fmtEgp(maxAllowed)}). السحب يتم من الرصيد غير المحصل فقط ولا يُخصم من التوفير أو أي رصيد آخر.`
      );
    }

    const walletSnap = await getDoc(doc(db, 'workspaces', wsKey, 'wallets', String(body.walletId)));
    if (!walletSnap.exists()) throw new BusinessError('المحفظة المختارة غير موجودة');
    const wallet = walletSnap.data() as any;

    const updated: ProfitCollection & { workspaceId: number } = {
      id: Number(existing.id),
      workspaceId: Number(existing.workspaceId || wsId),
      collectionCode: String(existing.collectionCode),
      amountPiasters: body.amountPiasters,
      walletId: body.walletId,
      walletName: String(wallet.name || '').slice(0, 120),
      collectionMethod: (body.collectionMethod || 'سحب أرباح').trim().slice(0, 80) || 'سحب أرباح',
      referenceNumber: (body.referenceNumber || '').trim().slice(0, 120),
      notes: (body.notes || '').trim().slice(0, 1000),
      collectedAtCairo: (body.collectedAtCairo || existing.collectedAtCairo).trim().slice(0, 32),
      createdByUserId: Number(existing.createdByUserId),
      createdByUsername: String(existing.createdByUsername),
      createdAtCairo: String(existing.createdAtCairo),
    };

    try {
      await updateDoc(colRef, {
        amountPiasters: updated.amountPiasters,
        walletId: updated.walletId,
        walletName: updated.walletName,
        collectionMethod: updated.collectionMethod,
        referenceNumber: updated.referenceNumber,
        notes: updated.notes,
        collectedAtCairo: updated.collectedAtCairo,
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'profit.collection.update',
        targetType: 'profit_collection',
        targetRef: updated.collectionCode,
        before: {
          amountPiasters: existing.amountPiasters,
          walletId: existing.walletId,
          walletName: existing.walletName,
          collectionMethod: existing.collectionMethod,
          referenceNumber: existing.referenceNumber,
          collectedAtCairo: existing.collectedAtCairo,
          notes: existing.notes,
        },
        after: {
          amountPiasters: updated.amountPiasters,
          walletId: updated.walletId,
          walletName: updated.walletName,
          collectionMethod: updated.collectionMethod,
          referenceNumber: updated.referenceNumber,
          collectedAtCairo: updated.collectedAtCairo,
          notes: updated.notes,
        },
        reason: (body.reason || '').trim().slice(0, 500) || null,
      });
      return { collection: updated };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/profitCollections/${id}`);
    }
  },

  async deleteProfitCollection(
    requestedWsId: number | null,
    id: number,
    reason?: string
  ): Promise<{ ok: boolean }> {
    const actor = await getCurrentActorDoc();
    assertCanManageCollections(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    const colRef = doc(db, 'workspaces', wsKey, 'profitCollections', String(id));
    const existingSnap = await getDoc(colRef);
    if (!existingSnap.exists()) throw new BusinessError('سند تحصيل الربح غير موجود', 404);
    const existing = existingSnap.data() as ProfitCollection;

    try {
      await deleteDoc(colRef);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'profit.collection.delete',
        targetType: 'profit_collection',
        targetRef: existing.collectionCode,
        before: {
          amountPiasters: existing.amountPiasters,
          walletId: existing.walletId,
          walletName: existing.walletName,
          collectionMethod: existing.collectionMethod,
          collectedAtCairo: existing.collectedAtCairo,
        },
        reason: (reason || '').trim().slice(0, 500) || null,
      });
      return { ok: true };
    } catch (err) {
      throwWrapped(err, OperationType.DELETE, `workspaces/${wsKey}/profitCollections/${id}`);
    }
  },

  async listSavings(requestedWsId: number | null): Promise<{
    boxes: SavingsBox[];
    movements: SavingsMovement[];
  }> {
    const actor = await getCurrentActorDoc();
    assertCanReadSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const canManage =
      actor.isSuperAdmin ||
      actor.isBranchOwner ||
      ['op.profit.collect', 'fin.tx.correct', 'fin.wallets.manage'].some((p) =>
        userHasPermission(actor, p as PermissionKey)
      );
    if (canManage) {
      await syncScheduledSavingsInternal(actor, wsId).catch(() => {});
    }
    const [boxes, movements] = await Promise.all([
      fetchRawSavingsBoxes(wsId),
      fetchRawSavingsMovements(wsId),
    ]);
    movements.sort((a, b) =>
      b.movementDateCairo !== a.movementDateCairo ? b.movementDateCairo.localeCompare(a.movementDateCairo) : b.id - a.id
    );
    return { boxes, movements };
  },

  async createSavingsBox(
    requestedWsId: number | null,
    body: {
      name: string;
      category: SavingsBoxCategory;
      targetAmountPiasters: number;
      targetDate?: string;
      monthlyPlanPiasters?: number;
      autoPercentThousandths?: number;
      autoMode?: SavingsAutoMode;
      autoFixedPiasters?: number;
      autoSchedule?: SavingsAutoSchedule;
      autoEnabled?: boolean;
      applyRetroactively?: boolean;
      isLocked?: boolean;
      notes?: string;
    }
  ): Promise<{ box: SavingsBox; retroactiveResult?: { applied: boolean; amountPiasters: number; message: string } }> {
    const actor = await getCurrentActorDoc();
    assertCanManageSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    const name = (body.name || '').trim().slice(0, 120);
    if (!name) throw new BusinessError('اسم صندوق التوفير مطلوب');
    const category: SavingsBoxCategory = VALID_SAVINGS_CATEGORIES.includes(body.category) ? body.category : 'goal';
    const targetAmountPiasters = Math.max(0, Math.round(Number(body.targetAmountPiasters || 0)));
    const monthlyPlanPiasters = Math.max(0, Math.round(Number(body.monthlyPlanPiasters || 0)));
    const autoPercentThousandths = Math.max(0, Math.min(100000, Math.round(Number(body.autoPercentThousandths || 0))));
    const autoFixedPiasters = Math.max(0, Math.round(Number(body.autoFixedPiasters || 0)));
    const autoMode: SavingsAutoMode = VALID_SAVINGS_AUTO_MODES.includes(body.autoMode as SavingsAutoMode)
      ? (body.autoMode as SavingsAutoMode)
      : autoPercentThousandths > 0
      ? 'percent'
      : autoFixedPiasters > 0
      ? 'fixed'
      : 'none';
    const autoSchedule: SavingsAutoSchedule = VALID_SAVINGS_AUTO_SCHEDULES.includes(
      body.autoSchedule as SavingsAutoSchedule
    )
      ? (body.autoSchedule as SavingsAutoSchedule)
      : autoMode === 'fixed'
      ? 'daily'
      : 'per_deposit';
    const autoEnabled = body.autoEnabled !== undefined ? Boolean(body.autoEnabled) : autoMode !== 'none';
    const targetDate = (body.targetDate || '').trim().slice(0, 16);
    const notes = (body.notes || '').trim().slice(0, 500);
    const nowCairo = getCairoNow().cairoDisplay;
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextSavingsBoxId || 1);
        const boxDoc: SavingsBox = {
          id: nextId,
          workspaceId: wsId,
          name,
          category,
          targetAmountPiasters,
          targetDate,
          monthlyPlanPiasters,
          autoPercentThousandths: autoMode === 'percent' ? autoPercentThousandths : 0,
          autoMode,
          autoFixedPiasters: autoMode === 'fixed' ? autoFixedPiasters : 0,
          autoSchedule,
          autoEnabled,
          isLocked: Boolean(body.isLocked),
          notes,
          isActive: true,
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
          updatedAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'savingsBoxes', String(nextId)), boxDoc);
        tx.update(wsRef, { nextSavingsBoxId: nextId + 1 });
        return boxDoc;
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'savings.box.create',
        targetType: 'savings_box',
        targetRef: `SBX-${String(created.id).padStart(3, '0')}`,
        after: {
          name: created.name,
          category: created.category,
          targetAmountPiasters: created.targetAmountPiasters,
          autoMode: created.autoMode,
          autoSchedule: created.autoSchedule,
        },
      });

      let retroactiveResult: { applied: boolean; amountPiasters: number; message: string } | undefined;
      if (body.applyRetroactively && created.autoMode === 'percent' && created.autoPercentThousandths > 0) {
        const res = await applyRetroactiveSavingsInternal(actor, wsId, created.id);
        retroactiveResult = { applied: res.applied, amountPiasters: res.amountPiasters, message: res.message };
      } else if (created.autoEnabled && (created.autoSchedule === 'daily' || created.autoSchedule === 'weekly')) {
        await syncScheduledSavingsInternal(actor, wsId).catch(() => {});
      }

      return { box: created, retroactiveResult };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/savingsBoxes`);
    }
  },

  async updateSavingsBox(
    requestedWsId: number | null,
    id: number,
    body: {
      name?: string;
      category?: SavingsBoxCategory;
      targetAmountPiasters?: number;
      targetDate?: string;
      monthlyPlanPiasters?: number;
      autoPercentThousandths?: number;
      autoMode?: SavingsAutoMode;
      autoFixedPiasters?: number;
      autoSchedule?: SavingsAutoSchedule;
      autoEnabled?: boolean;
      applyRetroactively?: boolean;
      isLocked?: boolean;
      notes?: string;
      isActive?: boolean;
    }
  ): Promise<{ box: SavingsBox; retroactiveResult?: { applied: boolean; amountPiasters: number; message: string } }> {
    const actor = await getCurrentActorDoc();
    assertCanManageSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const boxRef = doc(db, 'workspaces', wsKey, 'savingsBoxes', String(id));
    const snap = await getDoc(boxRef);
    if (!snap.exists()) throw new BusinessError('صندوق التوفير غير موجود', 404);
    const existing = normalizeSavingsBoxDoc(snap.data(), wsId);
    const nowCairo = getCairoNow().cairoDisplay;

    const nextName = body.name !== undefined ? body.name.trim().slice(0, 120) : existing.name;
    if (!nextName) throw new BusinessError('اسم صندوق التوفير مطلوب');
    const nextCategory: SavingsBoxCategory =
      body.category !== undefined && VALID_SAVINGS_CATEGORIES.includes(body.category)
        ? body.category
        : existing.category;

    const nextAutoMode: SavingsAutoMode =
      body.autoMode !== undefined && VALID_SAVINGS_AUTO_MODES.includes(body.autoMode)
        ? body.autoMode
        : existing.autoMode || 'none';
    const nextAutoPercent =
      body.autoPercentThousandths !== undefined
        ? Math.max(0, Math.min(100000, Math.round(Number(body.autoPercentThousandths || 0))))
        : Number(existing.autoPercentThousandths || 0);
    const nextAutoFixed =
      body.autoFixedPiasters !== undefined
        ? Math.max(0, Math.round(Number(body.autoFixedPiasters || 0)))
        : Number(existing.autoFixedPiasters || 0);
    const nextAutoSchedule: SavingsAutoSchedule =
      body.autoSchedule !== undefined && VALID_SAVINGS_AUTO_SCHEDULES.includes(body.autoSchedule)
        ? body.autoSchedule
        : existing.autoSchedule || 'per_deposit';
    const nextAutoEnabled =
      body.autoEnabled !== undefined ? Boolean(body.autoEnabled) : nextAutoMode !== 'none';

    const patch: Partial<SavingsBox> = {
      name: nextName,
      category: nextCategory,
      targetAmountPiasters:
        body.targetAmountPiasters !== undefined
          ? Math.max(0, Math.round(Number(body.targetAmountPiasters || 0)))
          : Number(existing.targetAmountPiasters || 0),
      targetDate: body.targetDate !== undefined ? body.targetDate.trim().slice(0, 16) : String(existing.targetDate || ''),
      monthlyPlanPiasters:
        body.monthlyPlanPiasters !== undefined
          ? Math.max(0, Math.round(Number(body.monthlyPlanPiasters || 0)))
          : Number(existing.monthlyPlanPiasters || 0),
      autoPercentThousandths: nextAutoMode === 'percent' ? nextAutoPercent : 0,
      autoMode: nextAutoMode,
      autoFixedPiasters: nextAutoMode === 'fixed' ? nextAutoFixed : 0,
      autoSchedule: nextAutoSchedule,
      autoEnabled: nextAutoEnabled,
      isLocked: body.isLocked !== undefined ? Boolean(body.isLocked) : Boolean(existing.isLocked),
      notes: body.notes !== undefined ? body.notes.trim().slice(0, 500) : String(existing.notes || ''),
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : existing.isActive !== false,
      updatedAtCairo: nowCairo,
    };

    try {
      await updateDoc(boxRef, patch as DocumentData);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'savings.box.update',
        targetType: 'savings_box',
        targetRef: `SBX-${String(id).padStart(3, '0')}`,
        before: {
          name: existing.name,
          targetAmountPiasters: existing.targetAmountPiasters,
          isLocked: existing.isLocked,
          autoMode: existing.autoMode,
          autoSchedule: existing.autoSchedule,
        },
        after: {
          name: patch.name,
          targetAmountPiasters: patch.targetAmountPiasters,
          isLocked: patch.isLocked,
          autoMode: patch.autoMode,
          autoSchedule: patch.autoSchedule,
        },
      });

      const merged = { ...existing, ...patch };
      let retroactiveResult: { applied: boolean; amountPiasters: number; message: string } | undefined;
      if (body.applyRetroactively && merged.autoMode === 'percent' && merged.autoPercentThousandths > 0) {
        const res = await applyRetroactiveSavingsInternal(actor, wsId, id);
        retroactiveResult = { applied: res.applied, amountPiasters: res.amountPiasters, message: res.message };
      } else if (merged.autoEnabled && (merged.autoSchedule === 'daily' || merged.autoSchedule === 'weekly')) {
        await syncScheduledSavingsInternal(actor, wsId).catch(() => {});
      }

      return { box: merged, retroactiveResult };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/savingsBoxes/${id}`);
    }
  },

  async applyRetroactiveSavings(
    requestedWsId: number | null,
    boxId: number
  ): Promise<{ applied: boolean; amountPiasters: number; baseGrossProfitPiasters: number; txCount: number; message: string }> {
    const actor = await getCurrentActorDoc();
    assertCanManageSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    try {
      return await applyRetroactiveSavingsInternal(actor, wsId, boxId);
    } catch (err) {
      throwWrapped(err, OperationType.WRITE, `workspaces/${wsDocId(wsId)}/savingsMovements`);
    }
  },

  async syncScheduledSavings(
    requestedWsId: number | null
  ): Promise<{ createdCount: number; totalAddedPiasters: number }> {
    const actor = await getCurrentActorDoc();
    assertCanManageSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    try {
      return await syncScheduledSavingsInternal(actor, wsId);
    } catch (err) {
      throwWrapped(err, OperationType.WRITE, `workspaces/${wsDocId(wsId)}/savingsMovements`);
    }
  },

  async deleteSavingsBox(
    requestedWsId: number | null,
    id: number,
    deleteMovements = false
  ): Promise<{ ok: boolean }> {
    const actor = await getCurrentActorDoc();
    assertCanManageSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const boxRef = doc(db, 'workspaces', wsKey, 'savingsBoxes', String(id));
    const snap = await getDoc(boxRef);
    if (!snap.exists()) throw new BusinessError('صندوق التوفير غير موجود', 404);
    const existing = snap.data() as SavingsBox;

    try {
      const movsSnap = await getDocs(
        query(collection(db, 'workspaces', wsKey, 'savingsMovements'), where('boxId', '==', id), limit(500))
      );
      if (!movsSnap.empty && !deleteMovements) {
        throw new BusinessError('هذا الصندوق يحتوي على حركات مسجلة. يرجى تأكيد حذف الحركات المرتبطة معه.');
      }
      if (!movsSnap.empty) {
        for (let i = 0; i < movsSnap.docs.length; i += 400) {
          const batch = writeBatch(db);
          movsSnap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
          await batch.commit();
        }
      }
      await deleteDoc(boxRef);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'savings.box.delete',
        targetType: 'savings_box',
        targetRef: `SBX-${String(id).padStart(3, '0')}`,
        before: { name: existing.name, deletedMovements: movsSnap.size },
      });
      return { ok: true };
    } catch (err) {
      throwWrapped(err, OperationType.DELETE, `workspaces/${wsKey}/savingsBoxes/${id}`);
    }
  },

  async createSavingsMovement(
    requestedWsId: number | null,
    body: {
      boxId: number;
      type: SavingsMovementType;
      sourceType: SavingsSourceType;
      walletId?: number | null;
      amountPiasters: number;
      movementDateCairo?: string;
      notes?: string;
      deductFromProfit?: boolean;
    }
  ): Promise<{ movement: SavingsMovement }> {
    const actor = await getCurrentActorDoc();
    assertCanManageSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    if (!Number.isInteger(body.amountPiasters) || body.amountPiasters <= 0) {
      throw new BusinessError('المبلغ يجب أن يكون أكبر من صفر');
    }
    const movType: SavingsMovementType = body.type === 'withdrawal' ? 'withdrawal' : 'deposit';
    const sourceType: SavingsSourceType = VALID_SAVINGS_SOURCES.includes(body.sourceType) ? body.sourceType : 'cash';
    const deductFromProfit =
      body.deductFromProfit !== undefined ? Boolean(body.deductFromProfit) : sourceType === 'profit' && movType === 'deposit';

    const boxSnap = await getDoc(doc(db, 'workspaces', wsKey, 'savingsBoxes', String(body.boxId)));
    if (!boxSnap.exists()) throw new BusinessError('صندوق التوفير المختار غير موجود', 404);
    const box = boxSnap.data() as SavingsBox;
    if (movType === 'withdrawal' && box.isLocked) {
      throw new BusinessError('هذا الصندوق مقفل للحماية من السحب — قم بفك القفل أولاً');
    }

    let walletId: number | null = null;
    let walletName = '';
    if (sourceType === 'wallet' && body.walletId) {
      const wSnap = await getDoc(doc(db, 'workspaces', wsKey, 'wallets', String(body.walletId)));
      if (!wSnap.exists()) throw new BusinessError('المحفظة المختارة غير موجودة');
      walletId = body.walletId;
      walletName = String((wSnap.data() as any)?.name || '').slice(0, 120);
    }

    if (movType === 'withdrawal') {
      const allBoxMovs = await getDocs(
        query(collection(db, 'workspaces', wsKey, 'savingsMovements'), where('boxId', '==', body.boxId), limit(1000))
      );
      let balance = 0;
      let cashBalance = 0;
      let appBalance = 0;
      for (const d of allBoxMovs.docs) {
        const m = d.data() as SavingsMovement;
        const signed = m.type === 'deposit' ? Number(m.amountPiasters || 0) : -Number(m.amountPiasters || 0);
        balance += signed;
        if (m.sourceType === 'cash' && !m.deductFromProfit) {
          cashBalance += signed;
        } else {
          appBalance += signed;
        }
      }
      if (body.amountPiasters > balance) {
        throw new BusinessError('المبلغ المطلوب سحبه أكبر من إجمالي الرصيد المتاح في هذا الصندوق');
      }
      const isCashBucket = sourceType === 'cash' && !deductFromProfit;
      if (isCashBucket && body.amountPiasters > cashBalance) {
        throw new BusinessError('المبلغ المطلوب سحبه أكبر من رصيد التوفير النقدي المتاح في هذا الصندوق');
      }
      if (!isCashBucket && body.amountPiasters > appBalance) {
        throw new BusinessError('المبلغ المطلوب سحبه أكبر من رصيد التوفير من البرنامج المتاح في هذا الصندوق');
      }
    }

    const nowCairo = getCairoNow().cairoDisplay;
    const movementDateCairo = (body.movementDateCairo || nowCairo).trim().slice(0, 32);
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextSavingsMovementId || 1);
        const movDoc: SavingsMovement = {
          id: nextId,
          workspaceId: wsId,
          movementCode: padCode('SAV', nextId),
          boxId: box.id,
          boxName: String(box.name || '').slice(0, 120),
          type: movType,
          sourceType,
          walletId,
          walletName,
          amountPiasters: body.amountPiasters,
          movementDateCairo,
          notes: (body.notes || '').trim().slice(0, 500),
          deductFromProfit,
          entryKind: 'normal',
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'savingsMovements', String(nextId)), movDoc);
        tx.update(wsRef, { nextSavingsMovementId: nextId + 1 });
        return movDoc;
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: movType === 'deposit' ? 'savings.deposit' : 'savings.withdrawal',
        targetType: 'savings_movement',
        targetRef: created.movementCode,
        after: {
          boxId: created.boxId,
          boxName: created.boxName,
          amountPiasters: created.amountPiasters,
          sourceType,
          deductFromProfit,
        },
      });
      return { movement: created };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/savingsMovements`);
    }
  },

  async updateSavingsMovement(
    requestedWsId: number | null,
    id: number,
    body: {
      boxId?: number;
      type?: SavingsMovementType;
      sourceType?: SavingsSourceType;
      walletId?: number | null;
      amountPiasters: number;
      movementDateCairo: string;
      notes?: string;
      deductFromProfit?: boolean;
    }
  ): Promise<{ movement: SavingsMovement }> {
    const actor = await getCurrentActorDoc();
    assertCanManageSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    if (!Number.isInteger(body.amountPiasters) || body.amountPiasters <= 0) {
      throw new BusinessError('المبلغ يجب أن يكون أكبر من صفر');
    }
    const movRef = doc(db, 'workspaces', wsKey, 'savingsMovements', String(id));
    const snap = await getDoc(movRef);
    if (!snap.exists()) throw new BusinessError('حركة التوفير غير موجودة', 404);
    const existing = snap.data() as SavingsMovement;

    const nextBoxId = body.boxId ?? existing.boxId;
    const boxSnap = await getDoc(doc(db, 'workspaces', wsKey, 'savingsBoxes', String(nextBoxId)));
    if (!boxSnap.exists()) throw new BusinessError('صندوق التوفير المختار غير موجود', 404);
    const box = boxSnap.data() as SavingsBox;

    const nextType: SavingsMovementType =
      body.type !== undefined ? (body.type === 'withdrawal' ? 'withdrawal' : 'deposit') : existing.type;
    const nextSourceType: SavingsSourceType =
      body.sourceType !== undefined && VALID_SAVINGS_SOURCES.includes(body.sourceType)
        ? body.sourceType
        : existing.sourceType;
    const nextDeductFromProfit =
      body.deductFromProfit !== undefined ? Boolean(body.deductFromProfit) : Boolean(existing.deductFromProfit);

    let walletId: number | null = null;
    let walletName = '';
    if (nextSourceType === 'wallet') {
      const targetWalletId = body.walletId !== undefined ? body.walletId : existing.walletId;
      if (targetWalletId) {
        const wSnap = await getDoc(doc(db, 'workspaces', wsKey, 'wallets', String(targetWalletId)));
        if (!wSnap.exists()) throw new BusinessError('المحفظة المختارة غير موجودة');
        walletId = targetWalletId;
        walletName = String((wSnap.data() as any)?.name || '').slice(0, 120);
      }
    }

    const patch: Partial<SavingsMovement> = {
      boxId: box.id,
      boxName: String(box.name || '').slice(0, 120),
      type: nextType,
      sourceType: nextSourceType,
      walletId,
      walletName,
      amountPiasters: body.amountPiasters,
      movementDateCairo: (body.movementDateCairo || existing.movementDateCairo).trim().slice(0, 32),
      notes: (body.notes !== undefined ? body.notes : existing.notes).trim().slice(0, 500),
      deductFromProfit: nextDeductFromProfit,
    };

    try {
      await updateDoc(movRef, patch as DocumentData);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'savings.movement.update',
        targetType: 'savings_movement',
        targetRef: existing.movementCode,
        before: {
          boxId: existing.boxId,
          type: existing.type,
          amountPiasters: existing.amountPiasters,
          deductFromProfit: Boolean(existing.deductFromProfit),
        },
        after: {
          boxId: patch.boxId,
          type: patch.type,
          amountPiasters: patch.amountPiasters,
          deductFromProfit: patch.deductFromProfit,
        },
      });
      return { movement: { ...existing, ...patch } };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/savingsMovements/${id}`);
    }
  },

  async deleteSavingsMovement(
    requestedWsId: number | null,
    id: number
  ): Promise<{ ok: boolean }> {
    const actor = await getCurrentActorDoc();
    assertCanManageSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const movRef = doc(db, 'workspaces', wsKey, 'savingsMovements', String(id));
    const snap = await getDoc(movRef);
    if (!snap.exists()) throw new BusinessError('حركة التوفير غير موجودة', 404);
    const existing = snap.data() as SavingsMovement;

    try {
      await deleteDoc(movRef);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'savings.movement.delete',
        targetType: 'savings_movement',
        targetRef: existing.movementCode,
        before: { boxId: existing.boxId, boxName: existing.boxName, type: existing.type, amountPiasters: existing.amountPiasters },
      });
      return { ok: true };
    } catch (err) {
      throwWrapped(err, OperationType.DELETE, `workspaces/${wsKey}/savingsMovements/${id}`);
    }
  },

  async transferBetweenSavingsBoxes(
    requestedWsId: number | null,
    body: {
      fromBoxId: number;
      toBoxId: number;
      amountPiasters: number;
      movementDateCairo?: string;
      notes?: string;
    }
  ): Promise<{ ok: boolean }> {
    const actor = await getCurrentActorDoc();
    assertCanManageSavings(actor);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    if (body.fromBoxId === body.toBoxId) {
      throw new BusinessError('يرجى اختيار صندوقين مختلفين للتحويل');
    }
    if (!Number.isInteger(body.amountPiasters) || body.amountPiasters <= 0) {
      throw new BusinessError('مبلغ التحويل يجب أن يكون أكبر من صفر');
    }

    const [fromSnap, toSnap, fromMovs] = await Promise.all([
      getDoc(doc(db, 'workspaces', wsKey, 'savingsBoxes', String(body.fromBoxId))),
      getDoc(doc(db, 'workspaces', wsKey, 'savingsBoxes', String(body.toBoxId))),
      getDocs(query(collection(db, 'workspaces', wsKey, 'savingsMovements'), where('boxId', '==', body.fromBoxId), limit(1000))),
    ]);
    if (!fromSnap.exists() || !toSnap.exists()) throw new BusinessError('أحد الصناديق المختارة غير موجود', 404);
    const fromBox = fromSnap.data() as SavingsBox;
    const toBox = toSnap.data() as SavingsBox;
    if (fromBox.isLocked) {
      throw new BusinessError('الصندوق المصدر مقفل — قم بفك القفل أولاً');
    }
    const fromBal = fromMovs.docs.reduce((acc, d) => {
      const m = d.data() as SavingsMovement;
      return acc + (m.type === 'deposit' ? Number(m.amountPiasters || 0) : -Number(m.amountPiasters || 0));
    }, 0);
    if (body.amountPiasters > fromBal) {
      throw new BusinessError('الرصيد المتاح في الصندوق المصدر غير كافٍ للتحويل');
    }

    const nowCairo = getCairoNow().cairoDisplay;
    const movementDateCairo = (body.movementDateCairo || nowCairo).trim().slice(0, 32);
    const baseNote = (body.notes || '').trim();
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextSavingsMovementId || 1);
        const outDoc: SavingsMovement = {
          id: nextId,
          workspaceId: wsId,
          movementCode: padCode('SAV', nextId),
          boxId: fromBox.id,
          boxName: String(fromBox.name || '').slice(0, 120),
          type: 'withdrawal',
          sourceType: 'manual',
          walletId: null,
          walletName: '',
          amountPiasters: body.amountPiasters,
          movementDateCairo,
          notes: (baseNote ? `تحويل إلى ${toBox.name} — ${baseNote}` : `تحويل إلى ${toBox.name}`).slice(0, 500),
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
        };
        const inDoc: SavingsMovement = {
          id: nextId + 1,
          workspaceId: wsId,
          movementCode: padCode('SAV', nextId + 1),
          boxId: toBox.id,
          boxName: String(toBox.name || '').slice(0, 120),
          type: 'deposit',
          sourceType: 'manual',
          walletId: null,
          walletName: '',
          amountPiasters: body.amountPiasters,
          movementDateCairo,
          notes: (baseNote ? `تحويل من ${fromBox.name} — ${baseNote}` : `تحويل من ${fromBox.name}`).slice(0, 500),
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'savingsMovements', String(nextId)), outDoc);
        tx.set(doc(db, 'workspaces', wsKey, 'savingsMovements', String(nextId + 1)), inDoc);
        tx.update(wsRef, { nextSavingsMovementId: nextId + 2 });
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'savings.transfer',
        targetType: 'savings_movement',
        targetRef: `${fromBox.name} → ${toBox.name}`.slice(0, 120),
        after: { fromBoxId: fromBox.id, toBoxId: toBox.id, amountPiasters: body.amountPiasters },
      });
      return { ok: true };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/savingsMovements`);
    }
  },

  async listWallets(requestedWsId: number | null): Promise<{ wallets: WalletRecord[] }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, [
      'view.wallets',
      'view.reconciliation',
      'fin.reversal.create',
      'fin.adjustment.approve',
      'op.incoming.create',
      'op.outgoing.create',
      'op.profit.collect',
      'view.reports',
      'view.monthly_stats',
      'view.magdy_statement',
    ]);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const hasBalanceAccess =
      actor.isSuperAdmin ||
      actor.permissions.some((p) =>
        [
          'view.wallets',
          'view.reconciliation',
          'fin.reversal.create',
          'fin.adjustment.approve',
          'op.incoming.create',
          'op.outgoing.create',
          'op.profit.collect',
          'view.reports',
          'view.monthly_stats',
        ].includes(p)
      );
    if (!hasBalanceAccess) {
      const rawWallets = await fetchRawWallets(wsId);
      return {
        wallets: rawWallets.map((w) => ({
          ...w,
          totalIncomingPiasters: 0,
          totalOutgoingPiasters: 0,
          totalOutgoingBankFeesPiasters: 0,
          totalOutgoingBankFeesFromBalancePiasters: 0,
          totalOutgoingBankFeesFromProfitPiasters: 0,
          totalAdjustmentsPiasters: 0,
          bookBalancePiasters: 0,
          grossProfitDuePiasters: 0,
          totalProfitDuePiasters: 0,
          netBalanceAfterProfitPiasters: 0,
          collectedProfitPiasters: 0,
        })),
      };
    }
    const [rawWallets, inc, out, adj, cols] = await Promise.all([
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
    ]);
    const computed = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const canViewTotals = userHasPermission(actor, 'fin.profits.view_totals');
    return {
      wallets: canViewTotals
        ? computed
        : computed.map((w) => ({
            ...w,
            grossProfitDuePiasters: 0,
            totalProfitDuePiasters: 0,
            totalOutgoingBankFeesFromProfitPiasters: 0,
            netBalanceAfterProfitPiasters: w.bookBalancePiasters,
          })),
    };
  },

  async createWallet(
    requestedWsId: number | null,
    body: {
      name: string;
      walletType: WalletType;
      bankOrNetwork: string;
      ownerName: string;
      accountIdentifier: string;
      openingBalancePiasters: number;
    }
  ): Promise<{ wallet: WalletRecord }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.wallets.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    const name = (body.name || '').trim().slice(0, 120);
    if (!name) throw new BusinessError('اسم الحساب أو المحفظة مطلوب');
    if (!VALID_CHANNELS.includes(body.walletType)) throw new BusinessError('نوع الحساب أو المحفظة غير صالح');
    if (!Number.isInteger(body.openingBalancePiasters)) {
      throw new BusinessError('الرصيد الافتتاحي غير صالح');
    }

    const nowCairo = getCairoNow().cairoDisplay;
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextWalletId || 1);
        const wDoc = {
          id: nextId,
          workspaceId: wsId,
          name,
          walletType: body.walletType,
          bankOrNetwork: (body.bankOrNetwork || '').trim().slice(0, 160),
          ownerName: (body.ownerName || '').trim().slice(0, 120),
          accountIdentifier: (body.accountIdentifier || '').trim().slice(0, 200),
          openingBalancePiasters: body.openingBalancePiasters,
          isActive: true,
          createdAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'wallets', String(nextId)), wDoc);
        tx.update(wsRef, { nextWalletId: nextId + 1 });
        return wDoc;
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'wallet.create',
        targetType: 'wallet',
        targetRef: String(created.id),
        after: { name: created.name, walletType: created.walletType, bankOrNetwork: created.bankOrNetwork },
      });
      return {
        wallet: {
          ...created,
          totalIncomingPiasters: 0,
          totalOutgoingPiasters: 0,
          totalOutgoingBankFeesPiasters: 0,
          totalOutgoingBankFeesFromBalancePiasters: 0,
          totalOutgoingBankFeesFromProfitPiasters: 0,
          totalAdjustmentsPiasters: 0,
          bookBalancePiasters: created.openingBalancePiasters,
          grossProfitDuePiasters: 0,
          totalProfitDuePiasters: 0,
          netBalanceAfterProfitPiasters: created.openingBalancePiasters,
          collectedProfitPiasters: 0,
        },
      };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/wallets`);
    }
  },

  async updateWallet(
    requestedWsId: number | null,
    id: number,
    body: {
      name?: string;
      walletType?: WalletType;
      bankOrNetwork?: string;
      ownerName?: string;
      accountIdentifier?: string;
      openingBalancePiasters?: number;
      isActive?: boolean;
    }
  ): Promise<{ wallet: WalletRecord }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.wallets.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const wRef = doc(db, 'workspaces', wsKey, 'wallets', String(id));
    const snap = await getDoc(wRef);
    if (!snap.exists()) throw new BusinessError('الحساب غير موجود', 404);
    const existing = snap.data() as any;

    const nextType = body.walletType ?? existing.walletType;
    if (!VALID_CHANNELS.includes(nextType)) throw new BusinessError('نوع الحساب غير صالح');
    const nextName = (body.name ?? existing.name).trim().slice(0, 120);
    if (!nextName) throw new BusinessError('اسم الحساب مطلوب');
    const nextOpening =
      body.openingBalancePiasters !== undefined ? body.openingBalancePiasters : existing.openingBalancePiasters;
    if (!Number.isInteger(nextOpening)) throw new BusinessError('الرصيد الافتتاحي غير صالح');

    const updated = {
      id: existing.id,
      workspaceId: existing.workspaceId,
      name: nextName,
      walletType: nextType,
      bankOrNetwork: (body.bankOrNetwork ?? existing.bankOrNetwork ?? '').trim().slice(0, 160),
      ownerName: (body.ownerName ?? existing.ownerName ?? '').trim().slice(0, 120),
      accountIdentifier: (body.accountIdentifier ?? existing.accountIdentifier ?? '').trim().slice(0, 200),
      openingBalancePiasters: nextOpening,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : Boolean(existing.isActive),
      createdAtCairo: existing.createdAtCairo,
    };

    try {
      await setDoc(wRef, updated);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'wallet.update',
        targetType: 'wallet',
        targetRef: String(id),
        before: { name: existing.name, openingBalancePiasters: existing.openingBalancePiasters, isActive: existing.isActive },
        after: { name: updated.name, openingBalancePiasters: updated.openingBalancePiasters, isActive: updated.isActive },
      });
      const { wallets } = await firestoreApi.listWallets(requestedWsId);
      const found = wallets.find((w) => w.id === id);
      if (!found) throw new BusinessError('الحساب غير موجود', 404);
      return { wallet: found };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/wallets/${id}`);
    }
  },

  async deleteWallet(requestedWsId: number | null, id: number): Promise<{ ok: boolean }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.wallets.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const wRef = doc(db, 'workspaces', wsKey, 'wallets', String(id));
    const snap = await getDoc(wRef);
    if (!snap.exists()) throw new BusinessError('الحساب غير موجود', 404);
    const existing = snap.data() as any;

    const [inc, out, cols, adj] = await Promise.all([
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawCollections(wsId),
      fetchRawAdjustments(wsId),
    ]);
    const hasLinked =
      inc.some((t) => t.walletId === id) ||
      out.some((t) => t.walletId === id) ||
      cols.some((c) => c.walletId === id) ||
      adj.some((a) => a.walletId === id);

    if (hasLinked) {
      throw new BusinessError(
        'لا يمكن حذف هذا الحساب لوجود حركات مالية مرتبطة به؛ يمكنك تعديله وإلغاء تفعيله (إيقاف) بدلاً من ذلك حفاظاً على السجل المحاسبي.'
      );
    }

    try {
      await deleteDoc(wRef);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'wallet.delete',
        targetType: 'wallet',
        targetRef: String(id),
        before: { name: existing.name, walletType: existing.walletType, openingBalancePiasters: existing.openingBalancePiasters },
      });
      return { ok: true };
    } catch (err) {
      throwWrapped(err, OperationType.DELETE, `workspaces/${wsKey}/wallets/${id}`);
    }
  },

  async listWalletBankLimits(requestedWsId: number | null): Promise<{ cards: WalletBankLimitCard[] }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['view.wallets_banks', 'fin.wallets_banks.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    try {
      const snap = await getDocs(collection(db, 'workspaces', wsKey, 'walletBankLimits'));
      const cards: WalletBankLimitCard[] = snap.docs
        .map((d) => {
          const data = d.data() as any;
          return {
            id: String(data.id || d.id),
            workspaceId: Number(data.workspaceId || wsId),
            name: String(data.name || ''),
            channel: (data.channel || 'vodafone_cash') as TransferChannel,
            accountNumber: String(data.accountNumber || ''),
            unit: (data.unit === 'USDT' ? 'USDT' : 'EGP') as WalletBankLimitUnit,
            dailyLimitPiasters: Math.max(0, Math.round(Number(data.dailyLimitPiasters || 0))),
            monthlyLimitPiasters: Math.max(0, Math.round(Number(data.monthlyLimitPiasters || 0))),
            dailyRemainingPiasters: Math.max(0, Math.round(Number(data.dailyRemainingPiasters || 0))),
            monthlyRemainingPiasters: Math.max(0, Math.round(Number(data.monthlyRemainingPiasters || 0))),
            trackingMode: (data.trackingMode === 'auto_outgoing' ? 'auto_outgoing' : 'manual') as WalletBankTrackingMode,
            sortOrder: Math.max(0, Math.round(Number(data.sortOrder || 0))),
            updatedAtCairo: String(data.updatedAtCairo || ''),
            createdAtCairo: String(data.createdAtCairo || ''),
          };
        })
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'ar'));
      return { cards };
    } catch (err) {
      throwWrapped(err, OperationType.LIST, `workspaces/${wsKey}/walletBankLimits`);
    }
  },

  async createWalletBankLimit(
    requestedWsId: number | null,
    body: {
      name: string;
      channel: TransferChannel;
      accountNumber?: string;
      unit: WalletBankLimitUnit;
      dailyLimitPiasters: number;
      monthlyLimitPiasters: number;
      dailyRemainingPiasters: number;
      monthlyRemainingPiasters: number;
      trackingMode: WalletBankTrackingMode;
      sortOrder?: number;
    }
  ): Promise<{ card: WalletBankLimitCard }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.wallets_banks.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const name = String(body.name || '').trim().slice(0, 120);
    if (!name) throw new BusinessError('يرجى إدخال اسم المحفظة أو البنك');
    const now = getCairoNow().cairoDisplay;
    const id = `wbl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const card: WalletBankLimitCard = {
      id,
      workspaceId: wsId,
      name,
      channel: body.channel,
      accountNumber: String(body.accountNumber || '').trim().slice(0, 120),
      unit: body.unit === 'USDT' ? 'USDT' : 'EGP',
      dailyLimitPiasters: Math.max(0, Math.round(Number(body.dailyLimitPiasters || 0))),
      monthlyLimitPiasters: Math.max(0, Math.round(Number(body.monthlyLimitPiasters || 0))),
      dailyRemainingPiasters: Math.max(0, Math.round(Number(body.dailyRemainingPiasters || 0))),
      monthlyRemainingPiasters: Math.max(0, Math.round(Number(body.monthlyRemainingPiasters || 0))),
      trackingMode: body.trackingMode === 'auto_outgoing' ? 'auto_outgoing' : 'manual',
      sortOrder: Math.max(0, Math.round(Number(body.sortOrder ?? Date.now() % 1000000))),
      updatedAtCairo: now,
      createdAtCairo: now,
    };
    try {
      await setDoc(doc(db, 'workspaces', wsKey, 'walletBankLimits', id), card);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'wallet_bank_limit.create',
        targetType: 'wallet',
        targetRef: id,
        after: { name: card.name, channel: card.channel, unit: card.unit },
      });
      return { card };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/walletBankLimits/${id}`);
    }
  },

  async updateWalletBankLimit(
    requestedWsId: number | null,
    id: string,
    body: {
      name?: string;
      channel?: TransferChannel;
      accountNumber?: string;
      unit?: WalletBankLimitUnit;
      dailyLimitPiasters?: number;
      monthlyLimitPiasters?: number;
      dailyRemainingPiasters?: number;
      monthlyRemainingPiasters?: number;
      trackingMode?: WalletBankTrackingMode;
      sortOrder?: number;
    }
  ): Promise<{ card: WalletBankLimitCard }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.wallets_banks.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const cRef = doc(db, 'workspaces', wsKey, 'walletBankLimits', id);
    const snap = await getDoc(cRef);
    if (!snap.exists()) throw new BusinessError('البطاقة غير موجودة', 404);
    const existing = snap.data() as any;
    const name = body.name !== undefined ? String(body.name).trim().slice(0, 120) : String(existing.name || '');
    if (!name) throw new BusinessError('يرجى إدخال اسم المحفظة أو البنك');
    const updated: WalletBankLimitCard = {
      id: String(existing.id || id),
      workspaceId: Number(existing.workspaceId || wsId),
      name,
      channel: (body.channel ?? existing.channel ?? 'vodafone_cash') as TransferChannel,
      accountNumber:
        body.accountNumber !== undefined
          ? String(body.accountNumber).trim().slice(0, 120)
          : String(existing.accountNumber || ''),
      unit: (body.unit ?? existing.unit) === 'USDT' ? 'USDT' : 'EGP',
      dailyLimitPiasters: Math.max(
        0,
        Math.round(Number(body.dailyLimitPiasters ?? existing.dailyLimitPiasters ?? 0))
      ),
      monthlyLimitPiasters: Math.max(
        0,
        Math.round(Number(body.monthlyLimitPiasters ?? existing.monthlyLimitPiasters ?? 0))
      ),
      dailyRemainingPiasters: Math.max(
        0,
        Math.round(Number(body.dailyRemainingPiasters ?? existing.dailyRemainingPiasters ?? 0))
      ),
      monthlyRemainingPiasters: Math.max(
        0,
        Math.round(Number(body.monthlyRemainingPiasters ?? existing.monthlyRemainingPiasters ?? 0))
      ),
      trackingMode:
        (body.trackingMode ?? existing.trackingMode) === 'auto_outgoing' ? 'auto_outgoing' : 'manual',
      sortOrder: Math.max(0, Math.round(Number(body.sortOrder ?? existing.sortOrder ?? 0))),
      updatedAtCairo: getCairoNow().cairoDisplay,
      createdAtCairo: String(existing.createdAtCairo || getCairoNow().cairoDisplay),
    };
    try {
      await setDoc(cRef, updated);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'wallet_bank_limit.update',
        targetType: 'wallet',
        targetRef: id,
        before: {
          name: existing.name,
          dailyRemainingPiasters: existing.dailyRemainingPiasters,
          monthlyRemainingPiasters: existing.monthlyRemainingPiasters,
        },
        after: {
          name: updated.name,
          dailyRemainingPiasters: updated.dailyRemainingPiasters,
          monthlyRemainingPiasters: updated.monthlyRemainingPiasters,
        },
      });
      return { card: updated };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/walletBankLimits/${id}`);
    }
  },

  async deleteWalletBankLimit(requestedWsId: number | null, id: string): Promise<{ ok: boolean }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.wallets_banks.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const cRef = doc(db, 'workspaces', wsKey, 'walletBankLimits', id);
    const snap = await getDoc(cRef);
    if (!snap.exists()) throw new BusinessError('البطاقة غير موجودة', 404);
    const existing = snap.data() as any;
    try {
      await deleteDoc(cRef);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'wallet_bank_limit.delete',
        targetType: 'wallet',
        targetRef: id,
        before: { name: existing.name, channel: existing.channel },
      });
      return { ok: true };
    } catch (err) {
      throwWrapped(err, OperationType.DELETE, `workspaces/${wsKey}/walletBankLimits/${id}`);
    }
  },

  // ==================== FROZEN FUNDS (100% ISOLATED) ====================
  async listFrozenTransactions(
    requestedWsId: number | null
  ): Promise<{ transactions: FrozenTransaction[] }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, [
      'view.frozen_funds',
      'fin.frozen_funds.manage',
      'view.frozen_stats.usdt',
      'view.frozen_stats.usd',
      'view.frozen_stats.egp',
      'view.frozen_stats.paypal_usd',
    ]);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const validCh = (v: unknown): FrozenChannel =>
      FROZEN_CHANNELS.includes(v as FrozenChannel) ? (v as FrozenChannel) : 'other';
    const validCur = (v: unknown): FrozenCurrency =>
      FROZEN_CURRENCIES.includes(v as FrozenCurrency) ? (v as FrozenCurrency) : 'EGP';
    const validKind = (v: unknown): FrozenTxKind =>
      v === 'outgoing' || v === 'transfer' ? v : 'incoming';

    try {
      const snap = await getDocs(collection(db, 'workspaces', wsKey, 'frozenTransactions'));
      const transactions: FrozenTransaction[] = snap.docs
        .map((d) => {
          const data = d.data() as any;
          const kind = validKind(data.kind);
          const amountCents = Math.max(0, Math.round(Number(data.amountCents || 0)));
          const feeCents = Math.max(0, Math.round(Number(data.feeCents || 0)));
          const netAmountCents = Math.max(0, Math.round(Number(data.netAmountCents ?? amountCents)));
          return {
            id: String(data.id || d.id),
            workspaceId: Number(data.workspaceId || wsId),
            txCode: String(data.txCode || d.id),
            kind,
            channel: validCh(data.channel),
            currency: validCur(data.currency),
            accountLabel: String(data.accountLabel || ''),
            partyName: String(data.partyName || ''),
            amountCents,
            feePercentThousandths: Math.max(0, Math.round(Number(data.feePercentThousandths || 0))),
            feeCents,
            netAmountCents,
            toChannel: kind === 'transfer' && data.toChannel ? validCh(data.toChannel) : null,
            toCurrency: kind === 'transfer' && data.toCurrency ? validCur(data.toCurrency) : null,
            toAccountLabel: String(data.toAccountLabel || ''),
            toAmountCents:
              kind === 'transfer' && data.toAmountCents !== null && data.toAmountCents !== undefined
                ? Math.max(0, Math.round(Number(data.toAmountCents || 0)))
                : null,
            exchangeRateText: String(data.exchangeRateText || ''),
            txDateCairo: String(data.txDateCairo || ''),
            referenceNumber: String(data.referenceNumber || ''),
            notes: String(data.notes || ''),
            createdByUserId: Math.max(1, Math.round(Number(data.createdByUserId || actor.id))),
            createdByUsername: String(data.createdByUsername || ''),
            createdAtCairo: String(data.createdAtCairo || ''),
            createdAtMs: Math.max(0, Math.round(Number(data.createdAtMs || 0))),
          };
        })
        .sort((a, b) => {
          const dateCmp = b.txDateCairo.localeCompare(a.txDateCairo);
          if (dateCmp !== 0) return dateCmp;
          return b.createdAtMs - a.createdAtMs;
        });
      return { transactions };
    } catch (err) {
      throwWrapped(err, OperationType.LIST, `workspaces/${wsKey}/frozenTransactions`);
    }
  },

  async createFrozenTransaction(
    requestedWsId: number | null,
    body: {
      kind: FrozenTxKind;
      channel: FrozenChannel;
      currency: FrozenCurrency;
      accountLabel?: string;
      partyName?: string;
      amountCents: number;
      feePercentThousandths?: number;
      feeCents?: number;
      toChannel?: FrozenChannel | null;
      toCurrency?: FrozenCurrency | null;
      toAccountLabel?: string;
      toAmountCents?: number | null;
      exchangeRateText?: string;
      txDateCairo?: string;
      referenceNumber?: string;
      notes?: string;
    }
  ): Promise<{ transaction: FrozenTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.frozen_funds.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);

    const kind: FrozenTxKind = body.kind === 'outgoing' || body.kind === 'transfer' ? body.kind : 'incoming';
    if (!FROZEN_CHANNELS.includes(body.channel)) throw new BusinessError('الوسيلة غير صالحة');
    if (!FROZEN_CURRENCIES.includes(body.currency)) throw new BusinessError('العملة غير صالحة');

    const amountCents = Math.round(Number(body.amountCents || 0));
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new BusinessError('يرجى إدخال مبلغ صحيح أكبر من صفر');
    }

    let feePercentThousandths = 0;
    let feeCents = 0;
    let netAmountCents = amountCents;
    let toChannel: FrozenChannel | null = null;
    let toCurrency: FrozenCurrency | null = null;
    let toAccountLabel = '';
    let toAmountCents: number | null = null;
    let exchangeRateText = '';

    if (kind === 'incoming') {
      feePercentThousandths =
        body.feePercentThousandths !== undefined
          ? Math.max(0, Math.min(100000, Math.round(Number(body.feePercentThousandths))))
          : FROZEN_DEFAULT_FEE_PERCENT_THOUSANDTHS;
      feeCents = calculateFrozenFeeCents(amountCents, feePercentThousandths);
      netAmountCents = Math.max(0, amountCents - feeCents);
    } else if (kind === 'outgoing') {
      feeCents = Math.max(0, Math.round(Number(body.feeCents || 0)));
      feePercentThousandths = 0;
      netAmountCents = amountCents;
    } else {
      if (!body.toChannel || !FROZEN_CHANNELS.includes(body.toChannel)) {
        throw new BusinessError('يرجى اختيار وسيلة الوجهة للتحويل الداخلي');
      }
      if (!body.toCurrency || !FROZEN_CURRENCIES.includes(body.toCurrency)) {
        throw new BusinessError('يرجى اختيار عملة الوجهة للتحويل الداخلي');
      }
      const parsedTo = Math.round(Number(body.toAmountCents || 0));
      if (!Number.isSafeInteger(parsedTo) || parsedTo <= 0) {
        throw new BusinessError('يرجى إدخال المبلغ المستلم في الوجهة');
      }
      toChannel = body.toChannel;
      toCurrency = body.toCurrency;
      toAccountLabel = String(body.toAccountLabel || '').trim().slice(0, 160);
      toAmountCents = parsedTo;
      feeCents = Math.max(0, Math.round(Number(body.feeCents || 0)));
      feePercentThousandths = 0;
      netAmountCents = amountCents;
      exchangeRateText = (
        String(body.exchangeRateText || '').trim() ||
        computeImpliedRateText(amountCents, body.currency, parsedTo, toCurrency)
      ).slice(0, 120);
    }

    const prefix = kind === 'incoming' ? 'FZI' : kind === 'outgoing' ? 'FZO' : 'FZT';
    const existingSnap = await getDocs(collection(db, 'workspaces', wsKey, 'frozenTransactions'));
    let maxSeq = 0;
    existingSnap.docs.forEach((d) => {
      const code = String((d.data() as any)?.txCode || '');
      if (code.startsWith(`${prefix}-`)) {
        const num = Number(code.slice(prefix.length + 1));
        if (Number.isFinite(num) && num > maxSeq) maxSeq = num;
      }
    });
    const txCode = `${prefix}-${String(maxSeq + 1).padStart(4, '0')}`;
    const nowInfo = getCairoNow();
    const id = `fz_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const transaction: FrozenTransaction = {
      id,
      workspaceId: wsId,
      txCode,
      kind,
      channel: body.channel,
      currency: body.currency,
      accountLabel: String(body.accountLabel || '').trim().slice(0, 160),
      partyName: String(body.partyName || '').trim().slice(0, 160),
      amountCents,
      feePercentThousandths,
      feeCents,
      netAmountCents,
      toChannel,
      toCurrency,
      toAccountLabel,
      toAmountCents,
      exchangeRateText,
      txDateCairo: String(body.txDateCairo || nowInfo.cairoDisplay).trim().slice(0, 32) || nowInfo.cairoDisplay,
      referenceNumber: String(body.referenceNumber || '').trim().slice(0, 120),
      notes: String(body.notes || '').trim().slice(0, 1000),
      createdByUserId: actor.id,
      createdByUsername: actor.username.slice(0, 64),
      createdAtCairo: nowInfo.cairoDisplay,
      createdAtMs: Date.now(),
    };

    try {
      await setDoc(doc(db, 'workspaces', wsKey, 'frozenTransactions', id), transaction);
      return { transaction };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/frozenTransactions/${id}`);
    }
  },

  async updateFrozenTransaction(
    requestedWsId: number | null,
    id: string,
    body: {
      channel?: FrozenChannel;
      currency?: FrozenCurrency;
      accountLabel?: string;
      partyName?: string;
      amountCents?: number;
      feePercentThousandths?: number;
      feeCents?: number;
      toChannel?: FrozenChannel | null;
      toCurrency?: FrozenCurrency | null;
      toAccountLabel?: string;
      toAmountCents?: number | null;
      exchangeRateText?: string;
      txDateCairo?: string;
      referenceNumber?: string;
      notes?: string;
    }
  ): Promise<{ transaction: FrozenTransaction }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.frozen_funds.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const ref = doc(db, 'workspaces', wsKey, 'frozenTransactions', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new BusinessError('العملية غير موجودة', 404);
    const existing = snap.data() as FrozenTransaction;

    const kind = existing.kind;
    const channel = body.channel ?? existing.channel;
    const currency = body.currency ?? existing.currency;
    if (!FROZEN_CHANNELS.includes(channel)) throw new BusinessError('الوسيلة غير صالحة');
    if (!FROZEN_CURRENCIES.includes(currency)) throw new BusinessError('العملة غير صالحة');

    const amountCents = Math.round(Number(body.amountCents ?? existing.amountCents));
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new BusinessError('يرجى إدخال مبلغ صحيح أكبر من صفر');
    }

    let feePercentThousandths = existing.feePercentThousandths;
    let feeCents = existing.feeCents;
    let netAmountCents = existing.netAmountCents;
    let toChannel: FrozenChannel | null = existing.toChannel ?? null;
    let toCurrency: FrozenCurrency | null = existing.toCurrency ?? null;
    let toAccountLabel = existing.toAccountLabel || '';
    let toAmountCents: number | null = existing.toAmountCents ?? null;
    let exchangeRateText = existing.exchangeRateText || '';

    if (kind === 'incoming') {
      feePercentThousandths =
        body.feePercentThousandths !== undefined
          ? Math.max(0, Math.min(100000, Math.round(Number(body.feePercentThousandths))))
          : existing.feePercentThousandths;
      feeCents = calculateFrozenFeeCents(amountCents, feePercentThousandths);
      netAmountCents = Math.max(0, amountCents - feeCents);
    } else if (kind === 'outgoing') {
      feePercentThousandths = 0;
      feeCents = Math.max(0, Math.round(Number(body.feeCents ?? existing.feeCents ?? 0)));
      netAmountCents = amountCents;
    } else {
      toChannel = (body.toChannel ?? existing.toChannel) as FrozenChannel | null;
      toCurrency = (body.toCurrency ?? existing.toCurrency) as FrozenCurrency | null;
      if (!toChannel || !FROZEN_CHANNELS.includes(toChannel)) {
        throw new BusinessError('يرجى اختيار وسيلة الوجهة للتحويل الداخلي');
      }
      if (!toCurrency || !FROZEN_CURRENCIES.includes(toCurrency)) {
        throw new BusinessError('يرجى اختيار عملة الوجهة للتحويل الداخلي');
      }
      const parsedTo = Math.round(Number(body.toAmountCents ?? existing.toAmountCents ?? 0));
      if (!Number.isSafeInteger(parsedTo) || parsedTo <= 0) {
        throw new BusinessError('يرجى إدخال المبلغ المستلم في الوجهة');
      }
      toAmountCents = parsedTo;
      toAccountLabel =
        body.toAccountLabel !== undefined
          ? String(body.toAccountLabel).trim().slice(0, 160)
          : String(existing.toAccountLabel || '').slice(0, 160);
      feePercentThousandths = 0;
      feeCents = Math.max(0, Math.round(Number(body.feeCents ?? existing.feeCents ?? 0)));
      netAmountCents = amountCents;
      exchangeRateText = (
        (body.exchangeRateText !== undefined ? String(body.exchangeRateText).trim() : '') ||
        computeImpliedRateText(amountCents, currency, parsedTo, toCurrency)
      ).slice(0, 120);
    }

    const updated: FrozenTransaction = {
      id: existing.id,
      workspaceId: Number(existing.workspaceId || wsId),
      txCode: existing.txCode,
      kind,
      channel,
      currency,
      accountLabel:
        body.accountLabel !== undefined
          ? String(body.accountLabel).trim().slice(0, 160)
          : String(existing.accountLabel || '').slice(0, 160),
      partyName:
        body.partyName !== undefined
          ? String(body.partyName).trim().slice(0, 160)
          : String(existing.partyName || '').slice(0, 160),
      amountCents,
      feePercentThousandths,
      feeCents,
      netAmountCents,
      toChannel,
      toCurrency,
      toAccountLabel,
      toAmountCents,
      exchangeRateText,
      txDateCairo:
        body.txDateCairo !== undefined
          ? String(body.txDateCairo).trim().slice(0, 32) || existing.txDateCairo
          : existing.txDateCairo,
      referenceNumber:
        body.referenceNumber !== undefined
          ? String(body.referenceNumber).trim().slice(0, 120)
          : String(existing.referenceNumber || '').slice(0, 120),
      notes:
        body.notes !== undefined
          ? String(body.notes).trim().slice(0, 1000)
          : String(existing.notes || '').slice(0, 1000),
      createdByUserId: existing.createdByUserId,
      createdByUsername: existing.createdByUsername,
      createdAtCairo: existing.createdAtCairo,
      createdAtMs: existing.createdAtMs,
    };

    try {
      await setDoc(ref, updated);
      return { transaction: updated };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/frozenTransactions/${id}`);
    }
  },

  async deleteFrozenTransaction(requestedWsId: number | null, id: string): Promise<{ ok: boolean }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.frozen_funds.manage']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const ref = doc(db, 'workspaces', wsKey, 'frozenTransactions', id);
    const snap = await getDoc(ref);
    if (!snap.exists()) throw new BusinessError('العملية غير موجودة', 404);
    try {
      await deleteDoc(ref);
      return { ok: true };
    } catch (err) {
      throwWrapped(err, OperationType.DELETE, `workspaces/${wsKey}/frozenTransactions/${id}`);
    }
  },

  async listRecipients(requestedWsId: number | null): Promise<{ recipients: RecipientRecord[] }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['view.incoming', 'view.outgoing', 'op.incoming.create', 'op.outgoing.create', 'op.recipient.manage', 'view.reports']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const [rawRecs, out] = await Promise.all([fetchRawRecipients(wsId), fetchRawOutgoing(wsId)]);
    const approvedOut = out.filter((o) => o.status === 'approved' && o.entryKind === 'normal');
    const recipients: RecipientRecord[] = rawRecs.map((r) => {
      const matched = approvedOut.filter(
        (o) => o.recipientName === r.name || (r.phone && o.recipientPhone === r.phone)
      );
      const rawRole = r.role;
      const role: 'sender' | 'recipient' | 'both' | undefined =
        rawRole === 'sender' || rawRole === 'recipient' || rawRole === 'both' ? rawRole : undefined;
      const rawMethod = r.defaultProfitMethod;
      const defaultProfitMethod: ProfitMethod | null =
        rawMethod === 'percentage' || rawMethod === 'fixed' || rawMethod === 'none' ? rawMethod : null;
      return {
        id: Number(r.id),
        name: String(r.name),
        phone: String(r.phone || ''),
        preferredChannel: r.preferredChannel as TransferChannel,
        notes: String(r.notes || ''),
        ...(role ? { role } : {}),
        ...(defaultProfitMethod !== null ? { defaultProfitMethod } : {}),
        ...(r.defaultProfitPercentThousandths != null && Number.isFinite(Number(r.defaultProfitPercentThousandths))
          ? { defaultProfitPercentThousandths: Math.trunc(Number(r.defaultProfitPercentThousandths)) }
          : {}),
        ...(r.defaultProfitFixedPiasters != null && Number.isFinite(Number(r.defaultProfitFixedPiasters))
          ? { defaultProfitFixedPiasters: Math.trunc(Number(r.defaultProfitFixedPiasters)) }
          : {}),
        totalSentPiasters: matched.reduce((a, m) => a + m.amountPiasters, 0),
        transferCount: matched.length,
        createdAtCairo: String(r.createdAtCairo || ''),
      };
    });
    return { recipients };
  },

  async createRecipient(
    requestedWsId: number | null,
    body: {
      name: string;
      phone: string;
      preferredChannel: TransferChannel;
      notes: string;
      role?: 'sender' | 'recipient' | 'both';
      defaultProfitMethod?: ProfitMethod | null;
      defaultProfitPercentThousandths?: number | null;
      defaultProfitFixedPiasters?: number | null;
    }
  ): Promise<{ recipient: RecipientRecord }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['op.recipient.manage', 'op.outgoing.create', 'op.incoming.create']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const name = (body.name || '').trim().slice(0, 120);
    if (!name) throw new BusinessError('اسم العميل / المستلم مطلوب');
    const channel = VALID_CHANNELS.includes(body.preferredChannel) ? body.preferredChannel : 'instapay';
    const role: 'sender' | 'recipient' | 'both' =
      body.role === 'sender' || body.role === 'recipient' || body.role === 'both' ? body.role : 'both';
    const defaultProfitMethod: ProfitMethod | null =
      body.defaultProfitMethod === 'percentage' ||
      body.defaultProfitMethod === 'fixed' ||
      body.defaultProfitMethod === 'none'
        ? body.defaultProfitMethod
        : null;
    const defaultProfitPercentThousandths =
      defaultProfitMethod === 'percentage' &&
      body.defaultProfitPercentThousandths != null &&
      Number.isInteger(body.defaultProfitPercentThousandths) &&
      body.defaultProfitPercentThousandths >= 0
        ? body.defaultProfitPercentThousandths
        : null;
    const defaultProfitFixedPiasters =
      defaultProfitMethod === 'fixed' &&
      body.defaultProfitFixedPiasters != null &&
      Number.isInteger(body.defaultProfitFixedPiasters) &&
      body.defaultProfitFixedPiasters >= 0
        ? body.defaultProfitFixedPiasters
        : null;
    const nowCairo = getCairoNow().cairoDisplay;
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextRecipientId || 1);
        const rDoc: {
          id: number;
          workspaceId: number;
          name: string;
          phone: string;
          preferredChannel: TransferChannel;
          notes: string;
          role: 'sender' | 'recipient' | 'both';
          defaultProfitMethod: ProfitMethod | null;
          defaultProfitPercentThousandths: number | null;
          defaultProfitFixedPiasters: number | null;
          createdAtCairo: string;
        } = {
          id: nextId,
          workspaceId: wsId,
          name,
          phone: (body.phone || '').trim().slice(0, 64),
          preferredChannel: channel,
          notes: (body.notes || '').trim().slice(0, 500),
          role,
          defaultProfitMethod,
          defaultProfitPercentThousandths,
          defaultProfitFixedPiasters,
          createdAtCairo: nowCairo,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'recipients', String(nextId)), rDoc);
        tx.update(wsRef, { nextRecipientId: nextId + 1 });
        return rDoc;
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'recipient.create',
        targetType: 'recipient',
        targetRef: name,
      });
      return {
        recipient: {
          ...created,
          totalSentPiasters: 0,
          transferCount: 0,
        },
      };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/recipients`);
    }
  },

  async listAdjustments(requestedWsId: number | null): Promise<{ adjustments: ReconciliationAdjustment[] }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['view.wallets', 'view.reconciliation', 'view.reports', 'view.monthly_stats', 'fin.reversal.create', 'fin.adjustment.approve']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const rows = await fetchRawAdjustments(wsId);
    rows.sort((a, b) => b.id - a.id);
    return { adjustments: rows };
  },

  async createAdjustment(
    requestedWsId: number | null,
    body: { walletId: number; actualBalancePiasters: number; reason: string; approveImmediately: boolean }
  ): Promise<{ adjustment: ReconciliationAdjustment }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.reversal.create']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const reason = (body.reason || '').trim().slice(0, 500);
    if (!reason) throw new BusinessError('يجب كتابة سبب التسوية لتوثيقه في سجل التدقيق');
    if (!Number.isInteger(body.actualBalancePiasters)) throw new BusinessError('الرصيد الفعلي غير صالح');

    const [settings, rawWallets, inc, out, adj, cols] = await Promise.all([
      fetchGlobalSettings(),
      fetchRawWallets(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawAdjustments(wsId),
      fetchRawCollections(wsId),
    ]);
    const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
    const wallet = wallets.find((w) => w.id === body.walletId);
    if (!wallet) throw new BusinessError('المحفظة غير موجودة', 404);

    const bookAtCheck = wallet.bookBalancePiasters;
    const diff = body.actualBalancePiasters - bookAtCheck;
    const canApproveDirectly =
      !settings.dualApprovalEnabled ||
      (Boolean(body.approveImmediately) && userHasPermission(actor, 'fin.adjustment.approve'));
    const status = canApproveDirectly ? 'approved' : 'pending';
    const nowCairo = getCairoNow().cairoDisplay;
    const wsRef = doc(db, 'workspaces', wsKey);

    try {
      const created = await runTransaction(db, async (tx) => {
        const wsSnap = await tx.get(wsRef);
        if (!wsSnap.exists()) throw new BusinessError('مساحة العمل غير موجودة', 404);
        const nextId = Number(wsSnap.data()?.nextAdjustmentId || 1);
        const adjDoc: ReconciliationAdjustment & { workspaceId: number } = {
          id: nextId,
          workspaceId: wsId,
          adjustmentCode: padCode('ADJ', nextId),
          walletId: wallet.id,
          walletName: wallet.name.slice(0, 120),
          bookBalanceAtCheckPiasters: bookAtCheck,
          actualBalancePiasters: body.actualBalancePiasters,
          differencePiasters: diff,
          adjustmentPiasters: diff,
          reason,
          status,
          createdByUserId: actor.id,
          createdByUsername: actor.username,
          createdAtCairo: nowCairo,
          approvedByUserId: status === 'approved' ? actor.id : null,
          approvedByUsername: status === 'approved' ? actor.username : null,
          approvedAtCairo: status === 'approved' ? nowCairo : null,
        };
        tx.set(doc(db, 'workspaces', wsKey, 'reconciliationAdjustments', String(nextId)), adjDoc);
        tx.update(wsRef, { nextAdjustmentId: nextId + 1 });
        return adjDoc;
      });
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: status === 'approved' ? 'reconciliation.create_approved' : 'reconciliation.create_pending',
        targetType: 'reconciliation_adjustment',
        targetRef: created.adjustmentCode,
        after: { walletId: wallet.id, adjustmentPiasters: diff, status },
        reason,
      });
      return { adjustment: created };
    } catch (err) {
      throwWrapped(err, OperationType.CREATE, `workspaces/${wsKey}/reconciliationAdjustments`);
    }
  },

  async approveAdjustment(
    requestedWsId: number | null,
    id: number
  ): Promise<{ adjustment: ReconciliationAdjustment }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['fin.adjustment.approve']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const adjRef = doc(db, 'workspaces', wsKey, 'reconciliationAdjustments', String(id));
    const snap = await getDoc(adjRef);
    if (!snap.exists()) throw new BusinessError('التسوية غير موجودة', 404);
    const existing = snap.data() as any;
    if (existing.status === 'approved') throw new BusinessError('التسوية معتمدة بالفعل');
    const nowCairo = getCairoNow().cairoDisplay;
    const updated: ReconciliationAdjustment & { workspaceId: number } = {
      ...existing,
      workspaceId: wsId,
      status: 'approved',
      approvedByUserId: actor.id,
      approvedByUsername: actor.username,
      approvedAtCairo: nowCairo,
    };
    try {
      await setDoc(adjRef, updated);
      await appendAuditLog({
        workspaceId: wsId,
        userId: actor.id,
        username: actor.username,
        actionType: 'reconciliation.approve',
        targetType: 'reconciliation_adjustment',
        targetRef: existing.adjustmentCode,
        before: { status: 'pending' },
        after: { status: 'approved', adjustmentPiasters: existing.adjustmentPiasters },
      });
      return { adjustment: updated };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `workspaces/${wsKey}/reconciliationAdjustments/${id}`);
    }
  },

  async listAuditLogs(requestedWsId: number | null): Promise<{ logs: AuditLogEntry[] }> {
    const actor = await getCurrentActorDoc();
    assertPerm(actor, ['view.audit']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const path = `workspaces/${wsDocId(wsId)}/auditLogs`;
    try {
      if (actor.isSuperAdmin) {
        const q = query(collection(db, path), orderBy('id', 'desc'), limit(300));
        const snap = await getDocs(q);
        return { logs: snap.docs.map((d) => d.data() as AuditLogEntry) };
      }
      // Non-super-admins must never receive login/logout session entries of other users
      const q = query(
        collection(db, path),
        where('targetType', 'in', [...NON_SESSION_AUDIT_TARGET_TYPES]),
        limit(400)
      );
      const snap = await getDocs(q);
      const logs = snap.docs
        .map((d) => d.data() as AuditLogEntry)
        .filter((l) => l.targetType !== 'session' && l.actionType !== 'auth.login' && l.actionType !== 'auth.logout')
        .sort((a, b) => b.id - a.id)
        .slice(0, 300);
      return { logs };
    } catch (err) {
      throwWrapped(err, OperationType.LIST, path);
    }
  },

  async listLoginLogs(requestedWsId: number | null): Promise<{
    logs: LoginLogEntry[];
    canViewAll: boolean;
    workspaces: { id: number; label: string }[];
  }> {
    const actor = await getCurrentActorDoc();

    const mapLegacyAuditToLogin = (d: any, wid: number, fallbackUid = ''): LoginLogEntry => {
      const createdAtCairo = String(d.createdAtCairo || '');
      return {
        id: `legacy_${wid}_${String(d.id || '')}`,
        workspaceId: wid,
        userId: Number(d.userId || 0),
        userUid: fallbackUid,
        username: String(d.username || ''),
        fullName: '',
        actionType: d.actionType === 'auth.logout' ? 'auth.logout' : 'auth.login',
        clientInfo: String(d.clientInfo || ''),
        outcome: d.outcome === 'denied' ? 'denied' : 'success',
        createdAtCairo,
        createdAtMs: parseCairoDisplayToMs(createdAtCairo),
      };
    };

    // Only the Super Admin can view login logs of other accounts (sub-supervisors & isolated branches)
    if (isMainSuperAdmin(actor)) {
      try {
        const [usersSnap, wsSnap] = await Promise.all([
          getDocs(query(collection(db, 'users'), limit(250))),
          getDocs(query(collection(db, 'workspaces'), limit(150))),
        ]);
        const userByUid = new Map<string, AuthUser & { uid: string }>();
        const userById = new Map<number, AuthUser & { uid: string }>();
        for (const uDoc of usersSnap.docs) {
          const mapped = { ...mapUserDoc(uDoc.data()), uid: uDoc.id };
          userByUid.set(uDoc.id, mapped);
          userById.set(mapped.id, mapped);
        }

        const wsOwnerUidMap = new Map<number, string>();
        const wsLabelMap = new Map<number, string>();
        const allWsIds = new Set<number>([1]);
        for (const wDoc of wsSnap.docs) {
          const wd = wDoc.data() as any;
          const wid = Number(wd.workspaceId || 0);
          if (!wid) continue;
          allWsIds.add(wid);
          const ownerUid = String(wd.ownerUid || '');
          wsOwnerUidMap.set(wid, ownerUid);
          if (wid === 1) {
            wsLabelMap.set(1, 'الحساب الرئيسي');
          } else {
            const owner = userByUid.get(ownerUid);
            wsLabelMap.set(wid, owner?.fullName ? `فرع مستقل: ${owner.fullName}` : String(wd.name || `فرع #${wid}`));
          }
        }
        if (!wsLabelMap.has(1)) wsLabelMap.set(1, 'الحساب الرئيسي');

        const inspectedWs =
          requestedWsId && Number.isInteger(requestedWsId) && requestedWsId > 1 ? requestedWsId : null;
        const targetWsIds = inspectedWs ? [inspectedWs] : Array.from(allWsIds).sort((a, b) => a - b);

        const byKey = new Map<string, LoginLogEntry>();
        await Promise.all(
          targetWsIds.map(async (wid) => {
            const wsKey = wsDocId(wid);
            const [newSnap, legLoginSnap, legLogoutSnap] = await Promise.all([
              getDocs(query(collection(db, `workspaces/${wsKey}/loginLogs`), orderBy('createdAtMs', 'desc'), limit(80))).catch(
                () => ({ docs: [] as any[] })
              ),
              getDocs(
                query(collection(db, `workspaces/${wsKey}/auditLogs`), where('actionType', '==', 'auth.login'), limit(80))
              ).catch(() => ({ docs: [] as any[] })),
              getDocs(
                query(collection(db, `workspaces/${wsKey}/auditLogs`), where('actionType', '==', 'auth.logout'), limit(40))
              ).catch(() => ({ docs: [] as any[] })),
            ]);

            const rawEntries: LoginLogEntry[] = [
              ...newSnap.docs.map((d) => d.data() as LoginLogEntry),
              ...legLoginSnap.docs.map((d) => mapLegacyAuditToLogin(d.data(), wid)),
              ...legLogoutSnap.docs.map((d) => mapLegacyAuditToLogin(d.data(), wid)),
            ];

            for (const entry of rawEntries) {
              const matchedUser =
                (entry.userUid ? userByUid.get(entry.userUid) : undefined) || userById.get(entry.userId);
              const ownerUid = wsOwnerUidMap.get(wid) || '';
              let roleCategory: LoginLogRoleCategory = 'main_sub';
              if (matchedUser?.isSuperAdmin || (wid === 1 && entry.userId === 1)) {
                roleCategory = 'super_admin';
              } else if (wid === 1) {
                roleCategory = 'main_sub';
              } else if (
                (matchedUser?.uid && matchedUser.uid === ownerUid) ||
                (entry.userUid && entry.userUid === ownerUid)
              ) {
                roleCategory = 'branch_owner';
              } else {
                roleCategory = 'branch_sub';
              }
              byKey.set(`${wid}:${entry.id}`, {
                ...entry,
                fullName: matchedUser?.fullName || entry.fullName || entry.username,
                accountLabel: wsLabelMap.get(wid) || (wid === 1 ? 'الحساب الرئيسي' : `فرع #${wid}`),
                roleCategory,
              });
            }
          })
        );

        const logs = Array.from(byKey.values())
          .sort((a, b) => b.createdAtMs - a.createdAtMs || b.createdAtCairo.localeCompare(a.createdAtCairo))
          .slice(0, 200);
        const workspaces = Array.from(allWsIds)
          .sort((a, b) => a - b)
          .map((id) => ({ id, label: wsLabelMap.get(id) || `فرع #${id}` }));
        return { logs, canViewAll: true, workspaces };
      } catch (err) {
        throwWrapped(err, OperationType.LIST, 'workspaces');
      }
    }

    // Sub-supervisors & isolated branch accounts: strictly own login/logout logs only
    const wsKey = wsDocId(actor.workspaceId);
    const loginPath = `workspaces/${wsKey}/loginLogs`;
    const auditPath = `workspaces/${wsKey}/auditLogs`;
    try {
      const [newSnap, legLoginSnap, legLogoutSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, loginPath),
            where('userUid', '==', actor.uid),
            where('userId', '==', actor.id),
            limit(150)
          )
        ),
        getDocs(
          query(
            collection(db, auditPath),
            where('userId', '==', actor.id),
            where('actionType', '==', 'auth.login'),
            limit(100)
          )
        ).catch(() => ({ docs: [] as any[] })),
        getDocs(
          query(
            collection(db, auditPath),
            where('userId', '==', actor.id),
            where('actionType', '==', 'auth.logout'),
            limit(100)
          )
        ).catch(() => ({ docs: [] as any[] })),
      ]);

      const byId = new Map<string, LoginLogEntry>();
      for (const d of newSnap.docs) {
        const entry = d.data() as LoginLogEntry;
        byId.set(entry.id, { ...entry, fullName: actor.fullName || entry.fullName || actor.username });
      }
      for (const snap of [legLoginSnap, legLogoutSnap]) {
        for (const d of snap.docs) {
          const entry = mapLegacyAuditToLogin(d.data(), actor.workspaceId, actor.uid);
          byId.set(entry.id, { ...entry, fullName: actor.fullName || actor.username });
        }
      }
      const logs = Array.from(byId.values())
        .sort((a, b) => b.createdAtMs - a.createdAtMs || b.createdAtCairo.localeCompare(a.createdAtCairo))
        .slice(0, 150);
      return { logs, canViewAll: false, workspaces: [] };
    } catch (err) {
      throwWrapped(err, OperationType.LIST, loginPath);
    }
  },

  async listUsers(): Promise<{
    users: (AuthUser & {
      branchStats?: {
        walletCount: number;
        bookBalancePiasters: number;
        netBalanceAfterProfitPiasters: number;
        incomingPiasters: number;
        outgoingPiasters: number;
      };
    })[];
  }> {
    const actor = await getCurrentActorDoc();

    if (isMainSuperAdmin(actor)) {
      try {
        const [snap, wsSnap] = await Promise.all([
          getDocs(query(collection(db, 'users'), limit(250))),
          getDocs(query(collection(db, 'workspaces'), limit(150))),
        ]);
        const wsOwnerUidMap = new Map<number, string>();
        for (const wDoc of wsSnap.docs) {
          const wd = wDoc.data() as any;
          if (wd.workspaceId) wsOwnerUidMap.set(Number(wd.workspaceId), String(wd.ownerUid || ''));
        }

        const rawUsers = snap.docs.map((d) => {
          const mapped = mapUserDoc(d.data());
          const ownerUid = wsOwnerUidMap.get(mapped.workspaceId) || '';
          const isBranchOwner =
            !mapped.isSuperAdmin && mapped.accountScope === 'isolated_branch' && mapped.workspaceId > 1 && ownerUid === d.id;
          return { ...mapped, uid: d.id, isBranchOwner };
        });

        const ownerNameByWs = new Map<number, string>();
        for (const u of rawUsers) {
          if (u.isBranchOwner) ownerNameByWs.set(u.workspaceId, u.fullName || u.username);
        }

        rawUsers.sort((a, b) => a.workspaceId - b.workspaceId || a.id - b.id);

        const isolatedIds = [...new Set(rawUsers.filter((u) => u.isBranchOwner).map((u) => u.workspaceId))];
        const statsMap = new Map<
          number,
          {
            walletCount: number;
            bookBalancePiasters: number;
            netBalanceAfterProfitPiasters: number;
            incomingPiasters: number;
            outgoingPiasters: number;
          }
        >();

        await Promise.all(
          isolatedIds.map(async (wid) => {
            const [rawWallets, inc, out, adj, cols] = await Promise.all([
              fetchRawWallets(wid),
              fetchRawIncoming(wid),
              fetchRawOutgoing(wid),
              fetchRawAdjustments(wid),
              fetchRawCollections(wid),
            ]);
            const wallets = computeWalletsWithStats(rawWallets, inc, out, adj, cols);
            const summary = computeSummaryFromData(wallets, inc, out, adj, cols);
            statsMap.set(wid, {
              walletCount: wallets.length,
              bookBalancePiasters: summary.availableBookBalancePiasters,
              netBalanceAfterProfitPiasters: summary.netAvailableAfterProfitPiasters,
              incomingPiasters: summary.totalIncomingPiasters,
              outgoingPiasters: summary.totalOutgoingPiasters,
            });
          })
        );

        return {
          users: rawUsers.map((u) =>
            u.isBranchOwner
              ? { ...u, branchStats: statsMap.get(u.workspaceId) }
              : u.accountScope === 'isolated_branch' && u.workspaceId > 1
              ? { ...u, branchOwnerName: ownerNameByWs.get(u.workspaceId) || `فرع #${u.workspaceId}` }
              : u
          ),
        };
      } catch (err) {
        throwWrapped(err, OperationType.LIST, 'users');
      }
    }

    if (isIsolatedBranchAdmin(actor)) {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'users'),
            where('workspaceId', '==', actor.workspaceId),
            where('accountScope', '==', 'isolated_branch'),
            where('isSuperAdmin', '==', false),
            limit(100)
          )
        );
        const subUsers = snap.docs
          .filter((d) => d.id !== actor.uid)
          .map((d) => ({
            ...mapUserDoc(d.data()),
            uid: d.id,
            isBranchOwner: false,
            branchOwnerName: actor.fullName || actor.username,
          }))
          .sort((a, b) => a.id - b.id);
        return { users: subUsers };
      } catch (err) {
        throwWrapped(err, OperationType.LIST, 'users');
      }
    }

    throw new BusinessError('إدارة المشرفين متاحة للمدير العام أو صاحب الحساب المستقل فقط', 403);
  },

  async createUser(body: {
    username: string;
    fullName: string;
    contactInfo: string;
    password: string;
    mustChangePassword: boolean;
    accountScope: AccountScope;
    permissions: PermissionKey[];
  }): Promise<{ user: AuthUser }> {
    const actor = await getCurrentActorDoc();
    const isMainAdmin = isMainSuperAdmin(actor);
    const isBranchAdmin = isIsolatedBranchAdmin(actor);
    if (!isMainAdmin && !isBranchAdmin) {
      throw new BusinessError('إضافة المشرفين متاحة للمدير العام أو صاحب الحساب المستقل فقط', 403);
    }

    const username = (body.username || '').trim();
    const fullName = (body.fullName || '').trim().slice(0, 120);
    const contactInfo = (body.contactInfo || '').trim().slice(0, 200);
    const password = body.password || '';
    const accountScope: AccountScope = isBranchAdmin
      ? 'isolated_branch'
      : body.accountScope === 'isolated_branch'
      ? 'isolated_branch'
      : 'shared_main';

    if (!/^[a-zA-Z0-9_.\-]{3,50}$/.test(username)) {
      throw new BusinessError('اسم المستخدم يجب أن يكون 3 أحرف على الأقل (أحرف إنجليزية وأرقام فقط)');
    }
    if (!fullName) throw new BusinessError('الاسم الكامل مطلوب');
    if (password.length < 6) throw new BusinessError('كلمة المرور يجب أن تكون 6 أحرف على الأقل');

    // Check local duplicates before invoking Firebase Auth (Firebase Auth guarantees global uniqueness)
    if (isMainAdmin) {
      const existingSnap = await getDocs(query(collection(db, 'users'), limit(250)));
      if (existingSnap.docs.some((d) => String(d.data()?.username || '').toLowerCase() === username.toLowerCase())) {
        throw new BusinessError('اسم المستخدم مستخدم بالفعل', 409);
      }
    } else {
      const branchSnap = await getDocs(
        query(
          collection(db, 'users'),
          where('workspaceId', '==', actor.workspaceId),
          where('accountScope', '==', 'isolated_branch'),
          where('isSuperAdmin', '==', false),
          limit(100)
        )
      );
      if (branchSnap.docs.some((d) => String(d.data()?.username || '').toLowerCase() === username.toLowerCase())) {
        throw new BusinessError('اسم المستخدم مستخدم بالفعل', 409);
      }
    }

    const validSet = new Set<string>(ALL_PERMISSION_KEYS);
    const actorPermSet = new Set<string>(actor.permissions);
    const requestedPerms = Array.from(
      new Set(
        (Array.isArray(body.permissions) ? body.permissions : []).filter(
          (p): p is PermissionKey =>
            validSet.has(p) && !p.startsWith('admin.') && (isMainAdmin || actorPermSet.has(p))
        )
      )
    );

    // Create Firebase Auth account on isolated secondary app so the creator's session stays signed in
    const secAppName = `sup-creator-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const secApp = initializeApp(firebaseConfig, secAppName);
    const secAuth = getAuth(secApp);
    let createdAuthUser: any = null;
    let newUid: string;
    try {
      const cred = await createUserWithEmailAndPassword(secAuth, usernameToAuthEmail(username), password);
      createdAuthUser = cred.user;
      newUid = cred.user.uid;
    } catch (err) {
      await deleteApp(secApp).catch(() => {});
      mapFirebaseAuthError(err);
    }

    const nowCairo = getCairoNow().cairoDisplay;

    try {
      let createdUser: AuthUser;
      if (isBranchAdmin) {
        const wsRef = doc(db, 'workspaces', wsDocId(actor.workspaceId));
        createdUser = await runTransaction(db, async (tx) => {
          const wsSnap = await tx.get(wsRef);
          if (!wsSnap.exists()) {
            throw new BusinessError('مساحة عمل الحساب المستقل غير موجودة', 404);
          }
          const wsData = wsSnap.data() as any;
          if (String(wsData.ownerUid || '') !== actor.uid) {
            throw new BusinessError('فقط صاحب الحساب المستقل يمكنه إضافة مشرفين فرعيين له', 403);
          }
          const seq = Number(wsData.nextSubUserSeq || 1);
          const numericId = actor.workspaceId * 1_000_000 + seq;
          const userDoc = {
            uid: newUid,
            numericId,
            username,
            fullName,
            contactInfo,
            isSuperAdmin: false,
            isActive: true,
            mustChangePassword: Boolean(body.mustChangePassword),
            accountScope: 'isolated_branch' as const,
            workspaceId: actor.workspaceId,
            permissions: requestedPerms,
            lastLoginCairo: '',
            createdAtCairo: nowCairo,
          };
          tx.set(doc(db, 'users', newUid), userDoc);
          tx.update(wsRef, { nextSubUserSeq: seq + 1 });
          return { ...mapUserDoc(userDoc), uid: newUid, isBranchOwner: false, branchOwnerName: actor.fullName };
        });
      } else {
        const metaRef = doc(db, 'system', 'meta');
        createdUser = await runTransaction(db, async (tx) => {
          const metaSnap = await tx.get(metaRef);
          const metaData = metaSnap.exists()
            ? (metaSnap.data() as any)
            : { nextUserNumericId: 2, nextWorkspaceId: 2 };
          const numericId = Number(metaData.nextUserNumericId || 2);
          const nextWsId = Number(metaData.nextWorkspaceId || 2);
          const targetWorkspaceId = accountScope === 'isolated_branch' ? nextWsId : 1;

          const userDoc = {
            uid: newUid,
            numericId,
            username,
            fullName,
            contactInfo,
            isSuperAdmin: false,
            isActive: true,
            mustChangePassword: Boolean(body.mustChangePassword),
            accountScope,
            workspaceId: targetWorkspaceId,
            permissions: requestedPerms,
            lastLoginCairo: '',
            createdAtCairo: nowCairo,
          };

          tx.set(doc(db, 'users', newUid), userDoc);
          tx.set(metaRef, {
            nextUserNumericId: numericId + 1,
            nextWorkspaceId: accountScope === 'isolated_branch' ? nextWsId + 1 : nextWsId,
          });

          if (accountScope === 'isolated_branch') {
            const branchWsKey = wsDocId(targetWorkspaceId);
            tx.set(doc(db, 'workspaces', branchWsKey), {
              workspaceId: targetWorkspaceId,
              name: `فرع ${fullName}`.slice(0, 120),
              ownerUid: newUid,
              nextWalletId: 2,
              nextRecipientId: 1,
              nextIncomingId: 1,
              nextOutgoingId: 1,
              nextCollectionId: 1,
              nextAdjustmentId: 1,
              nextAuditLogId: 1,
              nextSubUserSeq: 1,
              createdAtCairo: nowCairo,
            });
            tx.set(doc(db, 'workspaces', branchWsKey, 'wallets', '1'), {
              id: 1,
              workspaceId: targetWorkspaceId,
              name: `خزنة الفرع - ${fullName}`.slice(0, 120),
              walletType: 'other',
              bankOrNetwork: '',
              ownerName: fullName,
              accountIdentifier: '',
              openingBalancePiasters: 0,
              isActive: true,
              createdAtCairo: nowCairo,
            });
          }

          return { ...mapUserDoc(userDoc), uid: newUid, isBranchOwner: accountScope === 'isolated_branch' };
        });
      }

      await appendAuditLog({
        workspaceId: isBranchAdmin ? actor.workspaceId : 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'user.create',
        targetType: 'user',
        targetRef: username,
        after: { accountScope, workspaceId: createdUser.workspaceId, permissions: requestedPerms },
      });
      return { user: createdUser };
    } catch (err) {
      if (createdAuthUser) {
        await deleteAuthUser(createdAuthUser).catch(() => {});
      }
      throwWrapped(err, OperationType.CREATE, `users/${newUid}`);
    } finally {
      await signOut(secAuth).catch(() => {});
      await deleteApp(secApp).catch(() => {});
    }
  },

  async updateUserPermissions(id: number, permissions: PermissionKey[]): Promise<{ user: AuthUser }> {
    const actor = await getCurrentActorDoc();
    const isMainAdmin = isMainSuperAdmin(actor);
    const isBranchAdmin = isIsolatedBranchAdmin(actor);
    if (!isMainAdmin && !isBranchAdmin) {
      throw new BusinessError('إدارة صلاحيات المشرفين متاحة للمدير العام أو صاحب الحساب المستقل فقط', 403);
    }
    const targetSnap = await findManagedUserDoc(actor, id);
    if (!targetSnap) throw new BusinessError('المستخدم غير موجود', 404);
    const targetData = targetSnap.data() as any;
    if (targetData.isSuperAdmin) {
      throw new BusinessError('صلاحيات المدير الرئيسي ثابتة ولا يمكن تقليصها');
    }
    if (targetSnap.id === actor.uid) {
      throw new BusinessError('لا يمكنك تعديل صلاحيات حسابك الحالي');
    }
    const validSet = new Set<string>(ALL_PERMISSION_KEYS);
    const actorPermSet = new Set<string>(actor.permissions);
    const cleanPerms = Array.from(
      new Set(
        (Array.isArray(permissions) ? permissions : []).filter(
          (p): p is PermissionKey =>
            validSet.has(p) && !p.startsWith('admin.') && (isMainAdmin || actorPermSet.has(p))
        )
      )
    );

    try {
      await updateDoc(doc(db, 'users', targetSnap.id), { permissions: cleanPerms });
      await appendAuditLog({
        workspaceId: isBranchAdmin ? actor.workspaceId : 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'user.update_permissions',
        targetType: 'user',
        targetRef: targetData.username,
        before: { permissions: targetData.permissions },
        after: { permissions: cleanPerms },
      });
      return { user: mapUserDoc({ ...targetData, permissions: cleanPerms }) };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `users/${targetSnap.id}`);
    }
  },

  async updateUserStatus(id: number, isActive: boolean): Promise<{ user: AuthUser }> {
    const actor = await getCurrentActorDoc();
    const isMainAdmin = isMainSuperAdmin(actor);
    const isBranchAdmin = isIsolatedBranchAdmin(actor);
    if (!isMainAdmin && !isBranchAdmin) {
      throw new BusinessError('تفعيل أو إيقاف الحسابات متاحة للمدير العام أو صاحب الحساب المستقل فقط', 403);
    }
    const targetSnap = await findManagedUserDoc(actor, id);
    if (!targetSnap) throw new BusinessError('المستخدم غير موجود', 404);
    const targetData = targetSnap.data() as any;
    if (targetData.isSuperAdmin) throw new BusinessError('لا يمكن إيقاف حساب المدير الرئيسي');
    if (targetSnap.id === actor.uid) throw new BusinessError('لا يمكنك إيقاف حسابك الحالي');

    try {
      await updateDoc(doc(db, 'users', targetSnap.id), { isActive: Boolean(isActive) });
      await appendAuditLog({
        workspaceId: isBranchAdmin ? actor.workspaceId : 1,
        userId: actor.id,
        username: actor.username,
        actionType: isActive ? 'user.enable' : 'user.disable',
        targetType: 'user',
        targetRef: targetData.username,
      });
      return { user: mapUserDoc({ ...targetData, isActive: Boolean(isActive) }) };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `users/${targetSnap.id}`);
    }
  },

  async updateUserProfile(
    id: number,
    body: { fullName: string; contactInfo: string }
  ): Promise<{ user: AuthUser }> {
    const actor = await getCurrentActorDoc();
    const isMainAdmin = isMainSuperAdmin(actor);
    const isBranchAdmin = isIsolatedBranchAdmin(actor);
    if (!isMainAdmin && !isBranchAdmin) {
      throw new BusinessError('تعديل بيانات المشرفين متاح للمدير العام أو صاحب الحساب المستقل فقط', 403);
    }
    const targetSnap = await findManagedUserDoc(actor, id);
    if (!targetSnap) throw new BusinessError('المستخدم غير موجود', 404);
    const targetData = targetSnap.data() as any;
    if (targetData.isSuperAdmin && targetSnap.id !== actor.uid) {
      throw new BusinessError('لا يمكنك تعديل بيانات المدير الرئيسي');
    }
    const cleanName = String(body.fullName || '').trim().slice(0, 120);
    if (!cleanName) {
      throw new BusinessError('يرجى إدخال اسم المشرف الكامل');
    }
    const cleanContact = String(body.contactInfo || '').trim().slice(0, 200);
    try {
      await updateDoc(doc(db, 'users', targetSnap.id), {
        fullName: cleanName,
        contactInfo: cleanContact,
      });
      await appendAuditLog({
        workspaceId: isBranchAdmin ? actor.workspaceId : 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'user.update_profile',
        targetType: 'user',
        targetRef: targetData.username,
        before: { fullName: targetData.fullName, contactInfo: targetData.contactInfo || '' },
        after: { fullName: cleanName, contactInfo: cleanContact },
      });
      return {
        user: mapUserDoc({ ...targetData, fullName: cleanName, contactInfo: cleanContact }),
      };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `users/${targetSnap.id}`);
    }
  },

  async setUserMustChangePassword(id: number, mustChangePassword: boolean): Promise<{ user: AuthUser }> {
    const actor = await getCurrentActorDoc();
    if (!isMainSuperAdmin(actor)) {
      throw new BusinessError('إلزام تغيير كلمة المرور متاح للمدير العام فقط', 403);
    }
    const targetSnap = await findManagedUserDoc(actor, id);
    if (!targetSnap) throw new BusinessError('المستخدم غير موجود', 404);
    const targetData = targetSnap.data() as any;
    const nextFlag = Boolean(mustChangePassword);
    try {
      await updateDoc(doc(db, 'users', targetSnap.id), { mustChangePassword: nextFlag });
      await appendAuditLog({
        workspaceId: 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'user.must_change_password',
        targetType: 'user',
        targetRef: targetData.username,
        before: { mustChangePassword: Boolean(targetData.mustChangePassword) },
        after: { mustChangePassword: nextFlag },
      });
      return { user: mapUserDoc({ ...targetData, mustChangePassword: nextFlag }) };
    } catch (err) {
      throwWrapped(err, OperationType.UPDATE, `users/${targetSnap.id}`);
    }
  },

  async deleteUser(id: number, deleteBranchData = false): Promise<{ ok: boolean }> {
    const actor = await getCurrentActorDoc();
    const isMainAdmin = isMainSuperAdmin(actor);
    const isBranchAdmin = isIsolatedBranchAdmin(actor);
    if (!isMainAdmin && !isBranchAdmin) {
      throw new BusinessError('حذف المشرفين متاح للمدير العام أو صاحب الحساب المستقل فقط', 403);
    }
    if (id === actor.id) {
      throw new BusinessError('لا يمكنك حذف حسابك الحالي');
    }

    const targetSnap = await findManagedUserDoc(actor, id);
    if (!targetSnap) throw new BusinessError('المشرف غير موجود', 404);
    const targetData = targetSnap.data() as any;
    if (targetData.isSuperAdmin) {
      throw new BusinessError('لا يمكن حذف حساب المدير الرئيسي');
    }
    if (targetSnap.id === actor.uid) {
      throw new BusinessError('لا يمكنك حذف حسابك الحالي');
    }

    const targetWsId = Number(targetData.workspaceId || 1);
    const targetScope = targetData.accountScope === 'isolated_branch' ? 'isolated_branch' : 'shared_main';
    let shouldDeleteBranch = false;

    try {
      if (isMainAdmin && targetScope === 'isolated_branch' && deleteBranchData && targetWsId > 1) {
        const wsKey = wsDocId(targetWsId);
        const wsSnap = await getDoc(doc(db, 'workspaces', wsKey));
        const isTargetBranchOwner = wsSnap.exists() && String((wsSnap.data() as any)?.ownerUid || '') === targetSnap.id;
        if (isTargetBranchOwner) {
          shouldDeleteBranch = true;
          const subCols = [
            'wallets',
            'walletBankLimits',
            'frozenTransactions',
            'recipients',
            'incomingTransactions',
            'outgoingTransactions',
            'profitCollections',
            'savingsBoxes',
            'savingsMovements',
            'reconciliationAdjustments',
            'auditLogs',
            'loginLogs',
          ] as const;

          for (const sub of subCols) {
            const subSnap = await getDocs(collection(db, 'workspaces', wsKey, sub));
            if (!subSnap.empty) {
              for (let i = 0; i < subSnap.docs.length; i += 400) {
                const batch = writeBatch(db);
                subSnap.docs.slice(i, i + 400).forEach((docSnap) => batch.delete(docSnap.ref));
                await batch.commit();
              }
            }
          }

          // Remove any sub-supervisors belonging strictly to this deleted branch
          const branchUsersSnap = await getDocs(
            query(
              collection(db, 'users'),
              where('workspaceId', '==', targetWsId),
              where('accountScope', '==', 'isolated_branch'),
              where('isSuperAdmin', '==', false),
              limit(150)
            )
          );
          for (const buDoc of branchUsersSnap.docs) {
            if (buDoc.id !== targetSnap.id) {
              await deleteDoc(doc(db, 'users', buDoc.id));
            }
          }

          await deleteDoc(doc(db, 'workspaces', wsKey));
        }
      }

      await deleteDoc(doc(db, 'users', targetSnap.id));
      await appendAuditLog({
        workspaceId: isBranchAdmin ? actor.workspaceId : 1,
        userId: actor.id,
        username: actor.username,
        actionType: 'user.delete',
        targetType: 'user',
        targetRef: String(targetData.username || ''),
        before: {
          accountScope: targetScope,
          workspaceId: targetWsId,
          fullName: targetData.fullName,
        },
        after: { deleted: true, deleteBranchData: shouldDeleteBranch },
      });
      return { ok: true };
    } catch (err) {
      throwWrapped(err, OperationType.DELETE, `users/${targetSnap.id}`);
    }
  },

  async resetUserPassword(_id: number, _newPassword: string): Promise<{ ok: boolean }> {
    await getCurrentActorDoc();
    throw new BusinessError(
      'لأمان الحسابات السحابية، لا يمكن تغيير كلمة مرور مشرف آخر من المتصفح مباشرة. يمكنك إيقاف الحساب من هنا أو إدارة كلمات المرور من قسم Authentication في Firebase Console.',
      400
    );
  },

  async exportBackup(requestedWsId: number | null): Promise<{ backup: any }> {
    const actor = await getCurrentActorDoc();
    if (actor.accountScope !== 'shared_main' || !actor.isSuperAdmin) {
      throw new BusinessError('إدارة النسخ الاحتياطية متاحة للمدير العام فقط', 403);
    }
    assertPerm(actor, ['admin.backups']);
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const [
      settings,
      wallets,
      recipients,
      incomingTransactions,
      outgoingTransactions,
      profitCollections,
      reconciliationAdjustments,
      savingsBoxes,
      savingsMovements,
      walletBankLimitsSnap,
      frozenTransactionsSnap,
      auditLogs,
    ] = await Promise.all([
      fetchGlobalSettings(),
      fetchRawWallets(wsId),
      fetchRawRecipients(wsId),
      fetchRawIncoming(wsId),
      fetchRawOutgoing(wsId),
      fetchRawCollections(wsId),
      fetchRawAdjustments(wsId),
      fetchRawSavingsBoxes(wsId),
      fetchRawSavingsMovements(wsId),
      getDocs(collection(db, 'workspaces', wsKey, 'walletBankLimits')),
      getDocs(collection(db, 'workspaces', wsKey, 'frozenTransactions')),
      fetchAllDocsByIdDesc(`workspaces/${wsKey}/auditLogs`, 500, 40),
    ]);

    const walletBankLimits = walletBankLimitsSnap.docs.map((d) => ({
      ...d.data(),
      id: String((d.data() as any)?.id || d.id),
      workspaceId: Number((d.data() as any)?.workspaceId || wsId),
    }));

    const frozenTransactions = frozenTransactionsSnap.docs.map((d) => ({
      ...d.data(),
      id: String((d.data() as any)?.id || d.id),
      workspaceId: Number((d.data() as any)?.workspaceId || wsId),
    }));

    const data = {
      workspaceId: wsId,
      settings,
      wallets,
      recipients,
      incomingTransactions,
      outgoingTransactions,
      profitCollections,
      reconciliationAdjustments,
      savingsBoxes,
      savingsMovements,
      walletBankLimits,
      frozenTransactions,
      auditLogs,
    };

    const json = JSON.stringify(data);
    const buf = new TextEncoder().encode(json);
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    const checksum = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    await appendAuditLog({
      workspaceId: wsId,
      userId: actor.id,
      username: actor.username,
      actionType: 'backup.export',
      targetType: 'system',
      targetRef: wsKey,
    });

    return {
      backup: {
        version: '2.1-firestore',
        exportedAtCairo: getCairoNow().cairoDisplay,
        checksumSha256: checksum,
        data,
      },
    };
  },

  async testRestoreBackup(backup: any): Promise<{ valid: boolean; checksumMatch: boolean; counts: Record<string, number> }> {
    const actor = await getCurrentActorDoc();
    if (actor.accountScope !== 'shared_main') {
      throw new BusinessError('اختبار الاستعادة متاح للإدارة الرئيسية فقط', 403);
    }
    assertPerm(actor, ['admin.backups']);
    if (!backup || typeof backup !== 'object' || !backup.data || typeof backup.data !== 'object') {
      throw new BusinessError('ملف النسخة الاحتياطية غير صالح');
    }
    const json = JSON.stringify(backup.data);
    const hashBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json));
    const actualChecksum = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const checksumMatch = actualChecksum === backup.checksumSha256;
    const d = backup.data;
    const structureValid =
      Array.isArray(d.wallets) &&
      Array.isArray(d.incomingTransactions) &&
      Array.isArray(d.outgoingTransactions);
    const counts: Record<string, number> = {
      wallets: Array.isArray(d.wallets) ? d.wallets.length : 0,
      recipients: Array.isArray(d.recipients) ? d.recipients.length : 0,
      incomingTransactions: Array.isArray(d.incomingTransactions) ? d.incomingTransactions.length : 0,
      outgoingTransactions: Array.isArray(d.outgoingTransactions) ? d.outgoingTransactions.length : 0,
      profitCollections: Array.isArray(d.profitCollections) ? d.profitCollections.length : 0,
      reconciliationAdjustments: Array.isArray(d.reconciliationAdjustments) ? d.reconciliationAdjustments.length : 0,
      savingsBoxes: Array.isArray(d.savingsBoxes) ? d.savingsBoxes.length : 0,
      savingsMovements: Array.isArray(d.savingsMovements) ? d.savingsMovements.length : 0,
      ...(Array.isArray(d.walletBankLimits) ? { walletBankLimits: d.walletBankLimits.length } : {}),
    };
    return { valid: checksumMatch && structureValid, checksumMatch, counts };
  },

  async restoreBackup(
    requestedWsId: number | null,
    backup: any
  ): Promise<{ ok: boolean; token: string | null; user: AuthUser | null }> {
    const actor = await getCurrentActorDoc();
    if (!actor.isSuperAdmin || actor.accountScope !== 'shared_main') {
      throw new BusinessError('استعادة النسخة الاحتياطية الكاملة متاحة للمدير الرئيسي فقط', 403);
    }
    assertPerm(actor, ['admin.backups']);
    const check = await firestoreApi.testRestoreBackup(backup);
    if (!check.checksumMatch) {
      throw new BusinessError('فشل التحقق من سلامة النسخة الاحتياطية (Checksum mismatch)');
    }
    if (!check.valid) {
      throw new BusinessError('هيكل ملف النسخة الاحتياطية ناقص أو غير صالح');
    }
    const wsId = resolveWorkspaceId(actor, requestedWsId);
    const wsKey = wsDocId(wsId);
    const d = backup.data;

    // Safe restore: write/overwrite every backup document FIRST in 400-doc chunks,
    // and only delete orphaned documents AFTER all writes succeed.
    // Never wipe auditLogs history (append-only protection).
    const syncCollectionSafe = async (sub: string, items: any[], keyField = 'id') => {
      const targetIds = new Set<string>();
      const validItems = Array.isArray(items)
        ? items.filter((item) => item && typeof item === 'object' && item[keyField] !== undefined && item[keyField] !== null && String(item[keyField]).trim() !== '')
        : [];

      // 1) Write / overwrite all backup docs in chunks <= 400 (Firestore batch limit is 500)
      for (let i = 0; i < validItems.length; i += 400) {
        const batch = writeBatch(db);
        for (const item of validItems.slice(i, i + 400)) {
          const docId = String(item[keyField]);
          targetIds.add(docId);
          batch.set(doc(db, 'workspaces', wsKey, sub, docId), { ...item, workspaceId: wsId });
        }
        await batch.commit();
      }

      // 2) Delete only orphaned docs not present in backup, also in chunks <= 400
      const existingSnap = await getDocs(collection(db, 'workspaces', wsKey, sub));
      const orphans = existingSnap.docs.filter((docSnap) => !targetIds.has(docSnap.id));
      for (let i = 0; i < orphans.length; i += 400) {
        const batch = writeBatch(db);
        for (const orphanDoc of orphans.slice(i, i + 400)) {
          batch.delete(orphanDoc.ref);
        }
        await batch.commit();
      }
    };

    await syncCollectionSafe('wallets', d.wallets || []);
    await syncCollectionSafe('recipients', d.recipients || []);
    await syncCollectionSafe('incomingTransactions', d.incomingTransactions || []);
    await syncCollectionSafe('outgoingTransactions', d.outgoingTransactions || []);
    await syncCollectionSafe('profitCollections', d.profitCollections || []);
    await syncCollectionSafe('savingsBoxes', d.savingsBoxes || []);
    await syncCollectionSafe('savingsMovements', d.savingsMovements || []);
    await syncCollectionSafe('reconciliationAdjustments', d.reconciliationAdjustments || []);

    // Backward-compatible: only sync walletBankLimits if the backup actually contains it
    if (Array.isArray(d.walletBankLimits)) {
      await syncCollectionSafe('walletBankLimits', d.walletBankLimits, 'id');
    }

    // Backward-compatible: only sync frozenTransactions if the backup actually contains it
    if (Array.isArray(d.frozenTransactions)) {
      await syncCollectionSafe('frozenTransactions', d.frozenTransactions, 'id');
    }

    // Never wipe existing audit logs; compute safe nextAuditLogId across existing + backup entries
    const maxId = (arr: any[]) => (Array.isArray(arr) ? arr.reduce((m, x) => Math.max(m, Number(x?.id || 0)), 0) : 0);
    const existingAuditSnap = await getDocs(collection(db, 'workspaces', wsKey, 'auditLogs'));
    const existingAuditMax = existingAuditSnap.docs.reduce(
      (m, docSnap) => Math.max(m, Number((docSnap.data() as any)?.id || docSnap.id || 0)),
      0
    );
    const nextAuditLogId = Math.max(existingAuditMax, maxId(d.auditLogs)) + 1;

    await updateDoc(doc(db, 'workspaces', wsKey), {
      nextWalletId: maxId(d.wallets) + 1,
      nextRecipientId: maxId(d.recipients) + 1,
      nextIncomingId: maxId(d.incomingTransactions) + 1,
      nextOutgoingId: maxId(d.outgoingTransactions) + 1,
      nextCollectionId: maxId(d.profitCollections) + 1,
      nextSavingsBoxId: maxId(d.savingsBoxes) + 1,
      nextSavingsMovementId: maxId(d.savingsMovements) + 1,
      nextAdjustmentId: maxId(d.reconciliationAdjustments) + 1,
      nextAuditLogId,
    });

    if (d.settings) {
      await setDoc(doc(db, 'settings', 'global'), {
        defaultProfitPercentThousandths: Number(d.settings.defaultProfitPercentThousandths ?? 2500),
        dualApprovalEnabled: Boolean(d.settings.dualApprovalEnabled),
        roundingRuleDoc: String(d.settings.roundingRuleDoc || ''),
        updatedAtCairo: getCairoNow().cairoDisplay,
      });
    }

    await appendAuditLog({
      workspaceId: wsId,
      userId: actor.id,
      username: actor.username,
      actionType: 'backup.restore',
      targetType: 'system',
      targetRef: wsKey,
      after: check.counts,
    });

    return { ok: true, token: actor.uid, user: actor };
  },
};
