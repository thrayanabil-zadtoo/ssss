import { getCairoNow } from '../shared/money.ts';

export interface DailyBackupCounts {
  wallets: number;
  recipients: number;
  incomingTransactions: number;
  outgoingTransactions: number;
  profitCollections: number;
  reconciliationAdjustments: number;
  savingsBoxes: number;
  savingsMovements: number;
  auditLogs: number;
}

export interface DailyBackupConfig {
  enabled: boolean;
  lastBackupDateCairo: string | null;
  lastBackupAtCairo: string | null;
  sizeBytes: number;
  counts: DailyBackupCounts | null;
}

export interface StoredDailyBackupRecord {
  workspaceId: number;
  cairoDate: string;
  exportedAtCairo: string;
  savedAtIso: string;
  sizeBytes: number;
  counts: DailyBackupCounts;
  checksumSha256: string;
  backup: any;
}

export interface DailyBackupRunResult {
  ran: boolean;
  skippedReason?: 'disabled' | 'already_done_today' | 'busy' | 'error';
  record?: StoredDailyBackupRecord;
  error?: string;
}

export const DAILY_BACKUP_EVENT = 'tahweelat:daily-backup-updated';

const IDB_NAME = 'tahweelat_auto_backups';
const IDB_VERSION = 1;
const IDB_STORE = 'daily';

const activeRuns = new Map<number, Promise<DailyBackupRunResult>>();

function configStorageKey(workspaceId: number): string {
  return `tahweelat_daily_backup_cfg_ws_${workspaceId}`;
}

function recordKey(workspaceId: number): string {
  return `ws_${workspaceId}`;
}

function emitUpdated(workspaceId: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(DAILY_BACKUP_EVENT, { detail: { workspaceId } }));
  } catch {
    // Ignore event dispatch errors
  }
}

export function computeBackupCounts(backup: any): DailyBackupCounts {
  const d = backup?.data ?? {};
  return {
    wallets: Array.isArray(d.wallets) ? d.wallets.length : 0,
    recipients: Array.isArray(d.recipients) ? d.recipients.length : 0,
    incomingTransactions: Array.isArray(d.incomingTransactions) ? d.incomingTransactions.length : 0,
    outgoingTransactions: Array.isArray(d.outgoingTransactions) ? d.outgoingTransactions.length : 0,
    profitCollections: Array.isArray(d.profitCollections) ? d.profitCollections.length : 0,
    reconciliationAdjustments: Array.isArray(d.reconciliationAdjustments) ? d.reconciliationAdjustments.length : 0,
    savingsBoxes: Array.isArray(d.savingsBoxes) ? d.savingsBoxes.length : 0,
    savingsMovements: Array.isArray(d.savingsMovements) ? d.savingsMovements.length : 0,
    auditLogs: Array.isArray(d.auditLogs) ? d.auditLogs.length : 0,
  };
}

export function formatBackupSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 بايت';
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} كيلوبايت`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} ميجابايت`;
}

export function getDailyBackupConfig(workspaceId: number): DailyBackupConfig {
  const fallback: DailyBackupConfig = {
    enabled: true,
    lastBackupDateCairo: null,
    lastBackupAtCairo: null,
    sizeBytes: 0,
    counts: null,
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(configStorageKey(workspaceId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      enabled: typeof parsed?.enabled === 'boolean' ? parsed.enabled : true,
      lastBackupDateCairo: typeof parsed?.lastBackupDateCairo === 'string' ? parsed.lastBackupDateCairo : null,
      lastBackupAtCairo: typeof parsed?.lastBackupAtCairo === 'string' ? parsed.lastBackupAtCairo : null,
      sizeBytes: typeof parsed?.sizeBytes === 'number' && Number.isFinite(parsed.sizeBytes) ? parsed.sizeBytes : 0,
      counts: parsed?.counts && typeof parsed.counts === 'object' ? parsed.counts : null,
    };
  } catch {
    return fallback;
  }
}

function writeDailyBackupConfig(workspaceId: number, cfg: DailyBackupConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(configStorageKey(workspaceId), JSON.stringify(cfg));
  } catch {
    // Ignore storage quota issues for small metadata
  }
}

export function setDailyBackupEnabled(workspaceId: number, enabled: boolean): DailyBackupConfig {
  const prev = getDailyBackupConfig(workspaceId);
  const next: DailyBackupConfig = {
    ...prev,
    enabled,
  };
  writeDailyBackupConfig(workspaceId, next);
  emitUpdated(workspaceId);
  return next;
}

function openBackupDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('المتصفح لا يدعم التخزين المحلي للنسخ الاحتياطية (IndexedDB)'));
      return;
    }
    const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذر فتح مخزن النسخ الاحتياطية المحلي'));
  });
}

export async function getStoredDailyBackup(workspaceId: number): Promise<StoredDailyBackupRecord | null> {
  try {
    const db = await openBackupDb();
    try {
      return await new Promise<StoredDailyBackupRecord | null>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const store = tx.objectStore(IDB_STORE);
        const req = store.get(recordKey(workspaceId));
        req.onsuccess = () => resolve((req.result as StoredDailyBackupRecord | undefined) ?? null);
        req.onerror = () => reject(req.error || new Error('تعذر قراءة النسخة الاحتياطية اليومية'));
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * Replaces the single stored daily backup for this workspace,
 * automatically deleting the previous day's copy so only 1 rolling backup exists.
 */
export async function saveStoredDailyBackup(
  workspaceId: number,
  backup: any,
  cairoDate?: string
): Promise<StoredDailyBackupRecord> {
  const nowInfo = getCairoNow();
  const effectiveDate = cairoDate || nowInfo.cairoDate;
  const exportedAtCairo =
    typeof backup?.exportedAtCairo === 'string' && backup.exportedAtCairo.trim()
      ? backup.exportedAtCairo
      : nowInfo.cairoDisplay;
  const json = JSON.stringify(backup);
  const sizeBytes = new TextEncoder().encode(json).byteLength;
  const counts = computeBackupCounts(backup);

  const record: StoredDailyBackupRecord = {
    workspaceId,
    cairoDate: effectiveDate,
    exportedAtCairo,
    savedAtIso: new Date().toISOString(),
    sizeBytes,
    counts,
    checksumSha256: typeof backup?.checksumSha256 === 'string' ? backup.checksumSha256 : '',
    backup,
  };

  const db = await openBackupDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const key = recordKey(workspaceId);
      // Delete previous copy explicitly before writing the new day's copy (rolling retention = 1)
      store.delete(key);
      store.put(record, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('تعذر حفظ النسخة الاحتياطية اليومية'));
      tx.onabort = () => reject(tx.error || new Error('تم إلغاء عملية حفظ النسخة الاحتياطية اليومية'));
    });
  } finally {
    db.close();
  }

  const prevCfg = getDailyBackupConfig(workspaceId);
  writeDailyBackupConfig(workspaceId, {
    ...prevCfg,
    lastBackupDateCairo: effectiveDate,
    lastBackupAtCairo: exportedAtCairo,
    sizeBytes,
    counts,
  });
  emitUpdated(workspaceId);
  return record;
}

export async function deleteStoredDailyBackup(workspaceId: number): Promise<void> {
  const db = await openBackupDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.delete(recordKey(workspaceId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('تعذر حذف النسخة الاحتياطية اليومية'));
    });
  } finally {
    db.close();
  }

  const prevCfg = getDailyBackupConfig(workspaceId);
  writeDailyBackupConfig(workspaceId, {
    ...prevCfg,
    lastBackupDateCairo: null,
    lastBackupAtCairo: null,
    sizeBytes: 0,
    counts: null,
  });
  emitUpdated(workspaceId);
}

/**
 * Checks if a daily backup is due for the current Cairo date (rollover at 12:00 AM Asia/Cairo).
 * When due (or when force=true), exports a full backup and replaces the previous day's copy.
 */
export async function runDailyBackupIfDue(
  workspaceId: number,
  exportFn: () => Promise<{ backup: any }>,
  options?: { force?: boolean }
): Promise<DailyBackupRunResult> {
  const force = Boolean(options?.force);
  const existingRun = activeRuns.get(workspaceId);
  if (existingRun) {
    return existingRun;
  }

  const cfg = getDailyBackupConfig(workspaceId);
  if (!force && !cfg.enabled) {
    return { ran: false, skippedReason: 'disabled' };
  }

  const todayCairo = getCairoNow().cairoDate;
  if (!force && cfg.lastBackupDateCairo === todayCairo) {
    const existingRecord = await getStoredDailyBackup(workspaceId);
    if (existingRecord && existingRecord.cairoDate === todayCairo) {
      return { ran: false, skippedReason: 'already_done_today', record: existingRecord };
    }
  }

  const task = (async (): Promise<DailyBackupRunResult> => {
    try {
      const res = await exportFn();
      const record = await saveStoredDailyBackup(workspaceId, res.backup, todayCairo);
      return { ran: true, record };
    } catch (err: any) {
      return {
        ran: false,
        skippedReason: 'error',
        error: err?.message || 'تعذر إنشاء النسخة الاحتياطية اليومية التلقائية',
      };
    } finally {
      activeRuns.delete(workspaceId);
    }
  })();

  activeRuns.set(workspaceId, task);
  return task;
}
