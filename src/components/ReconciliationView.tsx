import React, { useState } from 'react';
import { CheckCircle2, Scale } from 'lucide-react';
import { api } from '../lib/api.ts';
import { formatPiasters, parseEgpToPiasters } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import type { AppSettings, AuthUser, ReconciliationAdjustment, WalletRecord } from '../shared/types.ts';
import { PaginationBar, usePagination } from './Pagination.tsx';

interface ReconciliationViewProps {
  user: AuthUser;
  wallets: WalletRecord[];
  adjustments: ReconciliationAdjustment[];
  settings: AppSettings;
  onRefresh: () => void;
}

export const ReconciliationView: React.FC<ReconciliationViewProps> = ({
  user,
  wallets,
  adjustments,
  settings,
  onRefresh,
}) => {
  const [actualInputs, setActualInputs] = useState<Record<number, string>>({});
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const adjPaging = usePagination(adjustments, 20);

  const canCreateAdj = userHasPermission(user, 'fin.reversal.create');
  const canApproveAdj = userHasPermission(user, 'fin.adjustment.approve');
  const canApproveDirect = canApproveAdj && (!settings.dualApprovalEnabled || user.isSuperAdmin);

  const handleCreateAdjustment = async (wallet: WalletRecord, approveImmediately: boolean) => {
    setError(null);
    setSuccessMsg(null);
    const raw = actualInputs[wallet.id] ?? '';
    const actualPiasters = parseEgpToPiasters(raw);
    if (!Number.isInteger(actualPiasters)) {
      setError(`يرجى إدخال الرصيد الفعلي لحساب "${wallet.name}" بشكل صحيح`);
      return;
    }
    const reason = (reasons[wallet.id] ?? '').trim();
    if (!reason) {
      setError(`يرجى كتابة سبب قيد التسوية لحساب "${wallet.name}"`);
      return;
    }
    setBusyId(wallet.id);
    try {
      await api.createAdjustment({
        walletId: wallet.id,
        actualBalancePiasters: actualPiasters,
        reason,
        approveImmediately,
      });
      setActualInputs((prev) => ({ ...prev, [wallet.id]: '' }));
      setReasons((prev) => ({ ...prev, [wallet.id]: '' }));
      setSuccessMsg(approveImmediately ? 'تم تسجيل واعتماد قيد التسوية بنجاح' : 'تم تسجيل قيد التسوية المعلق بانتظار الاعتماد');
      onRefresh();
    } catch (err: any) {
      setError(err.message || 'تعذر تسجيل التسوية');
    } finally {
      setBusyId(null);
    }
  };

  const handleApprovePending = async (adjId: number) => {
    setError(null);
    setSuccessMsg(null);
    try {
      await api.approveAdjustment(adjId);
      setSuccessMsg('تم اعتماد قيد التسوية وتحديث رصيد الحساب');
      onRefresh();
    } catch (err: any) {
      setError(err.message || 'تعذر اعتماد التسوية');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-start gap-3">
          <Scale className="w-5 h-5 text-slate-700 mt-0.5 shrink-0" />
          <div>
            <h2 className="text-base font-bold text-slate-900">المطابقة المالية وتسوية الأرصدة</h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              {canCreateAdj
                ? 'أدخل الرصيد الفعلي الظاهر في كل محفظة أو حساب بنكي لمقارنته بالرصيد المسجل بالحساب (شامل العمولة ومخصوماً منه عمولات البنك على الصادر لأغراض المطابقة الفعلية). لا يقوم البرنامج بتعديل الأرصدة تلقائياً؛ بل ينشئ قيد تسوية مستقل بعد مراجعتك واعتمادك.'
                : 'وضع المشاهدة فقط — يمكنك الاطلاع على الأرصدة المسجلة وسجل قيود التسويات والمطابقات دون إنشاء تسويات جديدة.'}
            </p>
          </div>
        </div>
      </div>

      {error && <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}
      {successMsg && <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{successMsg}</div>}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-right font-medium px-4 py-3">الحساب / المحفظة</th>
                <th className="text-right font-medium px-4 py-3">المسجل بالحساب (شامل العمولة)</th>
                {canCreateAdj && <th className="text-right font-medium px-4 py-3">الرصيد الفعلي المدخل</th>}
                {canCreateAdj && <th className="text-right font-medium px-4 py-3">الفرق (الفعلي - المسجل)</th>}
                {canCreateAdj && <th className="text-right font-medium px-4 py-3">سبب التسوية (عند وجود فرق)</th>}
                {canCreateAdj && <th className="text-right font-medium px-4 py-3">تسجيل تسوية</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {wallets.map((w) => {
                const rawVal = actualInputs[w.id] ?? '';
                const parsedActual = rawVal.trim() ? parseEgpToPiasters(rawVal) : null;
                const diff = parsedActual !== null && Number.isInteger(parsedActual) ? parsedActual - w.bookBalancePiasters : null;

                return (
                  <tr key={w.id}>
                    <td className="px-4 py-3 font-semibold text-slate-900">{w.name}</td>
                    <td className="px-4 py-3 font-mono-num font-bold text-slate-900">{formatPiasters(w.bookBalancePiasters)}</td>
                    {canCreateAdj && (
                      <>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={rawVal}
                            onChange={(e) => setActualInputs((prev) => ({ ...prev, [w.id]: e.target.value }))}
                            placeholder="أدخل الفعلي..."
                            className="w-36 px-3 py-1.5 text-sm font-mono-num border border-slate-300 rounded-lg"
                          />
                        </td>
                        <td className="px-4 py-3 font-mono-num font-bold">
                          {diff === null ? (
                            <span className="text-slate-400">—</span>
                          ) : diff === 0 ? (
                            <span className="text-emerald-700">متطابق (0 ج.م)</span>
                          ) : (
                            <span className={diff > 0 ? 'text-emerald-700' : 'text-rose-700'}>
                              {diff > 0 ? `+${formatPiasters(diff)}` : formatPiasters(diff)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            value={reasons[w.id] ?? ''}
                            onChange={(e) => setReasons((prev) => ({ ...prev, [w.id]: e.target.value }))}
                            placeholder="سبب الفرق أو التسوية..."
                            className="w-52 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                          />
                        </td>
                      </>
                    )}
                    {canCreateAdj && (
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId === w.id || diff === null || diff === 0}
                            onClick={() => handleCreateAdjustment(w, canApproveDirect)}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg whitespace-nowrap cursor-pointer"
                          >
                            {canApproveDirect ? 'تسجيل واعتماد التسوية' : 'حفظ كقيد تسوية معلق'}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Adjustments History */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-base font-bold text-slate-900">سجل قيود التسويات والمطابقات</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-right font-medium px-4 py-3">رقم التسوية</th>
                <th className="text-right font-medium px-4 py-3">التاريخ</th>
                <th className="text-right font-medium px-4 py-3">الحساب</th>
                <th className="text-right font-medium px-4 py-3">المسجل وقت الفحص</th>
                <th className="text-right font-medium px-4 py-3">الفعلي</th>
                <th className="text-right font-medium px-4 py-3">قيمة التسوية</th>
                <th className="text-right font-medium px-4 py-3">السبب</th>
                <th className="text-right font-medium px-4 py-3">الحالة / الاعتماد</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {adjustments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                    لا توجد قيود تسوية مسجلة بعد.
                  </td>
                </tr>
              ) : (
                adjPaging.pagedItems.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono-num font-semibold text-slate-900">{a.adjustmentCode}</td>
                    <td className="px-4 py-3 font-mono-num text-xs text-slate-600">{a.createdAtCairo}</td>
                    <td className="px-4 py-3 text-slate-800">{a.walletName}</td>
                    <td className="px-4 py-3 font-mono-num text-slate-700">{formatPiasters(a.bookBalanceAtCheckPiasters)}</td>
                    <td className="px-4 py-3 font-mono-num text-slate-700">{formatPiasters(a.actualBalancePiasters)}</td>
                    <td className={`px-4 py-3 font-mono-num font-bold ${a.adjustmentPiasters >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {a.adjustmentPiasters >= 0 ? `+${formatPiasters(a.adjustmentPiasters)}` : formatPiasters(a.adjustmentPiasters)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{a.reason}</td>
                    <td className="px-4 py-3 text-xs">
                      {a.status === 'approved' ? (
                        <span className="text-emerald-700 font-medium">معتمدة ({a.approvedByUsername})</span>
                      ) : canApproveAdj ? (
                        <button
                          onClick={() => handleApprovePending(a.id)}
                          className="px-3 py-1 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>اعتماد</span>
                        </button>
                      ) : (
                        <span className="text-amber-700">معلقة ({a.createdByUsername})</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar
          currentPage={adjPaging.page}
          totalItems={adjPaging.totalItems}
          pageSize={adjPaging.pageSize}
          onPageChange={adjPaging.setPage}
          onPageSizeChange={adjPaging.setPageSize}
          itemLabel="قيد تسوية"
        />
      </div>
    </div>
  );
};
