import React, { useMemo, useState } from 'react';
import {
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Coins,
  PiggyBank,
  Printer,
  Wallet,
  X,
} from 'lucide-react';
import type { PrintableReportData } from '../lib/exportUtils.ts';
import { computeMonthlyDailyAverage, formatPiasters, getCairoNow } from '../shared/money.ts';
import {
  type IncomingTransaction,
  type OutgoingTransaction,
  type ProfitCollection,
  type SavingsMovement,
  type WalletRecord,
} from '../shared/types.ts';

interface MonthlyProfitsViewProps {
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  collections: ProfitCollection[];
  savingsMovements: SavingsMovement[];
  wallets: WalletRecord[];
  canViewTotals: boolean;
  onPrintReport: (data: PrintableReportData) => void;
}

interface MonthBucket {
  monthKey: string; // YYYY-MM
  year: number;
  monthIndex: number; // 0..11
  monthName: string;
  incomingCount: number;
  outgoingCount: number;
  grossProfitPiasters: number;
  incomingBankFeesPiasters: number;
  outgoingProfitBankFeesPiasters: number;
  outgoingBalanceBankFeesPiasters: number;
  profitBankFeesPiasters: number;
  profitAfterBankFeesPiasters: number;
  savingsFromProfitPiasters: number;
  cashSavingsPiasters: number;
  collectedProfitPiasters: number;
  remainingUncollectedPiasters: number;
  hasActivity: boolean;
  incomingItems: IncomingTransaction[];
  outgoingFeeItems: OutgoingTransaction[];
  savingsItems: SavingsMovement[];
  collectionItems: ProfitCollection[];
}

const ARABIC_MONTH_NAMES = [
  'يناير',
  'فبراير',
  'مارس',
  'أبريل',
  'مايو',
  'يونيو',
  'يوليو',
  'أغسطس',
  'سبتمبر',
  'أكتوبر',
  'نوفمبر',
  'ديسمبر',
];

function extractMonthKey(primary?: string | null, fallback?: string | null): string {
  const raw = String(primary || fallback || '').trim();
  const match = raw.match(/^(\d{4}-\d{2})/);
  return match ? match[1] : '';
}

function createEmptyBucket(year: number, monthIndex: number): MonthBucket {
  const monthNum = String(monthIndex + 1).padStart(2, '0');
  return {
    monthKey: `${year}-${monthNum}`,
    year,
    monthIndex,
    monthName: ARABIC_MONTH_NAMES[monthIndex],
    incomingCount: 0,
    outgoingCount: 0,
    grossProfitPiasters: 0,
    incomingBankFeesPiasters: 0,
    outgoingProfitBankFeesPiasters: 0,
    outgoingBalanceBankFeesPiasters: 0,
    profitBankFeesPiasters: 0,
    profitAfterBankFeesPiasters: 0,
    savingsFromProfitPiasters: 0,
    cashSavingsPiasters: 0,
    collectedProfitPiasters: 0,
    remainingUncollectedPiasters: 0,
    hasActivity: false,
    incomingItems: [],
    outgoingFeeItems: [],
    savingsItems: [],
    collectionItems: [],
  };
}

function finalizeBucket(b: MonthBucket): MonthBucket {
  // Unified bank fee policy: bank fees are deducted from main incoming balance, never from profit
  b.profitBankFeesPiasters = b.incomingBankFeesPiasters + b.outgoingBalanceBankFeesPiasters;
  b.profitAfterBankFeesPiasters = b.grossProfitPiasters;
  b.remainingUncollectedPiasters =
    b.grossProfitPiasters - b.savingsFromProfitPiasters - b.collectedProfitPiasters;
  b.hasActivity =
    b.incomingCount > 0 ||
    b.outgoingCount > 0 ||
    b.savingsFromProfitPiasters !== 0 ||
    b.cashSavingsPiasters !== 0 ||
    b.collectedProfitPiasters !== 0;
  return b;
}

export const MonthlyProfitsView: React.FC<MonthlyProfitsViewProps> = ({
  incoming,
  outgoing,
  collections,
  savingsMovements,
  wallets,
  canViewTotals,
  onPrintReport,
}) => {
  const cairoToday = getCairoNow().cairoDate;
  const currentYear = Number(cairoToday.slice(0, 4)) || 2026;
  const currentMonthKey = cairoToday.slice(0, 7);

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedWalletId, setSelectedWalletId] = useState<number | 'all'>('all');
  const [hideEmptyMonths, setHideEmptyMonths] = useState(false);
  const [expandedMonthKeys, setExpandedMonthKeys] = useState<string[]>([]);
  const [detailMonthKey, setDetailMonthKey] = useState<string | null>(null);

  const toggleMonthExpand = (mk: string) => {
    setExpandedMonthKeys((prev) =>
      prev.includes(mk) ? prev.filter((k) => k !== mk) : [...prev, mk]
    );
  };

  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear]);
    for (const t of incoming) {
      const mk = extractMonthKey(t.txDateCairo, t.createdAtCairo);
      if (mk) years.add(Number(mk.slice(0, 4)));
    }
    for (const t of outgoing) {
      const mk = extractMonthKey(t.txDateCairo, t.createdAtCairo);
      if (mk) years.add(Number(mk.slice(0, 4)));
    }
    for (const c of collections) {
      const mk = extractMonthKey(c.collectedAtCairo, c.createdAtCairo);
      if (mk) years.add(Number(mk.slice(0, 4)));
    }
    for (const m of savingsMovements) {
      const mk = extractMonthKey(m.movementDateCairo, m.createdAtCairo);
      if (mk) years.add(Number(mk.slice(0, 4)));
    }
    return Array.from(years).filter((y) => Number.isFinite(y) && y > 2000).sort((a, b) => b - a);
  }, [incoming, outgoing, collections, savingsMovements, currentYear]);

  const effectiveSelectedYear = availableYears.includes(selectedYear) ? selectedYear : currentYear;

  const { yearMonths, yearTotals, grandTotals } = useMemo(() => {
    const isAllWallets = selectedWalletId === 'all';
    const approvedInc = incoming.filter(
      (t) => t.status === 'approved' && (isAllWallets || t.walletId === selectedWalletId)
    );
    const approvedOut = outgoing.filter(
      (t) => t.status === 'approved' && (isAllWallets || t.walletId === selectedWalletId)
    );
    const scopedCollections = collections.filter(
      (c) => isAllWallets || c.walletId === selectedWalletId
    );
    const scopedSavings = isAllWallets ? savingsMovements : [];

    const byMonth = new Map<string, MonthBucket>();
    for (let i = 0; i < 12; i++) {
      const b = createEmptyBucket(effectiveSelectedYear, i);
      byMonth.set(b.monthKey, b);
    }

    const ensure = (mk: string): MonthBucket | null => {
      if (!mk) return null;
      const existing = byMonth.get(mk);
      if (existing) return existing;
      const y = Number(mk.slice(0, 4));
      const m = Number(mk.slice(5, 7)) - 1;
      if (!Number.isFinite(y) || !Number.isFinite(m) || m < 0 || m > 11) return null;
      const created = createEmptyBucket(y, m);
      byMonth.set(mk, created);
      return created;
    };

    for (const t of approvedInc) {
      const mk = extractMonthKey(t.txDateCairo, t.createdAtCairo);
      const b = ensure(mk);
      if (!b) continue;
      if (t.entryKind === 'normal' && !t.hasReversal) {
        b.incomingCount += 1;
      }
      b.grossProfitPiasters += Number(t.profitPiasters || 0);
      b.incomingBankFeesPiasters += Number(t.bankFeePiasters || 0);
      b.incomingItems.push(t);
    }

    for (const t of approvedOut) {
      const mk = extractMonthKey(t.txDateCairo, t.createdAtCairo);
      const b = ensure(mk);
      if (!b) continue;
      if (t.entryKind === 'normal' && !t.hasReversal) {
        b.outgoingCount += 1;
      }
      const fee = Number(t.bankFeePiasters || 0);
      b.outgoingBalanceBankFeesPiasters += fee;
      if (fee !== 0) b.outgoingFeeItems.push(t);
    }

    for (const m of scopedSavings) {
      const mk = extractMonthKey(m.movementDateCairo, m.createdAtCairo);
      const b = ensure(mk);
      if (!b) continue;
      const signed = m.type === 'deposit' ? Number(m.amountPiasters || 0) : -Number(m.amountPiasters || 0);
      if (m.deductFromProfit) {
        b.savingsFromProfitPiasters += signed;
      } else if (m.sourceType === 'cash') {
        b.cashSavingsPiasters += signed;
      }
      b.savingsItems.push(m);
    }

    for (const c of scopedCollections) {
      const mk = extractMonthKey(c.collectedAtCairo, c.createdAtCairo);
      const b = ensure(mk);
      if (!b) continue;
      b.collectedProfitPiasters += Number(c.amountPiasters || 0);
      b.collectionItems.push(c);
    }

    const allFinalized = Array.from(byMonth.values()).map(finalizeBucket);
    const sortAscending = effectiveSelectedYear >= 2027;
    const monthsOfYear = allFinalized
      .filter((b) => b.year === effectiveSelectedYear)
      .sort((a, b) => (sortAscending ? a.monthIndex - b.monthIndex : b.monthIndex - a.monthIndex));

    const sumBuckets = (list: MonthBucket[]) =>
      list.reduce(
        (acc, b) => ({
          grossProfit: acc.grossProfit + b.grossProfitPiasters,
          profitBankFees: acc.profitBankFees + b.profitBankFeesPiasters,
          balanceBankFees: acc.balanceBankFees + b.outgoingBalanceBankFeesPiasters,
          profitAfterBankFees: acc.profitAfterBankFees + b.profitAfterBankFeesPiasters,
          savingsFromProfit: acc.savingsFromProfit + b.savingsFromProfitPiasters,
          collectedProfit: acc.collectedProfit + b.collectedProfitPiasters,
          remainingUncollected: acc.remainingUncollected + b.remainingUncollectedPiasters,
          incomingCount: acc.incomingCount + b.incomingCount,
          outgoingCount: acc.outgoingCount + b.outgoingCount,
        }),
        {
          grossProfit: 0,
          profitBankFees: 0,
          balanceBankFees: 0,
          profitAfterBankFees: 0,
          savingsFromProfit: 0,
          collectedProfit: 0,
          remainingUncollected: 0,
          incomingCount: 0,
          outgoingCount: 0,
        }
      );

    return {
      yearMonths: monthsOfYear,
      yearTotals: sumBuckets(monthsOfYear),
      grandTotals: sumBuckets(allFinalized),
    };
  }, [incoming, outgoing, collections, savingsMovements, effectiveSelectedYear, selectedWalletId]);

  const visibleMonths = hideEmptyMonths ? yearMonths.filter((m) => m.hasActivity) : yearMonths;
  const activeDetailMonth = detailMonthKey
    ? yearMonths.find((m) => m.monthKey === detailMonthKey) || null
    : null;
  const selectedWalletName =
    selectedWalletId === 'all'
      ? 'جميع الخزن والحسابات'
      : wallets.find((w) => w.id === selectedWalletId)?.name || 'خزنة محددة';

  if (!canViewTotals) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center">
        <CalendarDays className="w-10 h-10 text-slate-300 mx-auto mb-3" />
        <h2 className="text-base font-bold text-slate-900">صلاحية غير متاحة</h2>
        <p className="text-sm text-slate-500 mt-1">
          عرض ملخص الأرباح الشهرية يتطلب صلاحية الاطلاع على إجمالي الأرباح.
        </p>
      </div>
    );
  }

  const handlePrint = () => {
    onPrintReport({
      title: `ملخص الأرباح الشهرية — ${effectiveSelectedYear}`,
      subtitle: `${selectedWalletName}${selectedWalletId !== 'all' ? ' (التوفير على مستوى البرنامج ككل لا يظهر عند التصفية لخزنة واحدة)' : ''}`,
      generatedAt: getCairoNow().cairoDisplay,
      summaryPairs: [
        { label: 'إجمالي الأرباح', value: formatPiasters(yearTotals.grossProfit) },
        { label: 'عمولات البنك (من الوارد الأساسي)', value: formatPiasters(yearTotals.profitBankFees) },
        { label: 'الأرباح المعتمدة', value: formatPiasters(yearTotals.profitAfterBankFees) },
        { label: 'التوفير من الأرباح', value: formatPiasters(yearTotals.savingsFromProfit) },
        { label: 'المحصّل منه', value: formatPiasters(yearTotals.collectedProfit) },
        { label: 'المتبقي غير المحصّل', value: formatPiasters(yearTotals.remainingUncollected) },
      ],
      headers: [
        'الشهر',
        'إجمالي الأرباح',
        'عمولات البنك (موحّدة)',
        'الأرباح المعتمدة',
        'التوفير',
        'المحصّل منه',
        'المتبقي غير المحصّل',
      ],
      rows: yearMonths.map((b) => [
        `${b.monthName} ${b.year}`,
        formatPiasters(b.grossProfitPiasters),
        formatPiasters(b.profitBankFeesPiasters),
        formatPiasters(b.profitAfterBankFeesPiasters),
        formatPiasters(b.savingsFromProfitPiasters),
        formatPiasters(b.collectedProfitPiasters),
        formatPiasters(b.remainingUncollectedPiasters),
      ]),
    });
  };

  return (
    <div className="space-y-5">
      {/* Header & Filters */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-emerald-600" />
              الأرباح الشهرية — {effectiveSelectedYear}
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              بطاقة مستقلة لكل شهر توضح الربح بعد خصم عمولات البنك، والتوفير المستقطع من الأرباح، والمحصّل منه، والمتبقي.
            </p>
          </div>
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer transition-colors"
          >
            <Printer className="w-4 h-4" />
            طباعة / تصدير
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-slate-600">السنة:</span>
            <div className="flex flex-wrap items-center gap-1">
              {availableYears.map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => setSelectedYear(yr)}
                  className={`px-3 py-1.5 text-xs font-bold font-mono-num rounded-lg border transition-colors cursor-pointer ${
                    yr === effectiveSelectedYear
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {yr}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 mr-auto">
            <Wallet className="w-4 h-4 text-slate-400" />
            <select
              value={selectedWalletId}
              onChange={(e) => {
                const v = e.target.value;
                setSelectedWalletId(v === 'all' ? 'all' : Number(v));
              }}
              aria-label="تصفية حسب الخزنة"
              className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="all">جميع الخزن والحسابات</option>
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setHideEmptyMonths((v) => !v)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              hideEmptyMonths
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {hideEmptyMonths ? 'عرض الشهور النشطة فقط' : 'إخفاء الشهور الفارغة'}
          </button>

          {visibleMonths.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const allKeys = visibleMonths.map((m) => m.monthKey);
                const allOpen = allKeys.every((k) => expandedMonthKeys.includes(k));
                setExpandedMonthKeys(allOpen ? [] : allKeys);
              }}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              {visibleMonths.every((m) => expandedMonthKeys.includes(m.monthKey)) ? 'طي الكل' : 'فتح الكل'}
            </button>
          )}
        </div>

        {selectedWalletId !== 'all' && (
          <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            ملاحظة: عند التصفية لخزنة محددة ({selectedWalletName})، يُعرض ربحها وعمولاتها والمحصّل منها بدقة، بينما التوفير يُحسب على مستوى البرنامج بالكامل ويظهر عند اختيار «جميع الخزن والحسابات».
          </div>
        )}
      </div>

      {/* Year Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white border border-emerald-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>إجمالي الأرباح (كامل {effectiveSelectedYear})</span>
            <Coins className="w-4 h-4 text-emerald-600" />
          </div>
          <div
            className={`text-xl font-bold font-mono-num mt-1.5 ${
              yearTotals.profitAfterBankFees < 0 ? 'text-rose-700' : 'text-emerald-700'
            }`}
          >
            {formatPiasters(yearTotals.profitAfterBankFees)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 font-mono-num">
            عمولات البنك (من الوارد الأساسي): {formatPiasters(yearTotals.profitBankFees)}
          </div>
        </div>

        <div className="bg-white border border-indigo-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>إجمالي التوفير من الأرباح (كامل {effectiveSelectedYear})</span>
            <PiggyBank className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="text-xl font-bold font-mono-num text-indigo-700 mt-1.5">
            {formatPiasters(yearTotals.savingsFromProfit)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {selectedWalletId === 'all' ? 'مستقطع من صافي أرباح جميع الشهور' : 'عرض الكل لاحتساب التوفير'}
          </div>
        </div>

        <div className="bg-white border border-sky-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>إجمالي المحصّل (جميع شهور {effectiveSelectedYear})</span>
            <Wallet className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-xl font-bold font-mono-num text-sky-700 mt-1.5">
            {formatPiasters(yearTotals.collectedProfit)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 font-mono-num">
            وارد: {yearTotals.incomingCount} · صادر: {yearTotals.outgoingCount}
          </div>
        </div>

        <div className="bg-white border border-amber-200 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>المتبقي غير المحصّل (كامل {effectiveSelectedYear})</span>
            <CalendarDays className="w-4 h-4 text-amber-600" />
          </div>
          <div
            className={`text-xl font-bold font-mono-num mt-1.5 ${
              yearTotals.remainingUncollected < 0
                ? 'text-rose-700'
                : yearTotals.remainingUncollected === 0
                ? 'text-slate-700'
                : 'text-amber-700'
            }`}
          >
            {formatPiasters(yearTotals.remainingUncollected)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            بعد خصم العمولات والتوفير والمحصّل
          </div>
        </div>
      </div>

      {/* Monthly Collapsible Boxes Grid */}
      {visibleMonths.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
          لا توجد عمليات مسجلة في سنة {effectiveSelectedYear} ضمن التصفية المحددة.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 items-start">
          {visibleMonths.map((m) => {
            const isCurrent = m.monthKey === currentMonthKey;
            const isOpen = expandedMonthKeys.includes(m.monthKey);
            const cardBorder = isCurrent
              ? 'border-emerald-400 ring-1 ring-emerald-200'
              : m.hasActivity
              ? 'border-slate-200 hover:border-slate-300'
              : 'border-slate-100 bg-slate-50/70';

            return (
              <div
                key={m.monthKey}
                className={`bg-white border rounded-xl overflow-hidden transition-all ${cardBorder}`}
              >
                {/* Compact Collapsed Header Button */}
                <button
                  type="button"
                  onClick={() => toggleMonthExpand(m.monthKey)}
                  aria-expanded={isOpen}
                  className="w-full text-right p-3 sm:p-3.5 hover:bg-slate-50/60 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-bold text-slate-900 truncate">{m.monthName}</span>
                      {isCurrent && (
                        <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" title="الشهر الحالي" />
                      )}
                    </div>
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </div>

                  <div className="mt-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-500">قبل التوفير</span>
                      <span
                        className={`font-mono-num font-bold truncate ${
                          m.profitAfterBankFeesPiasters < 0
                            ? 'text-rose-700'
                            : m.profitAfterBankFeesPiasters > 0
                            ? 'text-slate-800'
                            : 'text-slate-400'
                        }`}
                      >
                        {formatPiasters(m.profitAfterBankFeesPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <span className="text-[11px] font-medium text-slate-600">المتبقي</span>
                      <span
                        className={`text-sm font-bold font-mono-num truncate ${
                          m.remainingUncollectedPiasters < 0
                            ? 'text-rose-700'
                            : m.remainingUncollectedPiasters > 0
                            ? 'text-amber-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {formatPiasters(m.remainingUncollectedPiasters)}
                      </span>
                    </div>
                    {(() => {
                      const avg = computeMonthlyDailyAverage(
                        m.profitAfterBankFeesPiasters,
                        m.monthKey,
                        cairoToday
                      );
                      if (avg.isFuture) return null;
                      return (
                        <div className="flex items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-100">
                          <span className="text-indigo-700 truncate">
                            {avg.isFinal
                              ? `متوسط/يوم (ثابت)`
                              : `متوسط/يوم (${avg.divisorDays}/${avg.daysInMonth})`}
                          </span>
                          <span
                            className={`font-mono-num font-bold truncate ${
                              avg.dailyAveragePiasters > 0
                                ? 'text-indigo-700'
                                : avg.dailyAveragePiasters < 0
                                ? 'text-rose-700'
                                : 'text-slate-400'
                            }`}
                          >
                            {formatPiasters(avg.dailyAveragePiasters)}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                </button>

                {/* Expanded Details */}
                {isOpen && (
                  <div className="px-3 sm:px-3.5 pb-3.5 pt-2.5 border-t border-slate-100 bg-slate-50/50 space-y-1.5 text-[11px] sm:text-xs">
                    <div className="flex items-center justify-between gap-2 text-slate-600">
                      <span>الربح قبل العمولات</span>
                      <span className="font-mono-num font-medium text-slate-800">
                        {formatPiasters(m.grossProfitPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-slate-600">
                      <span>عمولات البنك (من الوارد الأساسي)</span>
                      <span className="font-mono-num font-medium text-amber-700">
                        {formatPiasters(m.profitBankFeesPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-emerald-800">
                      <span>الأرباح المعتمدة (دون خصم بنك)</span>
                      <span className="font-mono-num font-semibold text-emerald-700">
                        {formatPiasters(m.profitAfterBankFeesPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-indigo-800">
                      <span>التوفير</span>
                      <span className="font-mono-num font-bold text-indigo-700">
                        {formatPiasters(m.savingsFromProfitPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-sky-800">
                      <span>المحصّل منه</span>
                      <span className="font-mono-num font-bold text-sky-700">
                        {formatPiasters(m.collectedProfitPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1.5 mt-1 border-t border-slate-200/70">
                      <span className="font-semibold text-slate-700">المتبقي</span>
                      <span
                        className={`font-mono-num font-bold ${
                          m.remainingUncollectedPiasters < 0
                            ? 'text-rose-700'
                            : m.remainingUncollectedPiasters === 0
                            ? 'text-slate-500'
                            : 'text-amber-700'
                        }`}
                      >
                        {formatPiasters(m.remainingUncollectedPiasters)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 text-[11px] text-slate-500">
                      <span className="font-mono-num">
                        وارد {m.incomingCount} · صادر {m.outgoingCount}
                      </span>
                      {m.hasActivity && (
                        <button
                          type="button"
                          onClick={() => setDetailMonthKey(m.monthKey)}
                          className="font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                        >
                          عرض العمليات
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Grand Total Across All Years */}
      {availableYears.length > 1 && (
        <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5">
          <div className="text-xs text-slate-300 font-medium mb-3">
            الإجمالي التراكمي لكل السنوات ({availableYears[availableYears.length - 1]} – {availableYears[0]})
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <div className="text-slate-400">إجمالي الأرباح</div>
              <div className="text-base font-bold font-mono-num text-emerald-400 mt-0.5">
                {formatPiasters(grandTotals.profitAfterBankFees)}
              </div>
            </div>
            <div>
              <div className="text-slate-400">إجمالي التوفير</div>
              <div className="text-base font-bold font-mono-num text-indigo-300 mt-0.5">
                {formatPiasters(grandTotals.savingsFromProfit)}
              </div>
            </div>
            <div>
              <div className="text-slate-400">إجمالي المحصّل</div>
              <div className="text-base font-bold font-mono-num text-sky-300 mt-0.5">
                {formatPiasters(grandTotals.collectedProfit)}
              </div>
            </div>
            <div>
              <div className="text-slate-400">المتبقي غير المحصّل</div>
              <div className="text-base font-bold font-mono-num text-amber-300 mt-0.5">
                {formatPiasters(grandTotals.remainingUncollected)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Month Breakdown Modal */}
      {activeDetailMonth && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setDetailMonthKey(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl max-h-[88vh] overflow-y-auto shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 sticky top-0 bg-white z-10">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  تفاصيل شهر {activeDetailMonth.monthName} {activeDetailMonth.year}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 font-mono-num">
                  {activeDetailMonth.monthKey} · {selectedWalletName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailMonthKey(null)}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                  <div className="text-slate-600 text-[11px]">الأرباح المعتمدة</div>
                  <div className="font-bold font-mono-num text-sm text-emerald-700 mt-0.5">
                    {formatPiasters(activeDetailMonth.profitAfterBankFeesPiasters)}
                  </div>
                </div>
                <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-2.5">
                  <div className="text-slate-600 text-[11px]">التوفير</div>
                  <div className="font-bold font-mono-num text-sm text-indigo-700 mt-0.5">
                    {formatPiasters(activeDetailMonth.savingsFromProfitPiasters)}
                  </div>
                </div>
                <div className="bg-sky-50 border border-sky-200 rounded-xl p-2.5">
                  <div className="text-slate-600 text-[11px]">المحصّل منه</div>
                  <div className="font-bold font-mono-num text-sm text-sky-700 mt-0.5">
                    {formatPiasters(activeDetailMonth.collectedProfitPiasters)}
                  </div>
                </div>
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                  <div className="text-slate-600 text-[11px]">غير المحصّل</div>
                  <div className="font-bold font-mono-num text-sm text-amber-700 mt-0.5">
                    {formatPiasters(activeDetailMonth.remainingUncollectedPiasters)}
                  </div>
                </div>
              </div>

              {(() => {
                const avg = computeMonthlyDailyAverage(
                  activeDetailMonth.profitAfterBankFeesPiasters,
                  activeDetailMonth.monthKey,
                  cairoToday
                );
                if (avg.isFuture) return null;
                return (
                  <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-indigo-950">متوسط الربح اليومي لهذا الشهر</div>
                      <div className="text-[11px] text-indigo-700 mt-0.5">
                        {avg.isFinal
                          ? `متوسط ثابت بعد انتهاء الشهر (مقسوم على ${avg.daysInMonth} يوم)`
                          : `يتحدث يومياً مع مرور الأيام — اليوم ${avg.divisorDays} من ${avg.daysInMonth} (يثبت بعد نهاية الشهر)`}
                      </div>
                    </div>
                    <div className="font-mono-num font-extrabold text-base text-indigo-700 privacy-mask">
                      {formatPiasters(avg.dailyAveragePiasters)} / يوم
                    </div>
                  </div>
                );
              })()}

              {activeDetailMonth.outgoingBalanceBankFeesPiasters > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-600">
                  عمولات بنك صادر مخصومة من الرصيد الأساسي (لا تخفض الربح):{' '}
                  <strong className="font-mono-num text-slate-800">
                    {formatPiasters(activeDetailMonth.outgoingBalanceBankFeesPiasters)}
                  </strong>
                </div>
              )}

              {/* Collections list */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-800 text-xs">
                  الأرباح المحصّلة ({activeDetailMonth.collectionItems.length})
                </h4>
                {activeDetailMonth.collectionItems.length === 0 ? (
                  <div className="text-slate-400 bg-slate-50 rounded-lg px-3 py-2">لا توجد تحصيلات مسجلة في هذا الشهر.</div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {activeDetailMonth.collectionItems.map((c) => (
                      <div key={c.id} className="px-3 py-2 flex items-center justify-between gap-2 bg-white">
                        <div>
                          <div className="font-semibold text-slate-800">{c.collectionCode} — {c.walletName}</div>
                          <div className="text-[11px] text-slate-500 font-mono-num">{c.collectedAtCairo}</div>
                        </div>
                        <span className="font-mono-num font-bold text-sky-700">
                          {formatPiasters(c.amountPiasters)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Savings list */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-800 text-xs">
                  حركات التوفير ({activeDetailMonth.savingsItems.length})
                </h4>
                {activeDetailMonth.savingsItems.length === 0 ? (
                  <div className="text-slate-400 bg-slate-50 rounded-lg px-3 py-2">
                    {selectedWalletId === 'all'
                      ? 'لا توجد حركات توفير مسجلة في هذا الشهر.'
                      : 'التوفير يُعرض عند اختيار «جميع الخزن والحسابات».'}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {activeDetailMonth.savingsItems.map((s) => (
                      <div key={s.id} className="px-3 py-2 flex items-center justify-between gap-2 bg-white">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 truncate">{s.notes || s.boxName || 'حركة توفير'}</div>
                          <div className="text-[11px] text-slate-500 font-mono-num">
                            {s.movementDateCairo} · {s.deductFromProfit ? 'من الأرباح' : 'نقدي / لا يخصم من الربح'}
                          </div>
                        </div>
                        <span
                          className={`font-mono-num font-bold shrink-0 ${
                            s.type === 'deposit' ? 'text-indigo-700' : 'text-rose-700'
                          }`}
                        >
                          {s.type === 'deposit' ? '+' : '-'}
                          {formatPiasters(s.amountPiasters)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Outgoing bank fees from profit */}
              {activeDetailMonth.outgoingFeeItems.length > 0 && (
                <div className="space-y-2">
                  <h4 className="font-bold text-slate-800 text-xs">
                    عمولات البنك على الصادر (مخصومة من الوارد الأساسي) ({activeDetailMonth.outgoingFeeItems.length})
                  </h4>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-48 overflow-y-auto">
                    {activeDetailMonth.outgoingFeeItems.map((t) => (
                      <div key={t.id} className="px-3 py-2 flex items-center justify-between gap-2 bg-white">
                        <div>
                          <div className="font-semibold text-slate-800">{t.txCode} — {t.recipientName}</div>
                          <div className="text-[11px] text-slate-500 font-mono-num">{t.txDateCairo}</div>
                        </div>
                        <span className="font-mono-num font-bold text-amber-700">
                          -{formatPiasters(Number(t.bankFeePiasters || 0))}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Incoming profit summary */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-800 text-xs">
                  عمليات الوارد المعتمدة ({activeDetailMonth.incomingItems.length})
                </h4>
                {activeDetailMonth.incomingItems.length === 0 ? (
                  <div className="text-slate-400 bg-slate-50 rounded-lg px-3 py-2">لا توجد عمليات وارد معتمدة في هذا الشهر.</div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden max-h-56 overflow-y-auto">
                    {activeDetailMonth.incomingItems.map((t) => (
                      <div key={t.id} className="px-3 py-2 flex items-center justify-between gap-2 bg-white">
                        <div>
                          <div className="font-semibold text-slate-800">{t.txCode} — {t.senderName}</div>
                          <div className="text-[11px] text-slate-500 font-mono-num">
                            {t.txDateCairo} · مبلغ: {formatPiasters(t.amountPiasters)}
                          </div>
                        </div>
                        <span className="font-mono-num font-bold text-emerald-700">
                          {formatPiasters(t.profitPiasters)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
