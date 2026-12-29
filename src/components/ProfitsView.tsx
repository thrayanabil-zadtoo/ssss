import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Coins, Download, Landmark, Pencil, Plus, Printer, Trash2, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { exportToExcel, type PrintableReportData } from '../lib/exportUtils.ts';
import {
  computeMonthlyDailyAverage,
  formatPercentFromThousandths,
  formatPiasters,
  getCairoNow,
  parseEgpToPiasters,
  parsePercentToThousandths,
} from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  BANK_FEE_SOURCE_LABELS,
  PROFIT_METHOD_LABELS,
  type AuthUser,
  type BankFeeSource,
  type DashboardSummary,
  type IncomingTransaction,
  type OutgoingTransaction,
  type ProfitCollection,
  type ProfitMethod,
  type WalletRecord,
} from '../shared/types.ts';
import { PaginationBar, usePagination } from './Pagination.tsx';
import { IncomingDetailModal, OutgoingDetailModal } from './TransactionModals.tsx';

interface ProfitsViewProps {
  user: AuthUser;
  summary: DashboardSummary;
  incoming: IncomingTransaction[];
  outgoing?: OutgoingTransaction[];
  collections: ProfitCollection[];
  wallets: WalletRecord[];
  canViewTotals: boolean;
  initialTab?: 'ledger' | 'collections' | 'bank_fees';
  onOpenCollectProfit: () => void;
  onRefresh: () => void;
  onPrintReport: (report: PrintableReportData) => void;
}

export const ProfitsView: React.FC<ProfitsViewProps> = ({
  user,
  summary,
  incoming,
  outgoing = [],
  collections,
  wallets,
  canViewTotals,
  initialTab = 'ledger',
  onOpenCollectProfit,
  onRefresh,
  onPrintReport,
}) => {
  const [activeTab, setActiveTab] = useState<'ledger' | 'collections' | 'bank_fees'>(initialTab);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [walletFilter, setWalletFilter] = useState('all');
  const [senderSearch, setSenderSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState<string>('all');
  const [percentFilterStr, setPercentFilterStr] = useState('');
  const [onlyWithBankFee, setOnlyWithBankFee] = useState(true);
  const [selectedTx, setSelectedTx] = useState<IncomingTransaction | null>(null);
  const [selectedOutgoingTx, setSelectedOutgoingTx] = useState<OutgoingTransaction | null>(null);
  const [selectedOutgoingMode, setSelectedOutgoingMode] = useState<'view' | 'editBankFee'>('view');
  const [editingCollection, setEditingCollection] = useState<ProfitCollection | null>(null);
  const [deletingCollection, setDeletingCollection] = useState<ProfitCollection | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const canCollect = userHasPermission(user, 'op.profit.collect');
  const canManageCollections =
    user.isSuperAdmin ||
    Boolean(user.isBranchOwner) ||
    userHasPermission(user, 'op.profit.collect') ||
    userHasPermission(user, 'fin.tx.correct');
  const canEditApprovedOutgoing =
    userHasPermission(user, 'op.outgoing.approve') || userHasPermission(user, 'fin.tx.correct');
  const canEditOutgoingRow = (t: OutgoingTransaction) =>
    t.entryKind === 'normal' && !t.hasReversal && canEditApprovedOutgoing;
  const approvedIncoming = useMemo(() => incoming.filter((t) => t.status === 'approved'), [incoming]);
  const approvedOutgoing = useMemo(() => outgoing.filter((t) => t.status === 'approved'), [outgoing]);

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

  const [cairoDateTick, setCairoDateTick] = useState(() => getCairoNow().cairoDate);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const next = getCairoNow().cairoDate;
      setCairoDateTick((prev) => (prev === next ? prev : next));
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const currentMonthDailyAvg = useMemo(() => {
    const monthGross = Number(
      summary.profitStats.monthProfitBeforeSavingsPiasters ?? summary.profitStats.monthProfitPiasters
    );
    const monthKey = cairoDateTick.slice(0, 7);
    return computeMonthlyDailyAverage(monthGross, monthKey, cairoDateTick);
  }, [
    summary.profitStats.monthProfitBeforeSavingsPiasters,
    summary.profitStats.monthProfitPiasters,
    cairoDateTick,
  ]);

  const bankFeeNonZeroCount = useMemo(
    () =>
      approvedIncoming.filter((t) => Number(t.bankFeePiasters || 0) !== 0).length +
      approvedOutgoing.filter((t) => Number(t.bankFeePiasters || 0) !== 0).length,
    [approvedIncoming, approvedOutgoing]
  );

  const bankFeeRows = useMemo(
    () => (onlyWithBankFee ? approvedIncoming.filter((t) => Number(t.bankFeePiasters || 0) !== 0) : approvedIncoming),
    [approvedIncoming, onlyWithBankFee]
  );

  const outgoingBankFeeRows = useMemo(
    () => (onlyWithBankFee ? approvedOutgoing.filter((t) => Number(t.bankFeePiasters || 0) !== 0) : approvedOutgoing),
    [approvedOutgoing, onlyWithBankFee]
  );

  const ledgerPaging = usePagination(filteredIncoming, 25);
  const bankInPaging = usePagination(bankFeeRows, 25);
  const bankOutPaging = usePagination(outgoingBankFeeRows, 25);
  const collectionsPaging = usePagination(collections, 25);

  const bankFeeRowsTotals = useMemo(
    () =>
      bankFeeRows.reduce(
        (acc, t) => {
          const fee = Number(t.bankFeePiasters || 0);
          return {
            amount: acc.amount + t.amountPiasters,
            profitBefore: acc.profitBefore + t.profitPiasters,
            bankFee: acc.bankFee + fee,
            profitAfter: acc.profitAfter + (t.profitPiasters - fee),
          };
        },
        { amount: 0, profitBefore: 0, bankFee: 0, profitAfter: 0 }
      ),
    [bankFeeRows]
  );

  const outgoingBankFeeTotals = useMemo(
    () =>
      outgoingBankFeeRows.reduce(
        (acc, t) => {
          const fee = Number(t.bankFeePiasters || 0);
          return {
            amount: acc.amount + t.amountPiasters,
            bankFee: acc.bankFee + fee,
            mainDeducted: acc.mainDeducted + t.amountPiasters + fee,
          };
        },
        { amount: 0, bankFee: 0, mainDeducted: 0 }
      ),
    [outgoingBankFeeRows]
  );

  const bankFeeHeaders = [
    'النوع',
    'رقم العملية',
    'التاريخ والوقت',
    'المرسل / المستلم',
    'الحساب',
    'المبلغ (ج.م)',
    'عمولة البنك (ج.م)',
    'جهة الخصم / الأثر',
  ];
  const buildBankFeeExportRows = () => [
    ...bankFeeRows.map((t) => {
      const fee = Number(t.bankFeePiasters || 0);
      return [
        t.entryKind === 'reversal' ? 'عكسي وارد' : 'وارد',
        t.txCode,
        t.txDateCairo,
        t.senderName || '—',
        t.walletName,
        formatPiasters(t.amountPiasters, false),
        formatPiasters(fee, false),
        'للعرض فقط',
      ];
    }),
    ...outgoingBankFeeRows.map((t) => {
      const fee = Number(t.bankFeePiasters || 0);
      return [
        t.entryKind === 'reversal' ? 'عكسي صادر' : 'صادر',
        t.txCode,
        t.txDateCairo,
        t.recipientName || '—',
        t.walletName,
        formatPiasters(t.amountPiasters, false),
        formatPiasters(fee, false),
        'مخصومة من الوارد الأساسي',
      ];
    }),
  ];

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
            تحذير مراجعة: تم تحصيل أرباح تتجاوز صافي الربح بعد العمولات والتوفير بمقدار{' '}
            <strong className="font-mono-num">{formatPiasters(Math.abs(summary.uncollectedProfitPiasters))}</strong> (رصيد غير محصل سالب).
          </span>
        </div>
      )}

      {/* Primary KPIs */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${canViewTotals ? 'lg:grid-cols-6' : 'lg:grid-cols-3'} gap-4`}>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الوارد المعتمد</div>
          <div className="text-xl font-bold text-emerald-700 font-mono-num mt-1 privacy-mask">{formatPiasters(summary.totalIncomingPiasters)}</div>
        </div>
        <div className="bg-sky-50/60 border border-sky-200 rounded-xl p-4">
          <div className="text-xs font-medium text-sky-800">ربح متوقع (من الوارد)</div>
          <div className="text-xl font-bold text-sky-700 font-mono-num mt-1 privacy-mask">{formatPiasters(summary.grossProfitDuePiasters)}</div>
          <div className="text-[11px] text-sky-700/80 mt-1">مستقل عن الخصومات والتوفير</div>
        </div>
        <button
          type="button"
          onClick={() => setActiveTab('ledger')}
          className={`text-right bg-white border rounded-xl p-4 cursor-pointer transition-colors ${
            activeTab === 'ledger' ? 'border-indigo-500 ring-1 ring-indigo-500/20' : 'border-slate-200 hover:border-indigo-400'
          }`}
        >
          <div className="text-xs text-slate-500">إجمالي الأرباح المستحقة (اضغط للتفاصيل)</div>
          <div className="text-xl font-bold text-indigo-700 font-mono-num mt-1 privacy-mask">{formatPiasters(summary.totalProfitDuePiasters)}</div>
          {canViewTotals && Number(summary.totalSavingsDeductedFromProfitPiasters || 0) !== 0 && (
            <div className="text-[11px] text-slate-500 mt-1 font-mono-num leading-relaxed">
              المتوقع {formatPiasters(summary.grossProfitDuePiasters)} · خصم توفير: -{formatPiasters(Number(summary.totalSavingsDeductedFromProfitPiasters || 0))}
            </div>
          )}
        </button>
        {canViewTotals && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('bank_fees')}
              className={`text-right bg-white border rounded-xl p-4 cursor-pointer transition-colors ${
                activeTab === 'bank_fees' ? 'border-amber-500 ring-1 ring-amber-500/20' : 'border-slate-200 hover:border-amber-400'
              }`}
            >
              <div className="text-xs text-slate-500 flex items-center justify-between gap-1">
                <span>العمولات البنكية (اضغط للتفاصيل)</span>
                <Landmark className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              </div>
              <div className="text-xl font-bold text-amber-700 font-mono-num mt-1 privacy-mask">{formatPiasters(summary.totalBankFeesPiasters)}</div>
              <div className="text-[11px] text-slate-500 mt-1">
                تُخصم من الوارد الأساسي (لا تُخصم من الربح)
              </div>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('collections')}
              className={`text-right bg-white border rounded-xl p-4 cursor-pointer transition-colors ${
                activeTab === 'collections' ? 'border-indigo-500 ring-1 ring-indigo-500/20' : 'border-slate-200 hover:border-indigo-400'
              }`}
            >
              <div className="text-xs text-slate-500">الربح المحصل فعلياً (اضغط للسجل)</div>
              <div className="text-xl font-bold text-slate-900 font-mono-num mt-1 privacy-mask">{formatPiasters(summary.totalProfitCollectedPiasters)}</div>
            </button>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="text-xs text-slate-500">الربح غير المحصل</div>
              <div className={`text-xl font-bold font-mono-num mt-1 privacy-mask ${summary.overCollectedWarning ? 'text-amber-700' : 'text-slate-900'}`}>
                {formatPiasters(summary.uncollectedProfitPiasters)}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">بعد خصم التوفير</div>
            </div>
          </>
        )}
      </div>

      {/* Period & Method Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs text-slate-500">أرباح اليوم</div>
          <div className="text-base font-bold font-mono-num text-slate-900 mt-1 privacy-mask">
            {formatPiasters(
              Number(summary.profitStats.todayIncomingExpectedPiasters ?? summary.profitStats.todayProfitPiasters)
            )}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
            {Number(summary.profitStats.todayIncomingExpectedPiasters ?? summary.profitStats.todayProfitPiasters) !== 0
              ? 'من وارد اليوم كاملاً · قبل التوفير والعمولات'
              : 'لا يوجد وارد اليوم · قبل التوفير'}
            {Number(summary.profitStats.todaySavingsDeductedPiasters || 0) !== 0 && (
              <span className="block font-mono-num text-teal-700 mt-0.5">
                توفير اليوم: {formatPiasters(Number(summary.profitStats.todaySavingsDeductedPiasters || 0))}
              </span>
            )}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs text-slate-500">أرباح الشهر</div>
          <div className="text-base font-bold font-mono-num text-slate-900 mt-1 privacy-mask">{formatPiasters(summary.profitStats.monthProfitPiasters)}</div>
          {Number(summary.profitStats.monthSavingsDeductedPiasters || 0) !== 0 && (
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono-num leading-snug">
              قبل التوفير: {formatPiasters(Number(summary.profitStats.monthProfitBeforeSavingsPiasters ?? summary.profitStats.monthProfitPiasters))}
            </div>
          )}
        </div>
        <div className="bg-white border border-indigo-200 rounded-xl p-3.5">
          <div className="text-xs text-indigo-700 font-medium">متوسط الربح اليومي</div>
          <div className="text-base font-bold font-mono-num text-indigo-700 mt-1 privacy-mask">
            {formatPiasters(currentMonthDailyAvg.dailyAveragePiasters)}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
            {currentMonthDailyAvg.isFinal
              ? `ثابت (${currentMonthDailyAvg.daysInMonth} يوم)`
              : `اليوم ${currentMonthDailyAvg.divisorDays} من ${currentMonthDailyAvg.daysInMonth} · يثبت بنهاية الشهر`}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <div className="text-xs text-slate-500">أرباح السنة</div>
          <div className="text-base font-bold font-mono-num text-slate-900 mt-1 privacy-mask">{formatPiasters(summary.profitStats.yearProfitPiasters)}</div>
          {Number(summary.profitStats.yearSavingsDeductedPiasters || 0) !== 0 && (
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono-num leading-snug">
              قبل التوفير: {formatPiasters(Number(summary.profitStats.yearProfitBeforeSavingsPiasters ?? summary.profitStats.yearProfitPiasters))}
            </div>
          )}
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
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            onClick={() => setActiveTab('ledger')}
            className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              activeTab === 'ledger' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            سجل أرباح عمليات الوارد ({filteredIncoming.length})
          </button>
          {canViewTotals && (
            <button
              onClick={() => setActiveTab('bank_fees')}
              className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                activeTab === 'bank_fees' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              العمولات البنكية ({bankFeeNonZeroCount})
            </button>
          )}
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
                      ...(canViewTotals && Number(summary.totalSavingsDeductedFromProfitPiasters || 0) !== 0
                        ? [
                            { label: 'أرباح الوارد الأصلية', value: formatPiasters(summary.grossProfitDuePiasters) },
                            {
                              label: 'مبالغ مخصومة لصندوق التوفير',
                              value: formatPiasters(Number(summary.totalSavingsDeductedFromProfitPiasters || 0)),
                            },
                          ]
                        : []),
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
          {activeTab === 'bank_fees' && canViewTotals && (
            <>
              <button
                onClick={() => exportToExcel('العمولات البنكية', 'tahweelat_bank_fees', bankFeeHeaders, buildBankFeeExportRows())}
                className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير Excel</span>
              </button>
              <button
                onClick={() =>
                  onPrintReport({
                    title: 'تقرير العمولات البنكية الموحد',
                    subtitle: 'جميع العمولات البنكية تُخصم من مبلغ الوارد الأساسي في الخزنة دون المساس بالأرباح أو التوفير',
                    generatedAt: new Date().toLocaleString('ar-EG'),
                    summaryPairs: [
                      { label: 'إجمالي الأرباح (دون خصم عمولات البنك)', value: formatPiasters(summary.grossProfitDuePiasters) },
                      { label: 'عمولات البنك (وارد)', value: formatPiasters(summary.totalIncomingBankFeesPiasters) },
                      {
                        label: 'عمولات البنك (صادر - من الوارد الأساسي)',
                        value: formatPiasters(summary.totalOutgoingBankFeesFromBalancePiasters),
                      },
                      { label: 'إجمالي العمولات البنكية', value: formatPiasters(summary.totalBankFeesPiasters) },
                      { label: 'صافي الربح بعد التوفير', value: formatPiasters(summary.netProfitAfterBankFeesPiasters) },
                    ],
                    headers: bankFeeHeaders,
                    rows: buildBankFeeExportRows(),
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
                    ledgerPaging.pagedItems.map((t) => (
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
            <PaginationBar
              currentPage={ledgerPaging.page}
              totalItems={ledgerPaging.totalItems}
              pageSize={ledgerPaging.pageSize}
              onPageChange={ledgerPaging.setPage}
              onPageSizeChange={ledgerPaging.setPageSize}
              itemLabel="عملية ربح"
            />
          </div>
        </div>
      ) : activeTab === 'bank_fees' && canViewTotals ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-indigo-200 rounded-xl p-5">
              <div className="text-xs font-medium text-slate-500">إجمالي الأرباح المتوقعة (من الوارد)</div>
              <div className="text-2xl font-bold font-mono-num text-indigo-700 mt-1.5">
                {formatPiasters(summary.grossProfitDuePiasters)}
              </div>
              <div className="text-xs text-slate-500 mt-1">مجموع أرباح جميع عمليات الوارد المعتمدة</div>
            </div>
            <div className="bg-white border border-amber-200 rounded-xl p-5">
              <div className="text-xs font-medium text-slate-500">إجمالي العمولات البنكية (موحّدة)</div>
              <div className="text-2xl font-bold font-mono-num text-amber-700 mt-1.5">
                {formatPiasters(summary.totalBankFeesPiasters)}
              </div>
              <div className="text-xs text-slate-500 mt-1 font-mono-num leading-relaxed">
                وارد: {formatPiasters(summary.totalIncomingBankFeesPiasters)} · صادر:{' '}
                <strong className="text-amber-700">{formatPiasters(summary.totalOutgoingBankFeesFromBalancePiasters)}</strong>
                <span className="block text-[11px] text-slate-500 mt-0.5">جميع العمولات تُخصم من الوارد الأساسي فقط</span>
              </div>
            </div>
            <div className="bg-white border border-emerald-200 rounded-xl p-5">
              <div className="text-xs font-medium text-slate-500">إجمالي الربح بعد التوفير</div>
              <div
                className={`text-2xl font-bold font-mono-num mt-1.5 ${
                  summary.netProfitAfterBankFeesPiasters < 0 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {formatPiasters(summary.netProfitAfterBankFeesPiasters)}
              </div>
              <div className="text-xs text-slate-500 mt-1">دون خصم أي عمولات بنك من الأرباح</div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <Landmark className="w-4 h-4 text-amber-600 shrink-0" />
                <span>تفاصيل العمولات البنكية المسجلة — تُخصم جميعها من الرصيد الأساسي المتاح للإرسال دون المساس بالأرباح أو التوفير.</span>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyWithBankFee}
                  onChange={(e) => setOnlyWithBankFee(e.target.checked)}
                />
                <span>إظهار العمليات التي تحتوي على عمولة بنك فقط</span>
              </label>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-right font-medium px-4 py-3">رقم العملية</th>
                    <th className="text-right font-medium px-4 py-3">التاريخ والوقت</th>
                    <th className="text-right font-medium px-4 py-3">المرسل / الحساب</th>
                    <th className="text-right font-medium px-4 py-3">مبلغ الوارد (كامل)</th>
                    <th className="text-right font-medium px-4 py-3">الربح قبل عمولة البنك</th>
                    <th className="text-right font-medium px-4 py-3">عمولة البنك</th>
                    <th className="text-right font-medium px-4 py-3">الربح بعد عمولة البنك</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bankFeeRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-12 text-center text-slate-500">
                        {onlyWithBankFee
                          ? 'لم يتم تسجيل عمولات بنكية على أي عملية وارد معتمدة بعد.'
                          : 'لا توجد عمليات وارد معتمدة بعد.'}
                      </td>
                    </tr>
                  ) : (
                    bankInPaging.pagedItems.map((t) => {
                      const fee = Number(t.bankFeePiasters || 0);
                      const after = t.profitPiasters - fee;
                      return (
                        <tr
                          key={t.id}
                          onClick={() => setSelectedTx(t)}
                          className={`hover:bg-slate-50 cursor-pointer transition-colors ${t.entryKind === 'reversal' ? 'bg-amber-50/40' : ''}`}
                        >
                          <td className="px-4 py-3 font-mono-num font-semibold text-slate-900 whitespace-nowrap">{t.txCode}</td>
                          <td className="px-4 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">{t.txDateCairo}</td>
                          <td className="px-4 py-3 text-xs">
                            <div className="text-slate-900">{t.senderName || '—'}</div>
                            <div className="text-slate-500">{t.walletName}</div>
                          </td>
                          <td className="px-4 py-3 font-mono-num text-slate-800 whitespace-nowrap">{formatPiasters(t.amountPiasters)}</td>
                          <td className="px-4 py-3 font-mono-num font-semibold text-indigo-700 whitespace-nowrap">{formatPiasters(t.profitPiasters)}</td>
                          <td className="px-4 py-3 font-mono-num font-semibold text-amber-700 whitespace-nowrap">{formatPiasters(fee)}</td>
                          <td className={`px-4 py-3 font-mono-num font-bold whitespace-nowrap ${after < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                            {formatPiasters(after)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-xs sm:text-sm">
                  <tr>
                    <td colSpan={3} className="px-4 py-3 text-slate-800">
                      مجموع الصفوف الظاهرة ({bankFeeRows.length} عملية)
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-900">{formatPiasters(bankFeeRowsTotals.amount)}</td>
                    <td className="px-4 py-3 font-mono-num text-indigo-700">{formatPiasters(bankFeeRowsTotals.profitBefore)}</td>
                    <td className="px-4 py-3 font-mono-num text-amber-700">{formatPiasters(bankFeeRowsTotals.bankFee)}</td>
                    <td className={`px-4 py-3 font-mono-num ${bankFeeRowsTotals.profitAfter < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {formatPiasters(bankFeeRowsTotals.profitAfter)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <PaginationBar
              currentPage={bankInPaging.page}
              totalItems={bankInPaging.totalItems}
              pageSize={bankInPaging.pageSize}
              onPageChange={bankInPaging.setPage}
              onPageSizeChange={bankInPaging.setPageSize}
              itemLabel="عملية وارد"
            />
          </div>

          <div className="bg-white border border-amber-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-amber-200/80 flex flex-wrap items-center justify-between gap-3 bg-amber-50/50">
              <div className="flex items-center gap-2 text-xs text-amber-950 font-medium">
                <Landmark className="w-4 h-4 text-amber-700 shrink-0" />
                <span>عمولات البنك على الصادر (اضغط على أي تحويل للتعديل) — ({outgoingBankFeeRows.length} تحويل)</span>
              </div>
              <span className="text-[11px] text-amber-800">تُخصم افتراضياً من مبلغ الوارد الأساسي (الخزنة) دون المساس بالأرباح</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="text-right font-medium px-4 py-3">رقم العملية</th>
                    <th className="text-right font-medium px-4 py-3">التاريخ والوقت</th>
                    <th className="text-right font-medium px-4 py-3">المستلم / الحساب</th>
                    <th className="text-right font-medium px-4 py-3">المبلغ المحول</th>
                    <th className="text-right font-medium px-4 py-3">عمولة البنك</th>
                    <th className="text-right font-medium px-4 py-3">جهة الخصم</th>
                    <th className="text-right font-medium px-4 py-3">المخصوم من الرصيد الأساسي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {outgoingBankFeeRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                        {onlyWithBankFee
                          ? 'لم يتم تسجيل عمولات بنكية على أي تحويل صادر معتمد بعد.'
                          : 'لا توجد تحويلات صادرة معتمدة بعد.'}
                      </td>
                    </tr>
                  ) : (
                    bankOutPaging.pagedItems.map((t) => {
                      const fee = Number(t.bankFeePiasters || 0);
                      const mainDeducted = t.amountPiasters + fee;
                      const editable = canEditOutgoingRow(t);
                      return (
                        <tr
                          key={t.id}
                          onClick={() => {
                            setSelectedOutgoingMode('view');
                            setSelectedOutgoingTx(t);
                          }}
                          className={`hover:bg-slate-50 cursor-pointer transition-colors ${t.entryKind === 'reversal' ? 'bg-amber-50/40' : ''}`}
                        >
                          <td className="px-4 py-3 font-mono-num font-semibold text-slate-900 whitespace-nowrap">{t.txCode}</td>
                          <td className="px-4 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">{t.txDateCairo}</td>
                          <td className="px-4 py-3 text-xs">
                            <div className="text-slate-900">{t.recipientName || '—'}</div>
                            <div className="text-slate-500">{t.walletName}</div>
                          </td>
                          <td className="px-4 py-3 font-mono-num text-rose-700 font-semibold whitespace-nowrap">{formatPiasters(t.amountPiasters)}</td>
                          <td className="px-4 py-3 font-mono-num font-semibold text-amber-700 whitespace-nowrap">{formatPiasters(fee)}</td>
                          <td className="px-4 py-3 text-xs whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-slate-700">
                                من الوارد الأساسي
                              </span>
                              {editable && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedOutgoingMode('editBankFee');
                                    setSelectedOutgoingTx(t);
                                  }}
                                  title="تعديل عمولة البنك"
                                  aria-label={`تعديل عمولة البنك للعملية ${t.txCode}`}
                                  className="p-1 text-slate-400 hover:text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-mono-num font-bold text-slate-900">{formatPiasters(mainDeducted)}</div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-xs sm:text-sm">
                  <tr>
                    <td colSpan={3} className="px-4 py-3 text-slate-800">
                      مجموع الصفوف الظاهرة ({outgoingBankFeeRows.length} تحويل)
                    </td>
                    <td className="px-4 py-3 font-mono-num text-rose-700">{formatPiasters(outgoingBankFeeTotals.amount)}</td>
                    <td className="px-4 py-3 font-mono-num text-amber-700">{formatPiasters(outgoingBankFeeTotals.bankFee)}</td>
                    <td />
                    <td className="px-4 py-3 font-mono-num text-slate-900">{formatPiasters(outgoingBankFeeTotals.mainDeducted)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <PaginationBar
              currentPage={bankOutPaging.page}
              totalItems={bankOutPaging.totalItems}
              pageSize={bankOutPaging.pageSize}
              onPageChange={bankOutPaging.setPage}
              onPageSizeChange={bankOutPaging.setPageSize}
              itemLabel="تحويل صادر"
            />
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
                  {canManageCollections && <th className="text-right font-medium px-4 py-3">إجراءات</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {collections.length === 0 ? (
                  <tr>
                    <td colSpan={canManageCollections ? 9 : 8} className="px-4 py-12 text-center text-slate-500">
                      لم يتم تسجيل أي عمليات تحصيل أرباح حتى الآن.
                    </td>
                  </tr>
                ) : (
                  collectionsPaging.pagedItems.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono-num font-semibold text-slate-900 whitespace-nowrap">{c.collectionCode}</td>
                      <td className="px-4 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">{c.collectedAtCairo}</td>
                      <td className="px-4 py-3 font-mono-num font-bold text-indigo-700 whitespace-nowrap">{formatPiasters(c.amountPiasters)}</td>
                      <td className="px-4 py-3 text-slate-800 whitespace-nowrap">{c.walletName}</td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">{c.collectionMethod || '—'}</td>
                      <td className="px-4 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">{c.referenceNumber || '—'}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{c.notes || '—'}</td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{c.createdByUsername}</td>
                      {canManageCollections && (
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setEditingCollection(c)}
                              title="تعديل سند التحصيل"
                              aria-label={`تعديل سند التحصيل ${c.collectionCode}`}
                              className="px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 border border-transparent hover:border-indigo-200 rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>تعديل</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingCollection(c)}
                              title="حذف سند التحصيل"
                              aria-label={`حذف سند التحصيل ${c.collectionCode}`}
                              className="px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 border border-transparent hover:border-rose-200 rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>حذف</span>
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <PaginationBar
            currentPage={collectionsPaging.page}
            totalItems={collectionsPaging.totalItems}
            pageSize={collectionsPaging.pageSize}
            onPageChange={collectionsPaging.setPage}
            onPageSizeChange={collectionsPaging.setPageSize}
            itemLabel="سند تحصيل"
          />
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

      {selectedOutgoingTx && (
        <OutgoingDetailModal
          key={`${selectedOutgoingTx.id}-${selectedOutgoingMode}`}
          tx={selectedOutgoingTx}
          allOutgoing={outgoing}
          user={user}
          initialMode={selectedOutgoingMode}
          onClose={() => {
            setSelectedOutgoingTx(null);
            setSelectedOutgoingMode('view');
          }}
          onUpdated={onRefresh}
        />
      )}

      {editingCollection && (
        <EditProfitCollectionModal
          collection={editingCollection}
          wallets={wallets}
          maxAllowedPiasters={canViewTotals ? Math.max(0, summary.uncollectedProfitPiasters + editingCollection.amountPiasters) : undefined}
          onClose={() => setEditingCollection(null)}
          onSaved={() => {
            setEditingCollection(null);
            onRefresh();
          }}
        />
      )}

      {deletingCollection && (
        <DeleteProfitCollectionModal
          collection={deletingCollection}
          onClose={() => setDeletingCollection(null)}
          onDeleted={() => {
            setDeletingCollection(null);
            onRefresh();
          }}
        />
      )}
    </div>
  );
};

interface EditProfitCollectionModalProps {
  collection: ProfitCollection;
  wallets: WalletRecord[];
  maxAllowedPiasters?: number;
  onClose: () => void;
  onSaved: () => void;
}

const EditProfitCollectionModal: React.FC<EditProfitCollectionModalProps> = ({
  collection,
  wallets,
  maxAllowedPiasters,
  onClose,
  onSaved,
}) => {
  const initialAmount =
    collection.amountPiasters % 100 === 0
      ? String(collection.amountPiasters / 100)
      : (collection.amountPiasters / 100).toFixed(2);
  const [amountStr, setAmountStr] = useState(initialAmount);
  const [walletId, setWalletId] = useState(String(collection.walletId));
  const [collectionMethod, setCollectionMethod] = useState(collection.collectionMethod || '');
  const [referenceNumber, setReferenceNumber] = useState(collection.referenceNumber || '');
  const [collectedAtCairo, setCollectedAtCairo] = useState(collection.collectedAtCairo || '');
  const [notes, setNotes] = useState(collection.notes || '');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectableWallets = useMemo(
    () => wallets.filter((w) => w.isActive || w.id === collection.walletId),
    [wallets, collection.walletId]
  );

  const parsedAmount = parseEgpToPiasters(amountStr);
  const exceedsMax =
    maxAllowedPiasters !== undefined &&
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0 &&
    parsedAmount > maxAllowedPiasters;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const amountPiasters = parseEgpToPiasters(amountStr);
    if (!Number.isFinite(amountPiasters) || amountPiasters <= 0) {
      setError('يرجى إدخال مبلغ تحصيل صحيح أكبر من صفر.');
      return;
    }
    if (maxAllowedPiasters !== undefined && amountPiasters > maxAllowedPiasters) {
      setError(
        `المبلغ المطلوب يتجاوز الرصيد غير المحصل المتاح لهذا السند (${formatPiasters(maxAllowedPiasters)}). السحب يتم من الرصيد غير المحصل فقط ولا يُخصم من التوفير أو أي رصيد آخر.`
      );
      return;
    }
    const parsedWalletId = Number(walletId);
    if (!Number.isInteger(parsedWalletId) || parsedWalletId <= 0) {
      setError('يرجى اختيار الحساب المستقبل.');
      return;
    }
    if (!collectedAtCairo.trim()) {
      setError('يرجى إدخال تاريخ ووقت التحصيل.');
      return;
    }
    setSaving(true);
    try {
      await api.updateProfitCollection(collection.id, {
        amountPiasters,
        walletId: parsedWalletId,
        collectionMethod: collectionMethod.trim(),
        referenceNumber: referenceNumber.trim(),
        notes: notes.trim(),
        collectedAtCairo: collectedAtCairo.trim(),
        reason: reason.trim() || undefined,
      });
      onSaved();
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث سند تحصيل الربح.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" dir="rtl">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">تعديل سند تحصيل ربح</h3>
            <p className="text-xs text-slate-500 font-mono-num mt-0.5">{collection.collectionCode}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>
          )}

          {maxAllowedPiasters !== undefined && (
            <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-200 text-[11px] text-indigo-900">
              الحد الأقصى المتاح لهذا السند من الرصيد غير المحصل:{' '}
              <strong className="font-mono-num">{formatPiasters(maxAllowedPiasters)}</strong>
            </div>
          )}

          {exceedsMax && maxAllowedPiasters !== undefined && (
            <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-300 text-xs text-rose-900 font-medium">
              المبلغ المطلوب يتجاوز الرصيد غير المحصل المتاح ({formatPiasters(maxAllowedPiasters)}). لن يُخصم من التوفير أو أي رصيد آخر.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">المبلغ المحصل (ج.م) *</label>
              <input
                type="text"
                inputMode="decimal"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                required
                className={`w-full px-3 py-2 text-sm font-mono-num border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 ${
                  exceedsMax ? 'border-rose-400 bg-rose-50/40' : 'border-slate-300'
                }`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">الحساب المستقبل *</label>
              <select
                value={walletId}
                onChange={(e) => setWalletId(e.target.value)}
                required
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
              >
                {selectableWallets.map((w) => (
                  <option key={w.id} value={String(w.id)}>
                    {w.name}
                    {!w.isActive ? ' (موقوف)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">طريقة التحصيل</label>
              <input
                type="text"
                value={collectionMethod}
                onChange={(e) => setCollectionMethod(e.target.value)}
                placeholder="مثال: نقدي / تحويل محفظة"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">الرقم المرجعي</label>
              <input
                type="text"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">تاريخ ووقت التحصيل (توقيت القاهرة) *</label>
            <input
              type="text"
              value={collectedAtCairo}
              onChange={(e) => setCollectedAtCairo(e.target.value)}
              placeholder="YYYY-MM-DD HH:MM:SS"
              required
              className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">الملاحظات</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">سبب التعديل (اختياري — يُحفظ في سجل التدقيق)</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: تصحيح المبلغ أو الحساب"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving || exceedsMax}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 disabled:cursor-not-allowed rounded-lg cursor-pointer"
            >
              {saving ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface DeleteProfitCollectionModalProps {
  collection: ProfitCollection;
  onClose: () => void;
  onDeleted: () => void;
}

const DeleteProfitCollectionModal: React.FC<DeleteProfitCollectionModalProps> = ({
  collection,
  onClose,
  onDeleted,
}) => {
  const [reason, setReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDeleting(true);
    try {
      await api.deleteProfitCollection(collection.id, reason.trim() || undefined);
      onDeleted();
    } catch (err: any) {
      setError(err?.message || 'تعذر حذف سند تحصيل الربح.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50" dir="rtl">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-rose-700">
            <Trash2 className="w-4 h-4 shrink-0" />
            <h3 className="text-base font-bold">تأكيد حذف الربح المحصل</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleDelete} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">{error}</div>
          )}

          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 leading-relaxed">
            سيؤدي حذف هذا السند إلى تقليل إجمالي <strong>الربح المحصل فعلياً</strong> وزيادة{' '}
            <strong>الربح غير المحصل</strong> بنفس المبلغ تلقائياً في جميع الإحصائيات والتقارير.
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">رقم السند:</span>
              <span className="font-mono-num font-bold text-slate-900">{collection.collectionCode}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">المبلغ:</span>
              <span className="font-mono-num font-bold text-indigo-700">{formatPiasters(collection.amountPiasters)}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">الحساب المستقبل:</span>
              <span className="text-slate-800 font-medium">{collection.walletName}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">التاريخ:</span>
              <span className="font-mono-num text-slate-600">{collection.collectedAtCairo}</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">سبب الحذف (اختياري — يُحفظ في سجل التدقيق)</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: تسجيل مكرر بالخطأ"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={deleting}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              تراجع
            </button>
            <button
              type="submit"
              disabled={deleting}
              className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 rounded-lg cursor-pointer"
            >
              {deleting ? 'جارٍ الحذف...' : 'تأكيد الحذف النهائي'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
