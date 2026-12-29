import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  DatabaseBackup,
  Download,
  FileCheck2,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, setAuthToken } from '../lib/api.ts';
import {
  DAILY_BACKUP_EVENT,
  deleteStoredDailyBackup,
  formatBackupSize,
  getDailyBackupConfig,
  getStoredDailyBackup,
  runDailyBackupIfDue,
  setDailyBackupEnabled,
  type DailyBackupConfig,
  type StoredDailyBackupRecord,
} from '../lib/autoDailyBackup.ts';
import { downloadJsonFile } from '../lib/exportUtils.ts';
import { canUseMainChat } from '../lib/firestoreChat.ts';
import { recordExternalBackupDownload } from '../lib/uiPreferences.ts';
import { formatPercentFromThousandths, getCairoNow, parsePercentToThousandths } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import type {
  AppSettings,
  AuditLogEntry,
  AuthUser,
  DashboardSummary,
  IncomingTransaction,
  OutgoingTransaction,
  ProfitCollection,
  ReconciliationAdjustment,
  SavingsBox,
  SavingsMovement,
  WalletRecord,
} from '../shared/types.ts';
import { NotificationSettingsCard } from './AppNotificationsUI.tsx';
import { AuditIntegrityPanel } from './AuditIntegrityPanel.tsx';
import type { NavTarget } from './DashboardView.tsx';
import { PaginationBar, usePagination } from './Pagination.tsx';

export interface AuditLogViewProps {
  workspaceId?: number;
  user?: AuthUser;
  incoming?: IncomingTransaction[];
  outgoing?: OutgoingTransaction[];
  wallets?: WalletRecord[];
  collections?: ProfitCollection[];
  adjustments?: ReconciliationAdjustment[];
  savingsBoxes?: SavingsBox[];
  savingsMovements?: SavingsMovement[];
  summary?: DashboardSummary;
  canViewProfitTotals?: boolean;
  onRefresh?: () => void;
  onNavigate?: (target: NavTarget) => void;
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({
  workspaceId,
  user,
  incoming = [],
  outgoing = [],
  wallets = [],
  collections = [],
  adjustments = [],
  savingsBoxes = [],
  savingsMovements = [],
  summary,
  canViewProfitTotals = false,
  onRefresh,
  onNavigate,
}) => {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'success' | 'denied'>('all');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .listAuditLogs()
      .then((res) => {
        if (active) setLogs(res.logs);
      })
      .catch((err) => {
        if (active) setError(err?.message || 'تعذر تحميل سجل التدقيق.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (outcomeFilter !== 'all' && l.outcome !== outcomeFilter) return false;
      if (q) {
        const hay = `${l.username} ${l.actionType} ${l.targetRef} ${l.reason || ''} ${l.beforeJson || ''} ${l.afterJson || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, search, outcomeFilter]);

  const auditPaging = usePagination(filtered, 25);

  return (
    <div className="space-y-5">
      {user && summary && onRefresh && (
        <AuditIntegrityPanel
          workspaceId={workspaceId ?? user.workspaceId}
          user={user}
          incoming={incoming}
          outgoing={outgoing}
          wallets={wallets}
          collections={collections}
          adjustments={adjustments}
          savingsBoxes={savingsBoxes}
          savingsMovements={savingsMovements}
          auditLogs={logs}
          summary={summary}
          canViewProfitTotals={canViewProfitTotals}
          onRefresh={() => {
            onRefresh();
            api
              .listAuditLogs()
              .then((res) => setLogs(res.logs))
              .catch(() => {});
          }}
          onNavigate={onNavigate}
        />
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">سجل التدقيق والرقابة</h2>
          <p className="text-xs text-slate-500 mt-0.5">توثيق غير قابل للحذف للعمليات المالية والتعديلات الإدارية داخل الحساب</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                auditPaging.resetPage();
              }}
              placeholder="بحث في سجل التدقيق..."
              className="pr-9 pl-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          </div>
          <select
            value={outcomeFilter}
            onChange={(e) => {
              setOutcomeFilter(e.target.value as any);
              auditPaging.resetPage();
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">جميع النتائج</option>
            <option value="success">ناجحة</option>
            <option value="denied">مرفوضة</option>
          </select>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-right font-medium px-3 py-3">التوقيت (القاهرة)</th>
                <th className="text-right font-medium px-3 py-3">المستخدم</th>
                <th className="text-right font-medium px-3 py-3">العملية</th>
                <th className="text-right font-medium px-3 py-3">المرجع</th>
                <th className="text-right font-medium px-3 py-3">البيانات قبل / بعد</th>
                <th className="text-right font-medium px-3 py-3">السبب</th>
                <th className="text-right font-medium px-3 py-3">النتيجة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    جارٍ التحميل...
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-rose-700">
                    {error}
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    لا توجد سجلات مطابقة.
                  </td>
                </tr>
              ) : (
                auditPaging.pagedItems.map((l) => (
                  <tr key={l.id} className={l.outcome === 'denied' ? 'bg-rose-50/40' : 'hover:bg-slate-50'}>
                    <td className="px-3 py-2.5 font-mono-num text-slate-600 whitespace-nowrap">{l.createdAtCairo}</td>
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{l.username}</td>
                    <td className="px-3 py-2.5 font-mono-num text-slate-700">{l.actionType}</td>
                    <td className="px-3 py-2.5 font-mono-num text-slate-700">{l.targetRef}</td>
                    <td className="px-3 py-2.5 max-w-xs truncate text-slate-600" title={`${l.beforeJson || ''} -> ${l.afterJson || ''}`}>
                      {l.beforeJson ? `قبل: ${l.beforeJson} ` : ''}
                      {l.afterJson ? `بعد: ${l.afterJson}` : ''}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{l.reason || '—'}</td>
                    <td className="px-3 py-2.5 font-medium">
                      {l.outcome === 'success' ? <span className="text-emerald-700">تمت</span> : <span className="text-rose-700">مرفوضة</span>}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          currentPage={auditPaging.page}
          totalItems={auditPaging.totalItems}
          pageSize={auditPaging.pageSize}
          onPageChange={auditPaging.setPage}
          onPageSizeChange={auditPaging.setPageSize}
          itemLabel="سجل"
        />
      </div>
    </div>
  );
};

interface SettingsAndBackupViewProps {
  workspaceId?: number;
  user: AuthUser;
  settings: AppSettings;
  onRefresh: () => void;
  onUserRestored: (user: AuthUser) => void;
}

export const SettingsAndBackupView: React.FC<SettingsAndBackupViewProps> = ({
  workspaceId,
  user,
  settings,
  onRefresh,
  onUserRestored,
}) => {
  const effectiveWorkspaceId = workspaceId ?? user.workspaceId;
  const canEditSettings = userHasPermission(user, 'admin.settings');
  const canBackups = userHasPermission(user, 'admin.backups');

  const [defaultPctStr, setDefaultPctStr] = useState(
    formatPercentFromThousandths(settings.defaultProfitPercentThousandths).replace('%', '')
  );
  const [dualApproval, setDualApproval] = useState(settings.dualApprovalEnabled);
  const [savingSettings, setSavingSettings] = useState(false);

  const [backupFileData, setBackupFileData] = useState<any | null>(null);
  const [testResult, setTestResult] = useState<{ valid: boolean; checksumMatch?: boolean; counts: Record<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [dailyCfg, setDailyCfg] = useState<DailyBackupConfig>(() => getDailyBackupConfig(effectiveWorkspaceId));
  const [storedDaily, setStoredDaily] = useState<StoredDailyBackupRecord | null>(null);
  const [loadingDaily, setLoadingDaily] = useState(false);
  const [busyDailyBackup, setBusyDailyBackup] = useState(false);
  const [confirmRestoreDaily, setConfirmRestoreDaily] = useState(false);
  const [confirmDeleteDaily, setConfirmDeleteDaily] = useState(false);
  const [confirmRestoreFile, setConfirmRestoreFile] = useState(false);

  useEffect(() => {
    if (!canBackups) return;
    let active = true;
    const loadDaily = async () => {
      setLoadingDaily(true);
      try {
        setDailyCfg(getDailyBackupConfig(effectiveWorkspaceId));
        const rec = await getStoredDailyBackup(effectiveWorkspaceId);
        if (active) setStoredDaily(rec);
      } finally {
        if (active) setLoadingDaily(false);
      }
    };
    void loadDaily();
    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail;
      if (!detail || detail.workspaceId === effectiveWorkspaceId) {
        void loadDaily();
      }
    };
    window.addEventListener(DAILY_BACKUP_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(DAILY_BACKUP_EVENT, onUpdated);
    };
  }, [canBackups, effectiveWorkspaceId]);

  const todayCairo = getCairoNow().cairoDate;

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const pct = parsePercentToThousandths(defaultPctStr);
    if (!Number.isInteger(pct)) {
      setError('النسبة الافتراضية المقترحة غير صالحة');
      return;
    }
    setSavingSettings(true);
    try {
      await api.updateSettings({
        defaultProfitPercentThousandths: pct,
        dualApprovalEnabled: dualApproval,
      });
      setNotice('تم حفظ الإعدادات. ملاحظة: لا يتم تعديل أرباح أي عمليات سابقة.');
      onRefresh();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleExportBackup = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await api.exportBackup();
      downloadJsonFile(res.backup, `tahweelat_backup_${res.backup.exportedAtCairo.replace(/[: ]/g, '-')}.json`);
      recordExternalBackupDownload(effectiveWorkspaceId);
      setNotice('تم تصدير النسخة الاحتياطية الكاملة بنجاح مع رمز التحقق SHA-256');
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleFilePick = async (file: File) => {
    setError(null);
    setTestResult(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      setBackupFileData(parsed);
    } catch {
      setError('تعذر قراءة ملف النسخة الاحتياطية (تأكد أنه ملف JSON صحيح)');
    }
  };

  const handleTestRestore = async () => {
    if (!backupFileData) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.testRestoreBackup(backupFileData);
      setTestResult(res);
      if (res.valid && res.checksumMatch) {
        setNotice('نجح اختبار استعادة النسخة الاحتياطية وسلامة البيانات والتوقيع SHA-256 دون المساس بالبيانات الحالية');
      } else if (!res.checksumMatch) {
        setError('تحذير: رمز التحقق SHA-256 غير مطابق! قد يكون الملف تالفاً أو تم تعديله.');
      } else {
        setError('هيكل ملف النسخة الاحتياطية ناقص أو غير صالح.');
      }
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleToggleDailyBackup = async (enabled: boolean) => {
    setError(null);
    setNotice(null);
    const updated = setDailyBackupEnabled(effectiveWorkspaceId, enabled);
    setDailyCfg(updated);
    if (enabled) {
      setNotice('تم تفعيل النسخ الاحتياطي اليومي التلقائي (نسخة واحدة متجددة عند الساعة 12:00 ليلاً بتوقيت القاهرة).');
      if (updated.lastBackupDateCairo !== todayCairo) {
        setBusyDailyBackup(true);
        try {
          const res = await runDailyBackupIfDue(effectiveWorkspaceId, () => api.exportBackup());
          if (res.ran && res.record) {
            setStoredDaily(res.record);
            setDailyCfg(getDailyBackupConfig(effectiveWorkspaceId));
            setNotice('تم تفعيل النسخ اليومي وأخذ نسخة اليوم وحفظها تلقائياً داخل البرنامج.');
          } else if (res.skippedReason === 'error' && res.error) {
            setError(res.error);
          }
        } finally {
          setBusyDailyBackup(false);
        }
      }
    } else {
      setNotice('تم إيقاف النسخ الاحتياطي اليومي التلقائي مؤقتاً.');
    }
  };

  const handleRunDailyBackupNow = async () => {
    setError(null);
    setNotice(null);
    setConfirmRestoreDaily(false);
    setConfirmDeleteDaily(false);
    setBusyDailyBackup(true);
    try {
      const hadPrevious = Boolean(storedDaily);
      const res = await runDailyBackupIfDue(effectiveWorkspaceId, () => api.exportBackup(), { force: true });
      if (res.ran && res.record) {
        setStoredDaily(res.record);
        setDailyCfg(getDailyBackupConfig(effectiveWorkspaceId));
        setNotice(
          hadPrevious
            ? 'تم أخذ نسخة اليوم وحفظها تلقائياً، وتم حذف النسخة السابقة لاستبقاء نسخة واحدة فقط.'
            : 'تم أخذ نسخة اليوم وحفظها بنجاح داخل البرنامج.'
        );
      } else {
        setError(res.error || 'تعذر أخذ النسخة الاحتياطية الآن');
      }
    } finally {
      setBusyDailyBackup(false);
    }
  };

  const handleDownloadDailyBackup = () => {
    if (!storedDaily) return;
    setError(null);
    downloadJsonFile(
      storedDaily.backup,
      `tahweelat_daily_${storedDaily.cairoDate}_${storedDaily.exportedAtCairo.replace(/[: ]/g, '-')}.json`
    );
    recordExternalBackupDownload(effectiveWorkspaceId);
    setNotice('تم تحميل النسخة الاحتياطية اليومية المحفوظة إلى جهازك.');
  };

  const handleTestDailyBackup = async () => {
    if (!storedDaily) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.testRestoreBackup(storedDaily.backup);
      setTestResult(res);
      setNotice(
        res.checksumMatch
          ? 'نجح فحص النسخة اليومية وسلامة البيانات والتوقيع SHA-256 دون أي تعديل على البيانات الحالية.'
          : 'تم فحص النسخة اليومية ولكن رمز التحقق SHA-256 غير مطابق.'
      );
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRestoreDailyBackup = async () => {
    if (!storedDaily) return;
    setError(null);
    setNotice(null);
    setConfirmRestoreDaily(false);
    setBusyDailyBackup(true);
    try {
      const res = await api.restoreBackup(storedDaily.backup);
      if (res.token && res.user) {
        setAuthToken(res.token);
        onUserRestored(res.user);
      }
      setNotice('تمت استعادة البيانات من النسخة الاحتياطية اليومية بنجاح.');
      onRefresh();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyDailyBackup(false);
    }
  };

  const handleDeleteDailyBackup = async () => {
    setError(null);
    setNotice(null);
    setConfirmDeleteDaily(false);
    setConfirmRestoreDaily(false);
    try {
      await deleteStoredDailyBackup(effectiveWorkspaceId);
      setStoredDaily(null);
      setDailyCfg(getDailyBackupConfig(effectiveWorkspaceId));
      setNotice('تم حذف النسخة الاحتياطية اليومية المحفوظة محلياً.');
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRestoreNow = async () => {
    if (!backupFileData) return;
    setError(null);
    setNotice(null);
    setConfirmRestoreFile(false);
    try {
      const res = await api.restoreBackup(backupFileData);
      if (res.token && res.user) {
        setAuthToken(res.token);
        onUserRestored(res.user);
      }
      setNotice('تمت استعادة النسخة الاحتياطية الكاملة بنجاح');
      onRefresh();
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="space-y-6">
      {error && <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}
      {notice && <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{notice}</div>}

      {(user.isSuperAdmin || canUseMainChat(user)) && (
        <NotificationSettingsCard scope={user.isSuperAdmin ? 'admin' : 'chat_only'} />
      )}

      {canEditSettings && (
        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-slate-700" />
            <h2 className="text-base font-bold text-slate-900">إعدادات النظام واحتساب الأرباح</h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">نسبة الربح الافتراضية المقترحة (%)</label>
              <input
                type="text"
                inputMode="decimal"
                value={defaultPctStr}
                onChange={(e) => setDefaultPctStr(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
              />
              <p className="text-xs text-slate-500 mt-1.5">
                تظهر فقط كقيمة مقترحة عند تسجيل وارد جديد ويمكن تغييرها لكل عملية، ولا تعيد حساب أرباح العمليات القديمة مطلقاً.
              </p>
            </div>

            <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70 space-y-2">
              <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-900 cursor-pointer">
                <input type="checkbox" checked={dualApproval} onChange={(e) => setDualApproval(e.target.checked)} />
                <span>تفعيل الاعتماد المزدوج للعمليات الحساسة</span>
              </label>
              <p className="text-xs text-slate-600 leading-relaxed">
                عند التفعيل، يسجل المشرف العملية كقيد معلق ويعتمدها مشرف آخر يمتلك صلاحية الاعتماد (المدير الرئيسي مستثنى عند الحاجة).
              </p>
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
            <strong>قاعدة التقريب المعتمدة:</strong> {settings.roundingRuleDoc}
          </div>

          <div className="flex justify-end">
            <button type="submit" disabled={savingSettings} className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer">
              {savingSettings ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}
            </button>
          </div>
        </form>
      )}

      {canBackups && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2">
              <DatabaseBackup className="w-5 h-5 text-slate-700" />
              <div>
                <h2 className="text-base font-bold text-slate-900">النسخ الاحتياطي واختبار الاستعادة</h2>
                <p className="text-xs text-slate-500 mt-0.5">حفظ واسترجاع كامل قاعدة البيانات وسجل التدقيق مع التحقق التشفيري SHA-256</p>
              </div>
            </div>
            <button
              onClick={handleExportBackup}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              تصدير نسخة احتياطية كاملة (JSON)
            </button>
          </div>

          {/* Automatic Rolling Daily Backup (1 copy max, resets at 12:00 AM Cairo) */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between flex-wrap gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Clock className="w-4 h-4 text-indigo-700" />
                  <h3 className="text-sm font-bold text-slate-900">النسخ الاحتياطي اليومي التلقائي</h3>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                      dailyCfg.enabled
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {dailyCfg.enabled ? 'مفعّل — يومي' : 'متوقف'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  يُأخذ تلقائياً كل يوم عند الساعة <strong>12:00 ليلاً</strong> بتوقيت القاهرة (أو فور فتح البرنامج في اليوم الجديد)، وتُحذف النسخة السابقة تلقائياً بمجرد حفظ نسخة اليوم التالي لتبقى <strong>نسخة واحدة فقط</strong> محدثة باستمرار.
                </p>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg px-3 py-2 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={dailyCfg.enabled}
                  disabled={busyDailyBackup}
                  onChange={(e) => void handleToggleDailyBackup(e.target.checked)}
                />
                <span>تفعيل النسخ اليومي</span>
              </label>
            </div>

            {loadingDaily ? (
              <div className="text-xs text-slate-500 py-2">جارٍ قراءة النسخة اليومية المحفوظة...</div>
            ) : storedDaily ? (
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="space-y-0.5">
                    <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>النسخة اليومية المحفوظة حالياً (النسخة الوحيدة)</span>
                    </div>
                    <div className="text-xs text-slate-600 font-mono-num">
                      تاريخ اليوم: <strong>{storedDaily.cairoDate}</strong>
                      {' · '}
                      وقت الأخذ: <strong>{storedDaily.exportedAtCairo}</strong>
                      {' · '}
                      الحجم: <strong>{formatBackupSize(storedDaily.sizeBytes)}</strong>
                    </div>
                  </div>
                  {storedDaily.cairoDate === todayCairo && (
                    <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                      مُحدّثة لليوم
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-slate-700 bg-slate-50 rounded-lg p-3 border border-slate-100">
                  <div>المحافظ: <strong>{storedDaily.counts.wallets}</strong></div>
                  <div>الوارد: <strong>{storedDaily.counts.incomingTransactions}</strong></div>
                  <div>الصادر: <strong>{storedDaily.counts.outgoingTransactions}</strong></div>
                  <div>تحصيل الأرباح: <strong>{storedDaily.counts.profitCollections}</strong></div>
                  <div>صناديق التوفير: <strong>{storedDaily.counts.savingsBoxes}</strong></div>
                  <div>حركات التوفير: <strong>{storedDaily.counts.savingsMovements}</strong></div>
                  <div>التسويات: <strong>{storedDaily.counts.reconciliationAdjustments}</strong></div>
                  <div>سجل التدقيق: <strong>{storedDaily.counts.auditLogs}</strong></div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyDailyBackup}
                    onClick={() => void handleRunDailyBackupNow()}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${busyDailyBackup ? 'animate-spin' : ''}`} />
                    <span>{busyDailyBackup ? 'جارٍ أخذ النسخة...' : 'تحديث النسخة الآن'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadDailyBackup}
                    className="px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تحميل (JSON)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleTestDailyBackup()}
                    className="px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileCheck2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>فحص السلامة</span>
                  </button>

                  {user.isSuperAdmin && !confirmRestoreDaily && (
                    <button
                      type="button"
                      disabled={busyDailyBackup}
                      onClick={() => {
                        setConfirmDeleteDaily(false);
                        setConfirmRestoreDaily(true);
                      }}
                      className="px-3.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>استعادة</span>
                    </button>
                  )}

                  {!confirmDeleteDaily && (
                    <button
                      type="button"
                      disabled={busyDailyBackup}
                      onClick={() => {
                        setConfirmRestoreDaily(false);
                        setConfirmDeleteDaily(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف</span>
                    </button>
                  )}
                </div>

                {confirmRestoreDaily && (
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900">
                    <span>سيتم استبدال بيانات هذا الحساب بالنسخة المؤرخة ({storedDaily.cairoDate}). هل أنت متأكد؟</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyDailyBackup}
                        onClick={() => void handleRestoreDailyBackup()}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
                      >
                        تأكيد الاستعادة
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreDaily(false)}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                )}

                {confirmDeleteDaily && (
                  <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                    <span>هل تريد حذف النسخة اليومية المحفوظة محلياً؟ (سيتم أخذ نسخة جديدة تلقائياً غداً أو عند الضغط على تحديث).</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDeleteDailyBackup()}
                        className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                      >
                        تأكيد الحذف
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteDaily(false)}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-white border border-dashed border-slate-300 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600">
                  لا توجد نسخة يومية محفوظة على هذا الجهاز حتى الآن.
                </div>
                <button
                  type="button"
                  disabled={busyDailyBackup}
                  onClick={() => void handleRunDailyBackupNow()}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyDailyBackup ? 'animate-spin' : ''}`} />
                  <span>{busyDailyBackup ? 'جارٍ أخذ النسخة...' : 'أخذ نسخة اليوم الآن'}</span>
                </button>
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              تُحفظ النسخة التلقائية داخل البرنامج على هذا الجهاز/المتصفح لتجنب استهلاك مساحة قاعدة البيانات السحابية. للحفظ خارج الجهاز، يمكنك تحميلها كملف JSON عند الحاجة.
            </p>
          </div>

          <div className="border-t border-slate-200 pt-4 space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">اختيار ملف نسخة احتياطية للفحص أو الاستعادة</label>
              <input
                type="file"
                accept="application/json,.json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  setConfirmRestoreFile(false);
                  if (f) handleFilePick(f);
                }}
                className="text-xs text-slate-600 file:ml-3 file:py-2 file:px-4 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-slate-50"
              />
            </div>

            {backupFileData && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleTestRestore}
                    className="px-4 py-2 text-xs font-semibold text-slate-900 border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileCheck2 className="w-4 h-4 text-emerald-600" />
                    <span>اختبار استعادة النسخة الاحتياطية (فحص آمن)</span>
                  </button>
                  {user.isSuperAdmin && !confirmRestoreFile && (
                    <button
                      type="button"
                      onClick={() => setConfirmRestoreFile(true)}
                      className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-4 h-4" />
                      <span>استعادة البيانات من النسخة الآن</span>
                    </button>
                  )}
                </div>

                {confirmRestoreFile && (
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900">
                    <span>سيتم استبدال بيانات هذا الحساب بمحتوى الملف المحدد. هل أنت متأكد من المتابعة؟</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleRestoreNow()}
                        className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
                      >
                        تأكيد الاستعادة
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreFile(false)}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {testResult && (
              <div
                className={`p-4 rounded-xl border text-xs space-y-1.5 ${
                  testResult.checksumMatch === false || !testResult.valid
                    ? 'bg-rose-50 border-rose-300 text-rose-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <CheckCircle2
                    className={`w-4 h-4 ${
                      testResult.checksumMatch === false || !testResult.valid
                        ? 'text-rose-600'
                        : 'text-emerald-600'
                    }`}
                  />
                  <span>
                    {testResult.checksumMatch === false
                      ? 'النسخة مقروءة ولكن رمز التحقق SHA-256 غير مطابق — لا تستعدها'
                      : !testResult.valid
                      ? 'هيكل النسخة غير مكتمل — لا تستعدها'
                      : 'النسخة الاحتياطية سليمة وجاهزة للاستعادة'}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div>المحافظ: {testResult.counts.wallets ?? 0}</div>
                  <div>المستلمون: {testResult.counts.recipients ?? 0}</div>
                  <div>الوارد: {testResult.counts.incomingTransactions ?? 0}</div>
                  <div>الصادر: {testResult.counts.outgoingTransactions ?? 0}</div>
                  <div>تحصيل الأرباح: {testResult.counts.profitCollections ?? 0}</div>
                  <div>التسويات: {testResult.counts.reconciliationAdjustments ?? 0}</div>
                  <div>صناديق التوفير: {testResult.counts.savingsBoxes ?? 0}</div>
                  <div>حركات التوفير: {testResult.counts.savingsMovements ?? 0}</div>
                  {testResult.counts.walletBankLimits !== undefined && (
                    <div>المحافظ والبنوك: {testResult.counts.walletBankLimits}</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
