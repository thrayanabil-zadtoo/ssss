import React, { useMemo, useState } from 'react';
import { AlertTriangle, Coins, Download, Plus, Printer } from 'lucide-react';
import { exportToExcel, type PrintableReportData } from '../lib/exportUtils.ts';
import { formatPercentFromThousandths, formatPiasters, parsePercentToThousandths } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  PROFIT_METHOD_LABELS,
  type AuthUser,
  type DashboardSummary,
  type IncomingTransaction,
  type ProfitCollection,
  type ProfitMethod,
  type WalletRecord,
} from '../shared/types.ts';
import { IncomingDetailModal } from './TransactionModals.tsx';

interface ProfitsViewProps {
  user: AuthUser;
  summary: DashboardSummary;
  incoming: IncomingTransaction[];
  collections: ProfitCollection[];
  wallets: WalletRecord[];
  canViewTotals: boolean;
  initialTab?: 'ledger' | 'collections';
  onOpenCollectProfit: () => void;
  onRefresh: () => void;
  onPrintReport: (report: PrintableReportData) => void;
}

export const ProfitsView: React.FC<ProfitsViewProps> = ({
  user,
  summary,
  incoming,
  collections,
  wallets,
  canViewTotals,
  initialTab = 'ledger',
  onOpenCollectProfit,
  onRefresh,
  onPrintReport,
}) => {
  const [activeTab, setActiveTab] = useState<'ledger' | 'collections'>(initialTab);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [walletFilter, setWalletFilter] = useState('all');
  const [senderSearch, setSenderSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<string>('all');
  const [percentFilterStr, setPercentFilterStr] = useState('');
  const [selectedTx, setSelectedTx] = useState<IncomingTransaction | null>(null);

  const canCollect = userHasPermission(user, 'op.profit.collect');
  const approvedIncoming = useMemo(() => incoming.filter((t) => t.status === 'approved'), [incoming]);

  const filteredIncoming = useMemo(() => {
    const q = senderSearch.trim().toLowerCase();
    const pctFilter = percentFilterStr.trim() ? parsePercentToThousandths(percentFilterStr) : null;
    return approvedIncoming.filter((t) => {
      const d = t.txDateCairo.slice(0, 10);
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      if (walletFilter !== 'all' && String(t.walletId) !== walletFilter) return false;
      if (methodFilter !== 'all' && t.profitMethod !== methodFilter) return false;
      if (pctFilter !== null && Number.isInteger(pctFilter) && t.profitPercentThousandths !== pctFilter) return false;
      if (q) {
        const hay = `${t.txCode} ${t.senderName} ${t.senderPhone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [approvedIncoming, dateFrom, dateTo, walletFilter, senderSearch, methodFilter, percentFilterStr]);

  const filteredProfitSum = useMemo(
    () => filteredIncoming.reduce((acc, t) => acc + t.profitPiasters, 0),
    [filteredIncoming]
  );

  const ledgerHeaders = ['رقم العملية', 'التاريخ', 'المرسل', 'الحساب', 'مبلغ الوارد', 'طريقة الربح', 'النسبة / الثابت', 'الربح المعتمد'];
  const buildLedgerRows = () =>
    filteredIncoming.map((t) => [
      t.txCode,
      t.txDateCairo,
      t.senderName || '—',
      t.walletName,
      formatPiasters(t.amountPiasters, false),
      PROFIT_METHOD_LABELS[t.profitMethod],
      t.profitMethod === 'percentage'
        ? formatPercentFromThousandths(t.profitPercentThousandths)
        : t.profitMethod === 'fixed'
        ? formatPiasters(t.profitFixedPiasters, false)
        : '0',
      formatPiasters(t.profitPiasters, false),
    ]);

  return (
    <div className="space-y-5">
      {summary.overCollectedWarning && canViewTotals && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-3 text-amber-900 text-sm">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
          <span>
            تحذير مراجعة: تم تحصيل أرباح تتجاوز إجمالي الربح المستحق بمقدار{' '}
            <strong className="font-mono-num">{formatPiasters(Math.abs(summary.uncollectedProfitPiasters))}</strong> (رصيد غير محصل سالب).
          </span>
        </div>
      )}

      {/* Primary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الوارد المعتمد</div>
          <div className="text-xl font-bold text-emerald-700 font-mono-num mt-1">{formatPiasters(summary.totalIncomingPiasters)}</div>
        </div>
        <button
          type="button"
          onClick={() => setActiveTab('ledger')}
          className="text-right bg-white border border-slate-200 hover:border-indigo-400 rounded-xl p-4 cursor-pointer transition-colors"
        >
          <div className="text-xs text-slate-500">إجمالي الأرباح المستحقة (اضغط للتفاصيل)</div>
          <div className="text-xl font-bold text-indigo-700 font-mono-num mt-1">{formatPiasters(summary.totalProfitDuePiasters)}</div>
        </button>
        {canViewTotals && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('collections')}
              className="text-right bg-white border border-slate-200 hover:border-indigo-400 rounded-xl p-4 cursor-pointer transition-colors"
            >
              <div className="text-xs text-slate-500">الربح المحصل فعلياً (اضغط للسجل)</div>
              <div className="text-xl font-bold text-slate-900 font-mono-num mt-1">{formatPiasters(summary.totalProfitCollectedPiasters)}</div>
            </button>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">الربح غير المحصل</div>
              <div className={`text-xl font-bold font-mono-num mt-1 ${summary.overCollectedWarning ? 'text-amber-700' : 'text-slate-900'}`}>
                {formatPiasters(summary.uncollectedProfitPiasters)}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Period & Method Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs text-slate-500">أرباح اليوم</div>
          <div className="text-base font-bold font-mono-num text-slate-900 mt-1">{formatPiasters(summary.profitStats.todayProfitPiasters)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs text-slate-500">أرباح الشهر</div>
          <div className="text-base font-bold font-mono-num text-slate-900 mt-1">{formatPiasters(summary.profitStats.monthProfitPiasters)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs text-slate-500">أرباح السنة</div>
          <div className="text-base font-bold font-mono-num text-slate-900 mt-1">{formatPiasters(summary.profitStats.yearProfitPiasters)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs text-slate-500">عمليات بنسبة مئوية</div>
          <div className="text-base font-bold font-mono-num text-indigo-700 mt-1">{summary.profitStats.percentageCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs text-slate-500">عمليات بربح ثابت</div>
          <div className="text-base font-bold font-mono-num text-indigo-700 mt-1">{summary.profitStats.fixedCount}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs text-slate-500">عمليات بدون ربح</div>
          <div className="text-base font-bold font-mono-num text-slate-600 mt-1">{summary.profitStats.noneCount}</div>
        </div>
      </div>

      {/* Tabs & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            onClick={() => setActiveTab('ledger')}
            className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              activeTab === 'ledger' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            سجل أرباح عمليات الوارد ({filteredIncoming.length})
          </button>
          <button
            onClick={() => setActiveTab('collections')}
            className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              activeTab === 'collections' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            دفتر تحصيل الأرباح المستقل ({collections.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          {activeTab === 'ledger' && (
            <>
              <button
                onClick={() => exportToExcel('أرباح الوارد', 'tahweelat_profits', ledgerHeaders, buildLedgerRows())}
                className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير Excel</span>
              </button>
              <button
                onClick={() =>
                  onPrintReport({
                    title: 'تقرير الأرباح التفصيلي',
                    subtitle: `إجمالي الأرباح المستحقة: ${formatPiasters(filteredProfitSum)}`,
                    generatedAt: new Date().toLocaleString('ar-EG'),
                    summaryPairs: [
                      { label: 'الأرباح المستحقة', value: formatPiasters(summary.totalProfitDuePiasters) },
                      { label: 'الأرباح المحصلة', value: formatPiasters(summary.totalProfitCollectedPiasters) },
                      { label: 'غير المحصل', value: formatPiasters(summary.uncollectedProfitPiasters) },
                    ],
                    headers: ledgerHeaders,
                    rows: buildLedgerRows(),
                  })
                }
                className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة / PDF</span>
              </button>
            </>
          )}
          {canCollect && (
            <button
              onClick={onOpenCollectProfit}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>تسجيل تحصيل ربح</span>
            </button>
          )}
        </div>
      </div>

      {activeTab === 'ledger' ? (
        <div className="space-y-4">
          {/* Profit Filters */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
            <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg" />
            <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg" />
            <select value={walletFilter} onChange={(e) => setWalletFilter(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              <option value="all">كل الحسابات</option>
              {wallets.map((w) => (
                <option key={w.id} value={String(w.id)}>
                  {w.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={senderSearch}
              onChange={(e) => setSenderSearch(e.target.value)}
              placeholder="اسم المرسل أو رقم العملية..."
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            <select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
              <option value="all">كل طرق الاحتساب</option>
              {(Object.keys(PROFIT_METHOD_LABELS) as ProfitMethod[]).map((m) => (
                <option key={m} value={m}>
                  {PROFIT_METHOD_LABELS[m]}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={percentFilterStr}
              onChange={(e) => setPercentFilterStr(e.target.value)}
              placeholder="فلترة بنسبة محددة (مثال 2.5)"
              className="px-2.5 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-right font-medium px-3 py-3">رقم العملية</th>
                    <th className="text-right font-medium px-3 py-3">التاريخ والوقت</th>
                    <th className="text-right font-medium px-3 py-3">المرسل / الحساب</th>
                    <th className="text-right font-medium px-3 py-3">مبلغ الوارد</th>
                    <th className="text-right font-medium px-3 py-3">طريقة الحساب</th>
                    <th className="text-right font-medium px-3 py-3">النسبة / الثابت</th>
                    <th className="text-right font-medium px-3 py-3">المعادلة والنتيجة</th>
                    <th className="text-right font-medium px-3 py-3">الربح المعتمد</th>
                    <th className="text-right font-medium px-3 py-3">المسجل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredIncoming.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                        لا توجد عمليات أرباح مطابقة للفلتر الحالي.
                      </td>
                    </tr>
                  ) : (
                    filteredIncoming.map((t) => (
                      <tr key={t.id} onClick={() => setSelectedTx(t)} className="hover:bg-slate-50 cursor-pointer transition-colors">
                        <td className="px-3 py-3 font-mono-num font-semibold text-slate-900 whitespace-nowrap">{t.txCode}</td>
                        <td className="px-3 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">{t.txDateCairo}</td>
                        <td className="px-3 py-3 text-xs">
                          <div className="text-slate-900">{t.senderName || '—'}</div>
                          <div className="text-slate-500">{t.walletName}</div>
                        </td>
                        <td className="px-3 py-3 font-mono-num text-emerald-700 font-semibold whitespace-nowrap">{formatPiasters(t.amountPiasters)}</td>
                        <td className="px-3 py-3 text-xs text-slate-700">{PROFIT_METHOD_LABELS[t.profitMethod]}</td>
                        <td className="px-3 py-3 font-mono-num text-xs text-slate-800">
                          {t.profitMethod === 'percentage'
                            ? formatPercentFromThousandths(t.profitPercentThousandths)
                            : t.profitMethod === 'fixed'
                            ? formatPiasters(t.profitFixedPiasters)
                            : '0'}
                        </td>
                        <td className="px-3 py-3 text-xs text-slate-600 max-w-xs truncate">{t.profitFormulaText || '—'}</td>
                        <td className="px-3 py-3 font-mono-num font-bold text-indigo-700 whitespace-nowrap">{formatPiasters(t.profitPiasters)}</td>
                        <td className="px-3 py-3 text-xs text-slate-600">{t.createdByUsername}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-xs sm:text-sm">
                  <tr>
                    <td colSpan={7} className="px-3 py-3 text-slate-800">
                      مجموع الأرباح للنتائج الظاهرة ({filteredIncoming.length} عملية)
                    </td>
                    <td className="px-3 py-3 font-mono-num text-indigo-700">{formatPiasters(filteredProfitSum)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2 text-xs text-slate-600 bg-slate-50/70">
            <Coins className="w-4 h-4 text-indigo-600" />
            <span>سجل مستقل لتحصيل الأرباح الفعلية — لا يضاف إلى إجمالي الوارد ولا يُحتسب عليه ربح جديد.</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-right font-medium px-4 py-3">رقم السند</th>
                  <th className="text-right font-medium px-4 py-3">تاريخ ووقت التحصيل</th>
                  <th className="text-right font-medium px-4 py-3">المبلغ المحصل</th>
                  <th className="text-right font-medium px-4 py-3">الحساب المستقبل</th>
                  <th className="text-right font-medium px-4 py-3">طريقة التحصيل</th>
                  <th className="text-right font-medium px-4 py-3">الرقم المرجعي</th>
                  <th className="text-right font-medium px-4 py-3">الملاحظات</th>
                  <th className="text-right font-medium px-4 py-3">المستخدم</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {collections.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-slate-500">
                      لم يتم تسجيل أي عمليات تحصيل أرباح حتى الآن.
                    </td>
                  </tr>
                ) : (
                  collections.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono-num font-semibold text-slate-900">{c.collectionCode}</td>
                      <td className="px-4 py-3 font-mono-num text-xs text-slate-600">{c.collectedAtCairo}</td>
                      <td className="px-4 py-3 font-mono-num font-bold text-indigo-700">{formatPiasters(c.amountPiasters)}</td>
                      <td className="px-4 py-3 text-slate-800">{c.walletName}</td>
                      <td className="px-4 py-3 text-slate-700">{c.collectionMethod || '—'}</td>
                      <td className="px-4 py-3 font-mono-num text-xs text-slate-600">{c.referenceNumber || '—'}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{c.notes || '—'}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{c.createdByUsername}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {selectedTx && (
        <IncomingDetailModal
          tx={selectedTx}
          allIncoming={incoming}
          user={user}
          onClose={() => setSelectedTx(null)}
          onUpdated={onRefresh}
        />
      )}
    </div>
  );
};
