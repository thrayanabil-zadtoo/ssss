import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Info,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  computeRolloverAuditSummary,
  FINDING_CATEGORY_LABELS,
  FINDING_SEVERITY_LABELS,
  runWorkspaceIntegrityScan,
  type AuditFinding,
  type FindingSeverity,
} from '../lib/integrityScanner.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import type {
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
import type { NavTarget } from './DashboardView.tsx';

interface AuditIntegrityPanelProps {
  workspaceId: number;
  user: AuthUser;
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
  collections: ProfitCollection[];
  adjustments: ReconciliationAdjustment[];
  savingsBoxes: SavingsBox[];
  savingsMovements: SavingsMovement[];
  auditLogs: AuditLogEntry[];
  summary: DashboardSummary;
  canViewProfitTotals: boolean;
  onRefresh: () => void;
  onNavigate?: (target: NavTarget) => void;
}

function loadDismissed(wsId: number): string[] {
  try {
    const raw = localStorage.getItem(`tahweelat_audit_dismissed_ws_${wsId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveDismissed(wsId: number, ids: string[]): void {
  try {
    localStorage.setItem(`tahweelat_audit_dismissed_ws_${wsId}`, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

export const AuditIntegrityPanel: React.FC<AuditIntegrityPanelProps> = ({
  workspaceId,
  user,
  incoming,
  outgoing,
  wallets,
  collections,
  adjustments,
  savingsBoxes,
  savingsMovements,
  auditLogs,
  summary,
  canViewProfitTotals,
  onRefresh,
  onNavigate,
}) => {
  const [hasScanned, setHasScanned] = useState(false);
  const [scanTick, setScanTick] = useState(0);
  const [lastScannedAt, setLastScannedAt] = useState<string | null>(null);
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => loadDismissed(workspaceId));
  const [filter, setFilter] = useState<'active' | FindingSeverity | 'dismissed'>('active');
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const findings = useMemo<AuditFinding[]>(() => {
    if (!hasScanned) return [];
    return runWorkspaceIntegrityScan({
      incoming,
      outgoing,
      wallets,
      collections,
      adjustments,
      savingsBoxes,
      savingsMovements,
      auditLogs,
      summary,
      canViewProfitTotals,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasScanned, scanTick, incoming, outgoing, wallets, collections, adjustments, savingsBoxes, savingsMovements, auditLogs, summary, canViewProfitTotals]);

  const rolloverSummary = useMemo(() => {
    if (!hasScanned) return null;
    return computeRolloverAuditSummary({ incoming, outgoing });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasScanned, scanTick, incoming, outgoing]);

  const dismissedSet = useMemo(() => new Set(dismissedIds), [dismissedIds]);

  const counts = useMemo(() => {
    let active = 0;
    let critical = 0;
    let warning = 0;
    let info = 0;
    let dismissed = 0;
    for (const f of findings) {
      if (dismissedSet.has(f.id)) {
        dismissed += 1;
        continue;
      }
      active += 1;
      if (f.severity === 'critical') critical += 1;
      else if (f.severity === 'warning') warning += 1;
      else info += 1;
    }
    return { active, critical, warning, info, dismissed };
  }, [findings, dismissedSet]);

  const visibleFindings = useMemo(() => {
    if (filter === 'dismissed') return findings.filter((f) => dismissedSet.has(f.id));
    return findings.filter((f) => {
      if (dismissedSet.has(f.id)) return false;
      if (filter === 'active') return true;
      return f.severity === filter;
    });
  }, [findings, dismissedSet, filter]);

  const handleRunScan = () => {
    setHasScanned(true);
    setScanTick((n) => n + 1);
    setLastScannedAt(new Date().toLocaleTimeString('ar-EG'));
    setFeedback(null);
    setConfirmingId(null);
  };

  const handleDismiss = (id: string) => {
    const next = Array.from(new Set([...dismissedIds, id]));
    setDismissedIds(next);
    saveDismissed(workspaceId, next);
    if (confirmingId === id) setConfirmingId(null);
  };

  const handleRestore = (id: string) => {
    const next = dismissedIds.filter((x) => x !== id);
    setDismissedIds(next);
    saveDismissed(workspaceId, next);
  };

  const handleExecuteAction = async (finding: AuditFinding) => {
    const act = finding.action;
    if (!act) return;

    if (act.kind === 'navigate') {
      onNavigate?.(act.target);
      return;
    }

    // Require inline confirmation step for destructive / reversal actions
    if (
      (act.kind === 'reverse_incoming' ||
        act.kind === 'reverse_outgoing' ||
        act.kind === 'delete_savings_movement') &&
      confirmingId !== finding.id
    ) {
      setConfirmingId(finding.id);
      return;
    }

    setBusyId(finding.id);
    setFeedback(null);
    try {
      if (act.kind === 'reverse_incoming') {
        if (!userHasPermission(user, 'fin.reversal.create')) {
          throw new Error('لا تملك صلاحية عمل قيد عكسي للوارد.');
        }
        await api.reverseIncoming(act.txId, 'معالجة تكرار محتمل من الفحص الفوري لسجل التدقيق');
        setFeedback({ type: 'ok', text: `تم عمل قيد عكسي للعملية الواردة ${act.txCode} بنجاح.` });
      } else if (act.kind === 'reverse_outgoing') {
        if (!userHasPermission(user, 'fin.reversal.create')) {
          throw new Error('لا تملك صلاحية عمل قيد عكسي للصادر.');
        }
        await api.reverseOutgoing(act.txId, 'معالجة تكرار محتمل من الفحص الفوري لسجل التدقيق');
        setFeedback({ type: 'ok', text: `تم عمل قيد عكسي للعملية الصادرة ${act.txCode} بنجاح.` });
      } else if (act.kind === 'approve_incoming') {
        if (!userHasPermission(user, 'op.incoming.approve')) {
          throw new Error('لا تملك صلاحية اعتماد الوارد.');
        }
        await api.approveIncoming(act.txId);
        setFeedback({ type: 'ok', text: `تم اعتماد عملية الوارد ${act.txCode} بنجاح.` });
      } else if (act.kind === 'approve_outgoing') {
        if (!userHasPermission(user, 'op.outgoing.approve')) {
          throw new Error('لا تملك صلاحية اعتماد الصادر.');
        }
        await api.approveOutgoing(act.txId);
        setFeedback({ type: 'ok', text: `تم اعتماد عملية الصادر ${act.txCode} بنجاح.` });
      } else if (act.kind === 'approve_adjustment') {
        if (!userHasPermission(user, 'fin.adjustment.approve')) {
          throw new Error('لا تملك صلاحية اعتماد التسوية.');
        }
        await api.approveAdjustment(act.adjId);
        setFeedback({ type: 'ok', text: `تم اعتماد التسوية ${act.code} بنجاح.` });
      } else if (act.kind === 'delete_savings_movement') {
        await api.deleteSavingsMovement(act.movementId);
        setFeedback({ type: 'ok', text: `تم حذف حركة التوفير ${act.code} بنجاح.` });
      } else if (act.kind === 'sync_savings') {
        const res = await api.syncScheduledSavings();
        const createdCount = Number((res as any)?.createdCount ?? 0);
        setFeedback({
          type: 'ok',
          text:
            createdCount > 0
              ? `تمت مزامنة التوفير وإضافة ${createdCount} حركة مستحقة.`
              : 'صناديق التوفير محدّثة بالفعل ولا توجد استقطاعات معلقة.',
        });
        handleDismiss(finding.id);
      } else if (act.kind === 'assign_incoming_wallet_num') {
        await api.updateIncomingLimitWallet(act.txId, { limitWalletNumber: act.number, channel: act.channel });
        setFeedback({ type: 'ok', text: `تم ربط العملية الواردة ${act.txCode} بالرقم ${act.number}.` });
      } else if (act.kind === 'assign_outgoing_wallet_num') {
        await api.updateOutgoingLimitWallet(act.txId, { limitWalletNumber: act.number, channel: act.channel });
        setFeedback({ type: 'ok', text: `تم ربط العملية الصادرة ${act.txCode} بالرقم ${act.number}.` });
      }

      setConfirmingId(null);
      onRefresh();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'تعذر تنفيذ الإصلاح التلقائي.' });
    } finally {
      setBusyId(null);
    }
  };

  const severityStyles = (sev: FindingSeverity) => {
    switch (sev) {
      case 'critical':
        return {
          border: 'border-rose-200 bg-rose-50/40',
          badge: 'bg-rose-100 text-rose-800 border-rose-200',
          Icon: ShieldAlert,
          iconCls: 'text-rose-600',
        };
      case 'warning':
        return {
          border: 'border-amber-200 bg-amber-50/40',
          badge: 'bg-amber-100 text-amber-800 border-amber-200',
          Icon: AlertTriangle,
          iconCls: 'text-amber-600',
        };
      case 'info':
        return {
          border: 'border-slate-200 bg-slate-50/60',
          badge: 'bg-slate-200/70 text-slate-700 border-slate-300',
          Icon: Info,
          iconCls: 'text-slate-600',
        };
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="p-5 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-700 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900">الفحص الفوري للخلل والتكرار والتداخل</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              يفحص الوارد والصادر والمحافظ وأزواج الترحيل (XFER) والعمليات المعلقة من السنوات السابقة والأرباح والتوفير والحدود لاكتشاف أي تكرار أو اختلاط أو عدم تطابق.
            </p>
            {lastScannedAt && (
              <div className="text-[11px] text-slate-400 mt-1 font-mono-num">
                آخر فحص: {lastScannedAt}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={handleRunScan}
          className="px-4 py-2.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs sm:text-sm font-semibold flex items-center gap-2 cursor-pointer shrink-0 transition-colors"
        >
          <RefreshCw className="w-4 h-4" />
          <span>{hasScanned ? 'إعادة الفحص الشامل' : 'بدء الفحص الفوري'}</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`mx-5 mt-4 p-3 rounded-lg border text-xs sm:text-sm flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs underline cursor-pointer shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {!hasScanned ? (
        <div className="px-5 py-8 text-center text-xs sm:text-sm text-slate-500">
          اضغط «بدء الفحص الفوري» لتحليل جميع بيانات الحساب وعرض أي خلل أو تكرار أو تداخل محتمل مع خيارات الحل أو التجاهل.
        </div>
      ) : (
        <div className="p-5 space-y-4">
          {rolloverSummary && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <div
                className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                  rolloverSummary.issuePairs === 0
                    ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50/70 border-rose-200 text-rose-900'
                }`}
              >
                <span className="font-semibold">أزواج تحويلات الترحيل (XFER)</span>
                <span className="font-mono-num font-bold">
                  {rolloverSummary.completePairs} / {rolloverSummary.totalPairs} مكتمل
                </span>
              </div>
              <div
                className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                  rolloverSummary.prevYearPendingIncoming === 0
                    ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50/70 border-amber-200 text-amber-900'
                }`}
              >
                <span className="font-semibold">وارد معلق قبل {rolloverSummary.currentYear}</span>
                <span className="font-mono-num font-bold">
                  {rolloverSummary.prevYearPendingIncoming} عملية
                </span>
              </div>
              <div
                className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                  rolloverSummary.prevYearPendingOutgoing === 0
                    ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50/70 border-amber-200 text-amber-900'
                }`}
              >
                <span className="font-semibold">صادر معلق قبل {rolloverSummary.currentYear}</span>
                <span className="font-mono-num font-bold">
                  {rolloverSummary.prevYearPendingOutgoing} عملية
                </span>
              </div>
            </div>
          )}

          {/* Summary KPI & Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['active', `الكل النشط (${counts.active})`],
                  ['critical', `حرجة (${counts.critical})`],
                  ['warning', `تنبيهات (${counts.warning})`],
                  ['info', `معلومات (${counts.info})`],
                  ['dismissed', `متجاهَلة (${counts.dismissed})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                    filter === key
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {counts.active === 0 && (
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <ShieldCheck className="w-4 h-4" />
                <span>لا توجد مشاكل نشطة — الحساب سليم</span>
              </div>
            )}
          </div>

          {visibleFindings.length === 0 ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-8 text-center space-y-1.5">
              <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
              <div className="text-sm font-bold text-emerald-900">
                {filter === 'dismissed'
                  ? 'لا توجد ملاحظات متجاهَلة.'
                  : 'لم يتم العثور على أي مشاكل أو تداخلات في هذا التصنيف.'}
              </div>
              <div className="text-xs text-emerald-800/80">
                يمكنك إعادة الفحص في أي وقت بعد تسجيل أو تعديل العمليات.
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleFindings.map((f) => {
                const st = severityStyles(f.severity);
                const SevIcon = st.Icon;
                const isDismissed = dismissedSet.has(f.id);
                const isConfirming = confirmingId === f.id;
                const isBusy = busyId === f.id;
                const act = f.action;
                const confirmText =
                  act &&
                  (act.kind === 'reverse_incoming' ||
                    act.kind === 'reverse_outgoing' ||
                    act.kind === 'delete_savings_movement')
                    ? act.confirmText
                    : null;

                return (
                  <div key={f.id} className={`rounded-xl border p-4 space-y-3 ${st.border}`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <SevIcon className={`w-5 h-5 shrink-0 mt-0.5 ${st.iconCls}`} />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900">{f.title}</span>
                            <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${st.badge}`}>
                              {FINDING_SEVERITY_LABELS[f.severity]}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-white border border-slate-200 text-slate-600">
                              {FINDING_CATEGORY_LABELS[f.category]}
                            </span>
                          </div>
                          <div className="text-xs text-slate-700 leading-relaxed">
                            <strong className="text-slate-900">التحليل: </strong>
                            {f.analysis}
                          </div>
                          <div className="text-xs text-indigo-900 bg-white/80 border border-slate-200/80 rounded-lg px-3 py-2 leading-relaxed">
                            <strong>الحل المقترح: </strong>
                            {f.suggestion}
                          </div>
                        </div>
                      </div>
                    </div>

                    {isConfirming && confirmText && (
                      <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 space-y-2">
                        <div className="font-semibold">{confirmText}</div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleExecuteAction(f)}
                            className="px-3.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? 'جارٍ التنفيذ...' : 'تأكيد تنفيذ الحل'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmingId(null)}
                            className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 cursor-pointer"
                          >
                            تراجع
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 font-mono-num">
                        {f.refs.map((r, i) => (
                          <span key={i} className="px-2 py-0.5 rounded bg-white border border-slate-200">
                            {r}
                          </span>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {!isDismissed ? (
                          <>
                            {act && !isConfirming && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleExecuteAction(f)}
                                className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <Wrench className="w-3.5 h-3.5" />
                                <span>{isBusy ? 'جارٍ التنفيذ...' : act.label}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDismiss(f.id)}
                              className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>تركها / تجاهل</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleRestore(f.id)}
                            className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>إعادة إظهار للمراجعة</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
