import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase.ts';
import { getCairoNow } from '../shared/money.ts';
import type { AuthUser } from '../shared/types.ts';

export const CHAT_THREADS_PATH = 'workspaces/ws_1/chatThreads';
export const CHAT_MAX_TEXT_LENGTH = 2000;
export const CHAT_MAX_IMAGE_DATA_LENGTH = 520_000;
const CHAT_QUERY_LIMIT = 150;
const CHAT_DAY_MESSAGES_LIMIT = 200;
const CHAT_DAYS_QUERY_LIMIT = 120;
const CHAT_THREADS_QUERY_LIMIT = 100;
const CHAT_SOUND_PREF_KEY = 'tahweelat_chat_sound_v1';
const DAY_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface ChatThread {
  threadUid: string;
  workspaceId: 1;
  supervisorUserId: number;
  supervisorUsername: string;
  supervisorName: string;
  lastMessageText: string;
  lastSenderUid: string;
  lastSenderIsSuperAdmin: boolean;
  lastMessageAtCairo: string;
  lastMessageAtMs: number;
  lastAdminReadMs: number;
  lastSupervisorReadMs: number;
}

export interface ChatDayArchive {
  dayKey: string;
  referenceCode: string;
  threadUid: string;
  workspaceId: 1;
  supervisorUserId: number;
  supervisorUsername: string;
  supervisorName: string;
  status: 'active' | 'archived';
  messageCount: number;
  lastMessageText: string;
  lastSenderUid: string;
  lastSenderIsSuperAdmin: boolean;
  lastMessageAtCairo: string;
  lastMessageAtMs: number;
  lastAdminReadMs: number;
  lastSupervisorReadMs: number;
  createdAtCairo: string;
  /** True when derived client-side from pre-upgrade messages that lack a dedicated day doc. */
  isLegacyDerived?: boolean;
}

export interface ChatThreadTarget {
  threadUid: string;
  supervisorUserId: number;
  supervisorUsername: string;
  supervisorName: string;
}

export interface ChatMessage {
  id: string;
  workspaceId: 1;
  threadUid: string;
  dayKey?: string;
  referenceCode?: string;
  senderUid: string;
  senderUserId: number;
  senderUsername: string;
  senderName: string;
  senderIsSuperAdmin: boolean;
  text: string;
  imageData: string | null;
  likedBy: Record<string, string>;
  seenBy: Record<string, string>;
  seenAt: Record<string, string>;
  createdAtCairo: string;
  createdAtMs: number;
}

export function getThreadMessagesPath(threadUid: string): string {
  return `${CHAT_THREADS_PATH}/${threadUid}/messages`;
}

export function getThreadDaysPath(threadUid: string): string {
  return `${CHAT_THREADS_PATH}/${threadUid}/days`;
}

export function isValidDayKeyFormat(value: string | null | undefined): boolean {
  return typeof value === 'string' && DAY_KEY_REGEX.test(value);
}

/**
 * Generates a deterministic daily conversation reference code per supervisor & day.
 * Example: dayKey="2026-12-28", supervisorUserId=2 -> "CHAT-20261228-U2".
 */
export function formatDayReferenceCode(dayKey: string, supervisorUserId: number): string {
  const compactDate = dayKey.replace(/-/g, '').slice(0, 8);
  const safeId = Math.max(1, Math.floor(Number(supervisorUserId) || 1));
  return `CHAT-${compactDate}-U${safeId}`.slice(0, 40);
}

export function getMessageDayKey(msg: Pick<ChatMessage, 'dayKey' | 'createdAtCairo'>): string {
  if (isValidDayKeyFormat(msg.dayKey)) return msg.dayKey!;
  const prefix = (msg.createdAtCairo || '').slice(0, 10);
  return isValidDayKeyFormat(prefix) ? prefix : '';
}

export function formatArabicDayLabel(dayKey: string, todayCairo: string): string {
  if (!isValidDayKeyFormat(dayKey)) return dayKey;
  try {
    const dt = new Date(`${dayKey}T12:00:00Z`);
    const formatted = new Intl.DateTimeFormat('ar-EG', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(dt);
    return dayKey === todayCairo ? `اليوم · ${formatted}` : formatted;
  } catch {
    return dayKey === todayCairo ? `اليوم · ${dayKey}` : dayKey;
  }
}

export function isDayArchived(
  day: Pick<ChatDayArchive, 'dayKey' | 'status'> | null | undefined,
  todayCairo: string
): boolean {
  if (!day) return false;
  return day.status === 'archived' || day.dayKey < todayCairo;
}

/**
 * Only the Super Admin and active sub-supervisors belonging to the shared main
 * workspace (ws_1) can access the private support chat. Isolated branch owners
 * and their sub-supervisors are strictly excluded.
 */
export function canUseMainChat(user: AuthUser | null | undefined): boolean {
  if (!user || !user.isActive || user.mustChangePassword) return false;
  if (user.isSuperAdmin) return true;
  return user.accountScope === 'shared_main' && user.workspaceId === 1 && !user.isBranchOwner;
}

export function isThreadUnreadForRole(
  thread: ChatThread | null | undefined,
  isSuperAdmin: boolean
): boolean {
  if (!thread || thread.lastMessageAtMs <= 0) return false;
  if (isSuperAdmin) {
    return !thread.lastSenderIsSuperAdmin && thread.lastMessageAtMs > thread.lastAdminReadMs;
  }
  return thread.lastSenderIsSuperAdmin && thread.lastMessageAtMs > thread.lastSupervisorReadMs;
}

export function isDayUnreadForRole(
  day: ChatDayArchive | null | undefined,
  isSuperAdmin: boolean
): boolean {
  if (!day || day.lastMessageAtMs <= 0) return false;
  if (isSuperAdmin) {
    return !day.lastSenderIsSuperAdmin && day.lastMessageAtMs > day.lastAdminReadMs;
  }
  return day.lastSenderIsSuperAdmin && day.lastMessageAtMs > day.lastSupervisorReadMs;
}

export function isChatSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(CHAT_SOUND_PREF_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setChatSoundEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(CHAT_SOUND_PREF_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

let sharedAudioCtx: AudioContext | null = null;

/**
 * Plays a gentle two-tone notification chime using the Web Audio API.
 * Requires no external audio assets and silently ignores browser autoplay blocks.
 */
export function playChatBellChime(): void {
  if (typeof window === 'undefined' || !isChatSoundEnabled()) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    const tones: { freq: number; start: number; duration: number; gain: number }[] = [
      { freq: 880, start: now, duration: 0.16, gain: 0.12 }, // A5
      { freq: 1174.66, start: now + 0.11, duration: 0.28, gain: 0.1 }, // D6
    ];

    for (const t of tones) {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(t.freq, t.start);
      gainNode.gain.setValueAtTime(0.0001, t.start);
      gainNode.gain.exponentialRampToValueAtTime(t.gain, t.start + 0.015);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, t.start + t.duration);
      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start(t.start);
      osc.stop(t.start + t.duration + 0.02);
    }
  } catch {
    // ignore audio playback restrictions
  }
}

function generateMessageId(createdAtMs: number): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `msg_${createdAtMs}_${rand}`;
}

function isAllowedImageMime(mime: string): boolean {
  const lower = mime.toLowerCase();
  return (
    lower === 'image/jpeg' ||
    lower === 'image/jpg' ||
    lower === 'image/png' ||
    lower === 'image/webp'
  );
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('تعذر قراءة ملف الصورة.'));
    };
    img.src = url;
  });
}

/**
 * Compresses an uploaded image client-side so it fits safely within Firestore limits
 * while preserving readability for receipts, screenshots, and quick photos.
 */
export async function compressChatImage(file: File): Promise<string> {
  if (!isAllowedImageMime(file.type)) {
    throw new Error('يرجى اختيار صورة بصيغة JPG أو PNG أو WebP فقط.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('حجم الصورة كبير جداً (الحد الأقصى قبل الضغط 15 ميجابايت).');
  }

  const img = await loadImageElement(file);
  const attempts: { maxDim: number; quality: number }[] = [
    { maxDim: 1080, quality: 0.78 },
    { maxDim: 920, quality: 0.66 },
    { maxDim: 760, quality: 0.56 },
    { maxDim: 640, quality: 0.45 },
  ];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر معالجة الصورة في هذا المتصفح.');
  }

  for (const { maxDim, quality } of attempts) {
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const targetW = Math.max(1, Math.round((img.width || 1) * scale));
    const targetH = Math.max(1, Math.round((img.height || 1) * scale));
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= CHAT_MAX_IMAGE_DATA_LENGTH) {
      return dataUrl;
    }
  }

  throw new Error('تعذر ضغط الصورة بما يكفي لإرسالها. يرجى اختيار صورة أصغر.');
}

function normalizeStringMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && k.length > 0) {
      out[k] = v;
    }
  }
  return out;
}

function docToChatThread(id: string, raw: Record<string, unknown>): ChatThread {
  return {
    threadUid: String(raw.threadUid || id),
    workspaceId: 1,
    supervisorUserId: Number(raw.supervisorUserId || 0),
    supervisorUsername: String(raw.supervisorUsername || ''),
    supervisorName: String(raw.supervisorName || raw.supervisorUsername || ''),
    lastMessageText: typeof raw.lastMessageText === 'string' ? raw.lastMessageText : '',
    lastSenderUid: String(raw.lastSenderUid || ''),
    lastSenderIsSuperAdmin: Boolean(raw.lastSenderIsSuperAdmin),
    lastMessageAtCairo: String(raw.lastMessageAtCairo || ''),
    lastMessageAtMs: Number(raw.lastMessageAtMs || 0),
    lastAdminReadMs: Number(raw.lastAdminReadMs || 0),
    lastSupervisorReadMs: Number(raw.lastSupervisorReadMs || 0),
  };
}

function docToChatDay(id: string, raw: Record<string, unknown>): ChatDayArchive {
  const dayKey = String(raw.dayKey || id);
  const supervisorUserId = Number(raw.supervisorUserId || 1);
  return {
    dayKey,
    referenceCode: String(raw.referenceCode || formatDayReferenceCode(dayKey, supervisorUserId)),
    threadUid: String(raw.threadUid || ''),
    workspaceId: 1,
    supervisorUserId,
    supervisorUsername: String(raw.supervisorUsername || ''),
    supervisorName: String(raw.supervisorName || raw.supervisorUsername || ''),
    status: raw.status === 'archived' ? 'archived' : 'active',
    messageCount: Math.max(0, Number(raw.messageCount || 0)),
    lastMessageText: typeof raw.lastMessageText === 'string' ? raw.lastMessageText : '',
    lastSenderUid: String(raw.lastSenderUid || ''),
    lastSenderIsSuperAdmin: Boolean(raw.lastSenderIsSuperAdmin),
    lastMessageAtCairo: String(raw.lastMessageAtCairo || ''),
    lastMessageAtMs: Number(raw.lastMessageAtMs || 0),
    lastAdminReadMs: Number(raw.lastAdminReadMs || 0),
    lastSupervisorReadMs: Number(raw.lastSupervisorReadMs || 0),
    createdAtCairo: String(raw.createdAtCairo || ''),
  };
}

function docToChatMessage(
  threadUid: string,
  id: string,
  raw: Record<string, unknown>
): ChatMessage {
  const createdAtCairo = String(raw.createdAtCairo || '');
  const rawDayKey = typeof raw.dayKey === 'string' && isValidDayKeyFormat(raw.dayKey) ? raw.dayKey : undefined;
  const rawRefCode = typeof raw.referenceCode === 'string' && raw.referenceCode.length > 0 ? raw.referenceCode : undefined;
  return {
    id,
    workspaceId: 1,
    threadUid: String(raw.threadUid || threadUid),
    dayKey: rawDayKey,
    referenceCode: rawRefCode,
    senderUid: String(raw.senderUid || ''),
    senderUserId: Number(raw.senderUserId || 0),
    senderUsername: String(raw.senderUsername || ''),
    senderName: String(raw.senderName || raw.senderUsername || ''),
    senderIsSuperAdmin: Boolean(raw.senderIsSuperAdmin),
    text: typeof raw.text === 'string' ? raw.text : '',
    imageData: typeof raw.imageData === 'string' && raw.imageData.length > 0 ? raw.imageData : null,
    likedBy: normalizeStringMap(raw.likedBy),
    seenBy: normalizeStringMap(raw.seenBy),
    seenAt: normalizeStringMap(raw.seenAt),
    createdAtCairo,
    createdAtMs: Number(raw.createdAtMs || 0),
  };
}

/**
 * Super Admin inbox listener: subscribes to all private 1-to-1 support threads
 * under ws_1 (sorted client-side by lastMessageAtMs descending so no composite index is needed).
 */
export function subscribeToChatThreadsForAdmin(
  onThreads: (threads: ChatThread[]) => void,
  onError: (message: string) => void
): () => void {
  const q = query(collection(db, CHAT_THREADS_PATH), limit(CHAT_THREADS_QUERY_LIMIT));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => docToChatThread(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.lastMessageAtMs - a.lastMessageAtMs);
      onThreads(items);
    },
    (err) => {
      const code = String((err as { code?: unknown })?.code || '').toLowerCase();
      if (code === 'permission-denied') {
        onError('ليس لديك صلاحية الوصول إلى صندوق المحادثات.');
      } else {
        onError('تعذر تحديث قائمة المحادثات حالياً.');
      }
      console.error('Chat threads listener error:', code, err?.message);
    }
  );
}

/**
 * Sub-supervisor listener: subscribes directly to their single private thread doc
 * (allow get; never issues a list query).
 */
export function subscribeToSingleThread(
  threadUid: string,
  onThread: (thread: ChatThread | null) => void,
  onError: (message: string) => void
): () => void {
  const ref = doc(db, CHAT_THREADS_PATH, threadUid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onThread(null);
        return;
      }
      onThread(docToChatThread(snap.id, snap.data() as Record<string, unknown>));
    },
    (err) => {
      const code = String((err as { code?: unknown })?.code || '').toLowerCase();
      if (code === 'permission-denied') {
        onError('ليس لديك صلاحية الوصول إلى محادثة الدعم الخاصة بك.');
      } else {
        onError('تعذر الاتصال بمحادثة الدعم حالياً.');
      }
      console.error('Single thread listener error:', code, err?.message);
    }
  );
}

/**
 * Subscribes to the daily conversation archive index inside a single private thread.
 * Sorted client-side by dayKey descending (newest day first) — zero composite index required.
 */
export function subscribeToThreadDays(
  threadUid: string,
  onDays: (days: ChatDayArchive[]) => void,
  onError: (message: string) => void
): () => void {
  const q = query(collection(db, getThreadDaysPath(threadUid)), limit(CHAT_DAYS_QUERY_LIMIT));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => docToChatDay(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.dayKey.localeCompare(a.dayKey));
      onDays(items);
    },
    (err) => {
      const code = String((err as { code?: unknown })?.code || '').toLowerCase();
      if (code === 'permission-denied') {
        onError('ليس لديك صلاحية الوصول إلى أرشيف أيام هذه المحادثة.');
      } else {
        onError('تعذر تحميل أرشيف الأيام حالياً.');
      }
      console.error('Thread days listener error:', code, err?.message);
    }
  );
}

/**
 * Super Admin helper: fetches the daily archive index across the provided
 * shared_main thread targets (with legacy fallback derivation for threads
 * that only have pre-upgrade messages). Requires no composite index or
 * collectionGroup rule.
 */
export async function fetchAllThreadDaysForAdmin(
  targets: ChatThreadTarget[],
  todayCairo: string
): Promise<ChatDayArchive[]> {
  if (targets.length === 0) return [];
  const results = await Promise.all(
    targets.slice(0, 60).map(async (target): Promise<ChatDayArchive[]> => {
      try {
        const daySnap = await getDocs(
          query(collection(db, getThreadDaysPath(target.threadUid)), limit(CHAT_DAYS_QUERY_LIMIT))
        );
        const daysByKey = new Map<string, ChatDayArchive>();
        for (const d of daySnap.docs) {
          const item = docToChatDay(d.id, d.data() as Record<string, unknown>);
          daysByKey.set(item.dayKey, {
            ...item,
            threadUid: target.threadUid,
            supervisorUserId: target.supervisorUserId || item.supervisorUserId,
            supervisorUsername: target.supervisorUsername || item.supervisorUsername,
            supervisorName: target.supervisorName || item.supervisorName,
          });
        }

        // Also check recent messages once so any pre-upgrade legacy days appear in the Super Admin archive
        if (daysByKey.size === 0) {
          const msgSnap = await getDocs(
            query(
              collection(db, getThreadMessagesPath(target.threadUid)),
              orderBy('createdAtMs', 'desc'),
              limit(80)
            )
          );
          const legacyByDay = new Map<string, ChatMessage[]>();
          for (const d of msgSnap.docs) {
            const msg = docToChatMessage(target.threadUid, d.id, d.data() as Record<string, unknown>);
            const dk = getMessageDayKey(msg);
            if (!dk || daysByKey.has(dk)) continue;
            const list = legacyByDay.get(dk);
            if (list) list.push(msg);
            else legacyByDay.set(dk, [msg]);
          }
          for (const [dk, msgs] of legacyByDay.entries()) {
            msgs.sort((a, b) => a.createdAtMs - b.createdAtMs);
            const lastMsg = msgs[msgs.length - 1];
            const preview = lastMsg.text
              ? lastMsg.text.replace(/\s+/g, ' ').slice(0, 150)
              : '📷 صورة مرفقة';
            const adminRead = msgs.every(
              (m) => m.senderIsSuperAdmin || Object.keys(m.seenBy).some((uid) => uid !== m.senderUid)
            );
            daysByKey.set(dk, {
              dayKey: dk,
              referenceCode:
                lastMsg.referenceCode || formatDayReferenceCode(dk, target.supervisorUserId),
              threadUid: target.threadUid,
              workspaceId: 1,
              supervisorUserId: target.supervisorUserId,
              supervisorUsername: target.supervisorUsername,
              supervisorName: target.supervisorName,
              status: dk < todayCairo ? 'archived' : 'active',
              messageCount: msgs.length,
              lastMessageText: preview,
              lastSenderUid: lastMsg.senderUid,
              lastSenderIsSuperAdmin: lastMsg.senderIsSuperAdmin,
              lastMessageAtCairo: lastMsg.createdAtCairo,
              lastMessageAtMs: lastMsg.createdAtMs,
              lastAdminReadMs: adminRead ? lastMsg.createdAtMs : 0,
              lastSupervisorReadMs: 0,
              createdAtCairo: msgs[0].createdAtCairo,
              isLegacyDerived: true,
            });
          }
        }

        return Array.from(daysByKey.values());
      } catch {
        return [];
      }
    })
  );

  return results
    .flat()
    .sort((a, b) => {
      const dateCmp = b.dayKey.localeCompare(a.dayKey);
      if (dateCmp !== 0) return dateCmp;
      return b.lastMessageAtMs - a.lastMessageAtMs;
    });
}

export function subscribeToThreadMessages(
  threadUid: string,
  onMessages: (messages: ChatMessage[]) => void,
  onError: (message: string) => void
): () => void {
  const path = getThreadMessagesPath(threadUid);
  const q = query(collection(db, path), orderBy('createdAtMs', 'desc'), limit(CHAT_QUERY_LIMIT));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => docToChatMessage(threadUid, d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.createdAtMs - b.createdAtMs);
      onMessages(items);
    },
    (err) => {
      const code = String((err as { code?: unknown })?.code || '').toLowerCase();
      if (code === 'permission-denied') {
        onError('ليس لديك صلاحية الوصول إلى رسائل هذه المحادثة.');
      } else {
        onError('تعذر تحميل رسائل المحادثة اللحظية حالياً.');
      }
      console.error('Thread messages listener error:', code, err?.message);
    }
  );
}

/**
 * Fetches all messages belonging to a specific archived day via equality query on `dayKey`
 * (sorted client-side by `createdAtMs` ascending — requires zero composite indexes).
 */
export async function fetchArchivedDayMessages(
  threadUid: string,
  dayKey: string
): Promise<ChatMessage[]> {
  if (!threadUid || !isValidDayKeyFormat(dayKey)) return [];
  const path = getThreadMessagesPath(threadUid);
  try {
    const q = query(
      collection(db, path),
      where('dayKey', '==', dayKey),
      limit(CHAT_DAY_MESSAGES_LIMIT)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => docToChatMessage(threadUid, d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function sendChatMessage(params: {
  user: AuthUser;
  threadTarget: ChatThreadTarget;
  text: string;
  imageData: string | null;
}): Promise<ChatMessage> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('انتهت جلسة الدخول، يرجى إعادة تسجيل الدخول.');
  }
  const { threadTarget } = params;
  if (!threadTarget.threadUid) {
    throw new Error('تعذر تحديد المحادثة المطلوبة.');
  }

  const cleanText = params.text.trim().slice(0, CHAT_MAX_TEXT_LENGTH);
  const cleanImage = params.imageData && params.imageData.length > 0 ? params.imageData : null;
  if (!cleanText && !cleanImage) {
    throw new Error('اكتب رسالة أو اختر صورة قبل الإرسال.');
  }
  if (cleanImage && cleanImage.length > 550_000) {
    throw new Error('حجم الصورة أكبر من الحد المسموح به.');
  }

  const nowMs = Date.now();
  const { cairoDate, cairoTime } = getCairoNow();
  const dayKey = cairoDate;
  const createdAtCairo = `${cairoDate} ${cairoTime}`.slice(0, 32);
  const referenceCode = formatDayReferenceCode(dayKey, threadTarget.supervisorUserId);
  const id = generateMessageId(nowMs);
  const isSuperAdmin = Boolean(params.user.isSuperAdmin);
  const senderName = (params.user.fullName || params.user.username || 'مستخدم').trim().slice(0, 120);
  const safeSupervisorName = (threadTarget.supervisorName || threadTarget.supervisorUsername || 'مشرف')
    .trim()
    .slice(0, 120);
  const safeSupervisorUsername = threadTarget.supervisorUsername.trim().slice(0, 64);
  const previewText = cleanText
    ? cleanText.replace(/\s+/g, ' ').slice(0, 150)
    : '📷 صورة مرفقة';

  const msgPayload: ChatMessage = {
    id,
    workspaceId: 1,
    threadUid: threadTarget.threadUid,
    dayKey,
    referenceCode,
    senderUid: uid,
    senderUserId: params.user.id,
    senderUsername: params.user.username.slice(0, 64),
    senderName,
    senderIsSuperAdmin: isSuperAdmin,
    text: cleanText,
    imageData: cleanImage,
    likedBy: {},
    seenBy: { [uid]: senderName },
    seenAt: { [uid]: createdAtCairo },
    createdAtCairo,
    createdAtMs: nowMs,
  };

  const threadRef = doc(db, CHAT_THREADS_PATH, threadTarget.threadUid);
  const dayRef = doc(db, getThreadDaysPath(threadTarget.threadUid), dayKey);
  const msgPath = `${getThreadMessagesPath(threadTarget.threadUid)}/${id}`;
  const msgRef = doc(db, msgPath);

  try {
    const [threadSnap, daySnap] = await Promise.all([getDoc(threadRef), getDoc(dayRef)]);
    const batch = writeBatch(db);
    batch.set(msgRef, msgPayload);

    // 1. Atomic daily conversation archive/reference doc
    if (!daySnap.exists()) {
      const initialDay: Omit<ChatDayArchive, 'isLegacyDerived'> = {
        dayKey,
        referenceCode,
        threadUid: threadTarget.threadUid,
        workspaceId: 1,
        supervisorUserId: threadTarget.supervisorUserId,
        supervisorUsername: safeSupervisorUsername,
        supervisorName: safeSupervisorName,
        status: 'active',
        messageCount: 1,
        lastMessageText: previewText,
        lastSenderUid: uid,
        lastSenderIsSuperAdmin: isSuperAdmin,
        lastMessageAtCairo: createdAtCairo,
        lastMessageAtMs: nowMs,
        lastAdminReadMs: isSuperAdmin ? nowMs : 0,
        lastSupervisorReadMs: isSuperAdmin ? 0 : nowMs,
        createdAtCairo,
      };
      batch.set(dayRef, initialDay);
    } else if (isSuperAdmin) {
      batch.update(dayRef, {
        supervisorName: safeSupervisorName,
        messageCount: increment(1),
        lastMessageText: previewText,
        lastSenderUid: uid,
        lastSenderIsSuperAdmin: true,
        lastMessageAtCairo: createdAtCairo,
        lastMessageAtMs: nowMs,
        lastAdminReadMs: nowMs,
      });
    } else {
      batch.update(dayRef, {
        supervisorName: safeSupervisorName,
        messageCount: increment(1),
        lastMessageText: previewText,
        lastSenderUid: uid,
        lastSenderIsSuperAdmin: false,
        lastMessageAtCairo: createdAtCairo,
        lastMessageAtMs: nowMs,
        lastSupervisorReadMs: nowMs,
      });
    }

    // 2. Atomic parent thread summary doc
    if (!threadSnap.exists()) {
      const initialThread: ChatThread = {
        threadUid: threadTarget.threadUid,
        workspaceId: 1,
        supervisorUserId: threadTarget.supervisorUserId,
        supervisorUsername: safeSupervisorUsername,
        supervisorName: safeSupervisorName,
        lastMessageText: previewText,
        lastSenderUid: uid,
        lastSenderIsSuperAdmin: isSuperAdmin,
        lastMessageAtCairo: createdAtCairo,
        lastMessageAtMs: nowMs,
        lastAdminReadMs: isSuperAdmin ? nowMs : 0,
        lastSupervisorReadMs: isSuperAdmin ? 0 : nowMs,
      };
      batch.set(threadRef, initialThread);
    } else if (isSuperAdmin) {
      batch.update(threadRef, {
        supervisorName: safeSupervisorName,
        lastMessageText: previewText,
        lastSenderUid: uid,
        lastSenderIsSuperAdmin: true,
        lastMessageAtCairo: createdAtCairo,
        lastMessageAtMs: nowMs,
        lastAdminReadMs: nowMs,
      });
    } else {
      batch.update(threadRef, {
        supervisorName: safeSupervisorName,
        lastMessageText: previewText,
        lastSenderUid: uid,
        lastSenderIsSuperAdmin: false,
        lastMessageAtCairo: createdAtCairo,
        lastMessageAtMs: nowMs,
        lastSupervisorReadMs: nowMs,
      });
    }

    await batch.commit();
    return msgPayload;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, msgPath);
  }
}

export async function markThreadRead(params: {
  threadUid: string;
  isSuperAdmin: boolean;
  readMs: number;
}): Promise<void> {
  if (!params.threadUid || params.readMs <= 0) return;
  const threadRef = doc(db, CHAT_THREADS_PATH, params.threadUid);
  try {
    if (params.isSuperAdmin) {
      await updateDoc(threadRef, { lastAdminReadMs: params.readMs });
    } else {
      await updateDoc(threadRef, { lastSupervisorReadMs: params.readMs });
    }
  } catch (err) {
    const code = String((err as { code?: unknown })?.code || '').toLowerCase();
    if (code === 'not-found') return;
    handleFirestoreError(err, OperationType.UPDATE, `${CHAT_THREADS_PATH}/${params.threadUid}`);
  }
}

export async function markDayRead(params: {
  threadUid: string;
  dayKey: string;
  isSuperAdmin: boolean;
  readMs: number;
}): Promise<void> {
  if (!params.threadUid || !isValidDayKeyFormat(params.dayKey) || params.readMs <= 0) return;
  const dayPath = `${getThreadDaysPath(params.threadUid)}/${params.dayKey}`;
  const dayRef = doc(db, dayPath);
  try {
    if (params.isSuperAdmin) {
      await updateDoc(dayRef, { lastAdminReadMs: params.readMs });
    } else {
      await updateDoc(dayRef, { lastSupervisorReadMs: params.readMs });
    }
  } catch (err) {
    const code = String((err as { code?: unknown })?.code || '').toLowerCase();
    if (code === 'not-found') return;
    handleFirestoreError(err, OperationType.UPDATE, dayPath);
  }
}

export async function setDayArchiveStatus(params: {
  threadUid: string;
  dayKey: string;
  status: 'active' | 'archived';
}): Promise<void> {
  if (!params.threadUid || !isValidDayKeyFormat(params.dayKey)) return;
  const dayPath = `${getThreadDaysPath(params.threadUid)}/${params.dayKey}`;
  const dayRef = doc(db, dayPath);
  try {
    await updateDoc(dayRef, { status: params.status });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, dayPath);
  }
}

export async function toggleChatMessageLike(params: {
  threadUid: string;
  messageId: string;
  userDisplayName: string;
  currentlyLiked: boolean;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('انتهت جلسة الدخول.');
  const displayName = (params.userDisplayName || 'مستخدم').trim().slice(0, 120);
  const path = `${getThreadMessagesPath(params.threadUid)}/${params.messageId}`;
  const ref = doc(db, path);
  try {
    await updateDoc(ref, {
      [`likedBy.${uid}`]: params.currentlyLiked ? deleteField() : displayName,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markChatMessagesSeen(params: {
  threadUid: string;
  messageIds: string[];
  userDisplayName: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid || !params.threadUid || params.messageIds.length === 0) return;
  const displayName = (params.userDisplayName || 'مستخدم').trim().slice(0, 120);
  const { cairoDate, cairoTime } = getCairoNow();
  const seenAtStr = `${cairoDate} ${cairoTime}`.slice(0, 32);
  const basePath = getThreadMessagesPath(params.threadUid);

  try {
    const batch = writeBatch(db);
    for (const msgId of params.messageIds.slice(0, 80)) {
      batch.update(doc(db, basePath, msgId), {
        [`seenBy.${uid}`]: displayName,
        [`seenAt.${uid}`]: seenAtStr,
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, basePath);
  }
}

export async function deleteChatMessage(params: {
  threadUid: string;
  dayKey?: string;
  messageId: string;
}): Promise<void> {
  const msgPath = `${getThreadMessagesPath(params.threadUid)}/${params.messageId}`;
  const msgRef = doc(db, msgPath);
  try {
    const batch = writeBatch(db);
    batch.delete(msgRef);

    if (params.dayKey && isValidDayKeyFormat(params.dayKey)) {
      const dayRef = doc(db, getThreadDaysPath(params.threadUid), params.dayKey);
      const daySnap = await getDoc(dayRef);
      if (daySnap.exists()) {
        const count = Number(daySnap.data()?.messageCount || 0);
        if (count > 0) {
          batch.update(dayRef, { messageCount: increment(-1) });
        }
      }
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, msgPath);
  }
}
