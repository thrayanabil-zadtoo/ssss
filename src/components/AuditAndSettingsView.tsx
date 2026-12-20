import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, DatabaseBackup, FileCheck2, Search, Settings, Upload } from 'lucide-react';
import { api, setAuthToken } from '../lib/api.ts';
import { downloadJsonFile } from '../lib/exportUtils.ts';
import { formatPercentFromThousandths, parsePercentToThousandths } from '../shared/money.ts';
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
import { AuditIntegrityPanel } from './AuditIntegrityPanel.tsx';
import type { NavTarget } from './DashboardView.tsx';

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
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث في سجل التدقيق..."
              className="pr-9 pl-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          </div>
          <select value={outcomeFilter} onChange={(e) => setOutcomeFilter(e.target.value as any)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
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
                filtered.map((l) => (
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
      </div>
    </div>
  );
};

interface SettingsAndBackupViewProps {
  user: AuthUser;
  settings: AppSettings;
  onRefresh: () => void;
  onUserRestored: (user: AuthUser) => void;
}

export const SettingsAndBackupView: React.FC<SettingsAndBackupViewProps> = ({
  user,
  settings,
  onRefresh,
  onUserRestored,
}) => {
  const canEditSettings = userHasPermission(user, 'admin.settings');
  const canBackups = userHasPermission(user, 'admin.backups');

  const [defaultPctStr, setDefaultPctStr] = useState(
    formatPercentFromThousandths(settings.defaultProfitPercentThousandths).replace('%', '')
  );
  const [dualApproval, setDualApproval] = useState(settings.dualApprovalEnabled);
  const [savingSettings, setSavingSettings] = useState(false);

  const [backupFileData, setBackupFileData] = useState<any | null>(null);
  const [testResult, setTestResult] = useState<{ valid: boolean; counts: Record<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
      setNotice('نجح اختبار استعادة النسخة الاحتياطية وسلامة البيانات بنسبة 100% دون المساس بالبيانات الحالية');
    } catch (err: any) {
      setError(err.message);
    }
  };

  const handleRestoreNow = async () => {
    if (!backupFileData) return;
    setError(null);
    setNotice(null);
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
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2">
              <DatabaseBackup className="w-5 h-5 text-slate-700" />
              <div>
                <h2 className="text-base font-bold text-slate-900">النسخ الاحتياطي واختبار الاستعادة</h2>
                <p className="text-xs text-slate-500 mt-0.5">حفظ واسترجاع كامل قاعدة البيانات والصلاحيات وسجل التدقيق مع التحقق التشفيري SHA-256</p>
              </div>
            </div>
            <button
              onClick={handleExportBackup}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              تصدير نسخة احتياطية كاملة (JSON)
            </button>
          </div>

          <div className="border-t border-slate-200 pt-4 space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">اختيار ملف نسخة احتياطية للفحص أو الاستعادة</label>
              <input
                type="file"
                accept="application/json,.json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFilePick(f);
                }}
                className="text-xs text-slate-600 file:ml-3 file:py-2 file:px-4 file:rounded-lg file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-slate-50"
              />
            </div>

            {backupFileData && (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleTestRestore}
                  className="px-4 py-2 text-xs font-semibold text-slate-900 border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <FileCheck2 className="w-4 h-4 text-emerald-600" />
                  <span>اختبار استعادة النسخة الاحتياطية (فحص آمن)</span>
                </button>
                {user.isSuperAdmin && (
                  <button
                    type="button"
                    onClick={handleRestoreNow}
                    className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>استعادة البيانات من النسخة الآن</span>
                  </button>
                )}
              </div>
            )}

            {testResult && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1.5">
                <div className="flex items-center gap-1.5 font-bold">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>النسخة الاحتياطية سليمة وجاهزة للاستعادة</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div>المستخدمون: {testResult.counts.users}</div>
                  <div>المحافظ: {testResult.counts.wallets}</div>
                  <div>الوارد: {testResult.counts.incoming}</div>
                  <div>الصادر: {testResult.counts.outgoing}</div>
                  <div>تحصيل الأرباح: {testResult.counts.profitCollections}</div>
                  <div>التسويات: {testResult.counts.adjustments}</div>
                  <div>سجل التدقيق: {testResult.counts.auditLogs}</div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
