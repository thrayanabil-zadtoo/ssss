import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  Eye,
  FileSpreadsheet,
  Layers,
  Minus,
  Printer,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { exportToExcel, type PrintableReportData } from '../lib/exportUtils.ts';
import { buildInternalTransferPairs, isInternalTransfer } from '../shared/internalTransfer.ts';
import { formatPiasters, getCairoNow } from '../shared/money.ts';
import {
  CHANNEL_LABELS,
  type IncomingTransaction,
  type OutgoingTransaction,
  type ReconciliationAdjustment,
  type WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';
import { CopyButton } from './CopyButton.tsx';
import { PaginationBar, usePagination } from './Pagination.tsx';

interface MonthlyStatsViewProps {
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
  adjustments?: ReconciliationAdjustment[];
  canInternalTransfer?: boolean;
  onOpenInternalTransfer?: () => void;
  onPreviewRollover2027?: () => void;
  onPrintReport: (data: PrintableReportData) => void;
}

interface MonthTransferLeg {
  refCode: string;
  direction: 'in' | 'out';
  amountPiasters: number;
  bankFeePiasters: number;
  fromWalletName: string;
  toWalletName: string;
  fromEndpoint?: string;
  toEndpoint?: string;
  fromMonthKey: string;
  toMonthKey: string;
  fromDate: string;
  toDate: string;
  label: string;
  notes: string;
  isCrossMonth: boolean;
}

interface MonthlyStatsBucket {
  monthKey: string; // YYYY-MM
  year: number;
  monthIndex: number; // 0..11
  monthNum: number; // 1..12
  monthName: string;
  prevMonthKey: string;
  prevMonthLabel: string;
  nextMonthLabel: string;

  openingCarryoverPiasters: number;
  incomingGrossPiasters: number;
  commission3PctPiasters: number;
  incomingNetAfter3PctPiasters: number;
  incomingBankFeesPiasters: number;
  outgoingPiasters: number;
  outgoingBankFeesPiasters: number;
  totalBankFeesPiasters: number;
  internalInPiasters: number;
  internalOutPiasters: number;
  internalNetPiasters: number;
  adjustmentsPiasters: number;
  closingDueForSendingPiasters: number;

  incomingCount: number;
  outgoingCount: number;
  transferCount: number;
  hasActivity: boolean;
  hasAnyMovementOrCarryover: boolean;

  incomingItems: IncomingTransaction[];
  outgoingItems: OutgoingTransaction[];
  transferLegs: MonthTransferLeg[];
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

function monthKeyToLabel(mk: string): string {
  if (!/^\d{4}-\d{2}$/.test(mk)) return mk || '—';
  const yr = Number(mk.slice(0, 4));
  const mIdx = Number(mk.slice(5, 7)) - 1;
  return `${ARABIC_MONTH_NAMES[mIdx] || mIdx + 1} ${yr}`;
}

function monthKeyToShortNum(mk: string): string {
  if (!/^\d{4}-\d{2}$/.test(mk)) return '—';
  return `شهر ${Number(mk.slice(5, 7))} (${mk.slice(0, 4)})`;
}

function getAdjacentMonthKey(mk: string, delta: number): string {
  const yr = Number(mk.slice(0, 4));
  const mIdx = Number(mk.slice(5, 7)) - 1;
  const total = yr * 12 + mIdx + delta;
  const nYr = Math.floor(total / 12);
  const nM = (total % 12) + 1;
  return `${nYr}-${String(nM).padStart(2, '0')}`;
}

function buildEmptyBucket(mk: string): MonthlyStatsBucket {
  const year = Number(mk.slice(0, 4));
  const monthIndex = Number(mk.slice(5, 7)) - 1;
  const prevMonthKey = getAdjacentMonthKey(mk, -1);
  const nextMonthKey = getAdjacentMonthKey(mk, 1);
  return {
    monthKey: mk,
    year,
    monthIndex,
    monthNum: monthIndex + 1,
    monthName: ARABIC_MONTH_NAMES[monthIndex] || String(monthIndex + 1),
    prevMonthKey,
    prevMonthLabel: monthKeyToLabel(prevMonthKey),
    nextMonthLabel: monthKeyToLabel(nextMonthKey),
    openingCarryoverPiasters: 0,
    incomingGrossPiasters: 0,
    commission3PctPiasters: 0,
    incomingNetAfter3PctPiasters: 0,
    incomingBankFeesPiasters: 0,
    outgoingPiasters: 0,
    outgoingBankFeesPiasters: 0,
    totalBankFeesPiasters: 0,
    internalInPiasters: 0,
    internalOutPiasters: 0,
    internalNetPiasters: 0,
    adjustmentsPiasters: 0,
    closingDueForSendingPiasters: 0,
    incomingCount: 0,
    outgoingCount: 0,
    transferCount: 0,
    hasActivity: false,
    hasAnyMovementOrCarryover: false,
    incomingItems: [],
    outgoingItems: [],
    transferLegs: [],
  };
}

export const MonthlyStatsView: React.FC<MonthlyStatsViewProps> = ({
  incoming,
  outgoing,
  wallets,
  adjustments = [],
  canInternalTransfer = false,
  onOpenInternalTransfer,
  onPreviewRollover2027,
  onPrintReport,
}) => {
  const cairoToday = getCairoNow().cairoDate;
  const currentYear = Number(cairoToday.slice(0, 4)) || 2026;
  const currentMonthKey = cairoToday.slice(0, 7);

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedWalletId, setSelectedWalletId] = useState<number | 'all'>('all');
  const [hideEmptyMonths, setHideEmptyMonths] = useState(false);
  const [comparisonMode, setComparisonMode] = useState<'monthly' | 'yearly'>('monthly');
  const [detailMonthKey, setDetailMonthKey] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'summary' | 'incoming' | 'outgoing' | 'transfers' | 'days'>('summary');

  const walletsById = useMemo(() => {
    const map = new Map<number, WalletRecord>();
    for (const w of wallets) map.set(w.id, w);
    return map;
  }, [wallets]);

  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear]);
    for (const w of wallets) {
      const m = (w.name || '').match(/\b(20\d{2})\b/);
      if (m) years.add(Number(m[1]));
    }
    for (const t of incoming) {
      const mk = extractMonthKey(t.txDateCairo, t.createdAtCairo);
      if (mk) years.add(Number(mk.slice(0, 4)));
    }
    for (const t of outgoing) {
      const mk = extractMonthKey(t.txDateCairo, t.createdAtCairo);
      if (mk) years.add(Number(mk.slice(0, 4)));
    }
    for (const a of adjustments) {
      const mk = extractMonthKey(a.createdAtCairo);
      if (mk) years.add(Number(mk.slice(0, 4)));
    }
    return Array.from(years)
      .filter((y) => Number.isFinite(y) && y >= 2020 && y <= 2100)
      .sort((a, b) => b - a);
  }, [wallets, incoming, outgoing, adjustments, currentYear]);

  const effectiveSelectedYear = availableYears.includes(selectedYear) ? selectedYear : currentYear;

  const { yearMonths, yearSummary, allMonthsCarryoverEnd, comparison } = useMemo(() => {
    const isAllWallets = selectedWalletId === 'all';
    const scopedWallets = isAllWallets
      ? wallets
      : wallets.filter((w) => w.id === selectedWalletId);
    const totalOpening = scopedWallets.reduce((acc, w) => acc + Number(w.openingBalancePiasters || 0), 0);

    const approvedInc = incoming.filter(
      (t) => t.status === 'approved' && (isAllWallets || t.walletId === selectedWalletId)
    );
    const approvedOut = outgoing.filter(
      (t) => t.status === 'approved' && (isAllWallets || t.walletId === selectedWalletId)
    );
    const approvedAdj = adjustments.filter(
      (a) => a.status === 'approved' && (isAllWallets || a.walletId === selectedWalletId)
    );

    // Build transfer pairs across ALL incoming/outgoing so labels always show both safes and months accurately
    const allPairs = buildInternalTransferPairs(incoming, outgoing, walletsById);

    const bucketMap = new Map<string, MonthlyStatsBucket>();
    const ensureBucket = (mk: string): MonthlyStatsBucket | null => {
      if (!/^\d{4}-\d{2}$/.test(mk)) return null;
      let b = bucketMap.get(mk);
      if (!b) {
        b = buildEmptyBucket(mk);
        bucketMap.set(mk, b);
      }
      return b;
    };

    // Always seed all 12 months of selectedYear + current Cairo month
    for (let m = 1; m <= 12; m++) {
      ensureBucket(`${effectiveSelectedYear}-${String(m).padStart(2, '0')}`);
    }
    ensureBucket(currentMonthKey);

    let earliestTxMonth = '';
    const trackMonth = (mk: string) => {
      if (!mk) return;
      if (!earliestTxMonth || mk < earliestTxMonth) earliestTxMonth = mk;
    };

    // Populate external incoming (internal transfers excluded from incoming & 3% commission)
    for (const t of approvedInc) {
      const mk = extractMonthKey(t.txDateCairo, t.createdAtCairo);
      const b = ensureBucket(mk);
      if (!b) continue;
      trackMonth(mk);
      if (isInternalTransfer(t)) {
        b.internalInPiasters += Number(t.amountPiasters || 0);
        b.incomingBankFeesPiasters += Number(t.bankFeePiasters || 0);
      } else {
        b.incomingGrossPiasters += Number(t.amountPiasters || 0);
        b.commission3PctPiasters += Number(t.profitPiasters || 0);
        b.incomingBankFeesPiasters += Number(t.bankFeePiasters || 0);
        if (t.entryKind === 'normal' && !t.hasReversal) b.incomingCount += 1;
        b.incomingItems.push(t);
      }
    }

    // Populate external outgoing (internal transfers tracked separately with zero 3%)
    for (const t of approvedOut) {
      const mk = extractMonthKey(t.txDateCairo, t.createdAtCairo);
      const b = ensureBucket(mk);
      if (!b) continue;
      trackMonth(mk);
      if (isInternalTransfer(t)) {
        b.internalOutPiasters += Number(t.amountPiasters || 0);
        b.outgoingBankFeesPiasters += Number(t.bankFeePiasters || 0);
      } else {
        b.outgoingPiasters += Number(t.amountPiasters || 0);
        b.outgoingBankFeesPiasters += Number(t.bankFeePiasters || 0);
        if (t.entryKind === 'normal' && !t.hasReversal) b.outgoingCount += 1;
        b.outgoingItems.push(t);
      }
    }

    // Populate approved reconciliation adjustments
    for (const a of approvedAdj) {
      const mk = extractMonthKey(a.approvedAtCairo, a.createdAtCairo);
      const b = ensureBucket(mk);
      if (!b) continue;
      trackMonth(mk);
      b.adjustmentsPiasters += Number(a.adjustmentPiasters || 0);
    }

    // Attach rich internal transfer / rollover leg descriptions
    for (const pair of allPairs) {
      if (pair.hasReversal) continue;
      const outMk = extractMonthKey(pair.outTx?.txDateCairo, pair.outTx?.createdAtCairo) || extractMonthKey(pair.date);
      const inMk = extractMonthKey(pair.inTx?.txDateCairo, pair.inTx?.createdAtCairo) || outMk;
      const isCrossMonth = Boolean(outMk && inMk && outMk !== inMk);
      const label = isCrossMonth
        ? `مرحل من ${monthKeyToShortNum(outMk)} إلى ${monthKeyToShortNum(inMk)}`
        : pair.fromWalletId !== pair.toWalletId
        ? `تحويل بين الخزن: ${pair.fromWalletName} ← ${pair.toWalletName}`
        : `تحويل داخلي داخل ${pair.fromWalletName}`;

      const fromEndpoint =
        pair.fromWalletId === pair.toWalletId
          ? pair.fromNumber
            ? `${CHANNEL_LABELS[pair.fromChannel]} (${pair.fromNumber})`
            : CHANNEL_LABELS[pair.fromChannel]
          : pair.fromWalletName;
      const toEndpoint =
        pair.fromWalletId === pair.toWalletId
          ? pair.toNumber
            ? `${CHANNEL_LABELS[pair.toChannel]} (${pair.toNumber})`
            : CHANNEL_LABELS[pair.toChannel]
          : pair.toWalletName;

      if (pair.outTx && (isAllWallets || pair.fromWalletId === selectedWalletId)) {
        const bOut = ensureBucket(outMk);
        if (bOut) {
          bOut.transferLegs.push({
            refCode: pair.refCode,
            direction: 'out',
            amountPiasters: pair.amountPiasters,
            bankFeePiasters: pair.bankFeePiasters,
            fromWalletName: pair.fromWalletName,
            toWalletName: pair.toWalletName,
            fromEndpoint,
            toEndpoint,
            fromMonthKey: outMk,
            toMonthKey: inMk,
            fromDate: pair.outTx.txDateCairo,
            toDate: pair.inTx?.txDateCairo || pair.outTx.txDateCairo,
            label,
            notes: pair.notes,
            isCrossMonth,
          });
          bOut.transferCount += 1;
        }
      }

      if (pair.inTx && (isAllWallets || pair.toWalletId === selectedWalletId)) {
        const bIn = ensureBucket(inMk);
        if (bIn) {
          bIn.transferLegs.push({
            refCode: pair.refCode,
            direction: 'in',
            amountPiasters: pair.amountPiasters,
            bankFeePiasters: 0,
            fromWalletName: pair.fromWalletName,
            toWalletName: pair.toWalletName,
            fromEndpoint,
            toEndpoint,
            fromMonthKey: outMk,
            toMonthKey: inMk,
            fromDate: pair.outTx?.txDateCairo || pair.inTx.txDateCairo,
            toDate: pair.inTx.txDateCairo,
            label,
            notes: pair.notes,
            isCrossMonth,
          });
          if (!(isAllWallets && outMk === inMk)) {
            bIn.transferCount += 1;
          }
        }
      }
    }

    // Ensure contiguous timeline from earliest month to max(currentMonthKey, Dec of selectedYear)
    const allKeys = Array.from(bucketMap.keys()).sort();
    const minKey = earliestTxMonth || allKeys[0] || currentMonthKey;
    const maxKey = allKeys[allKeys.length - 1] || currentMonthKey;
    let cursor = minKey;
    let safety = 0;
    while (cursor <= maxKey && safety < 240) {
      ensureBucket(cursor);
      cursor = getAdjacentMonthKey(cursor, 1);
      safety += 1;
    }

    const chronological = Array.from(bucketMap.values()).sort((a, b) =>
      a.monthKey.localeCompare(b.monthKey)
    );

    // Compute exact automatic monthly carryover (ZERO extra 3% or fees on carryover!)
    // Do NOT propagate carryover into future months (monthKey > currentMonthKey) before they begin.
    let runningCarryover = totalOpening;
    for (const b of chronological) {
      b.incomingNetAfter3PctPiasters = b.incomingGrossPiasters - b.commission3PctPiasters;
      b.totalBankFeesPiasters = b.incomingBankFeesPiasters + b.outgoingBankFeesPiasters;
      b.internalNetPiasters = b.internalInPiasters - b.internalOutPiasters;
      b.hasActivity =
        b.incomingCount > 0 ||
        b.outgoingCount > 0 ||
        b.transferLegs.length > 0 ||
        b.adjustmentsPiasters !== 0;

      const isFutureMonth = b.monthKey > currentMonthKey;
      const monthDelta =
        b.incomingNetAfter3PctPiasters -
        b.totalBankFeesPiasters -
        b.outgoingPiasters +
        b.internalNetPiasters +
        b.adjustmentsPiasters;

      if (isFutureMonth) {
        b.openingCarryoverPiasters = 0;
        b.closingDueForSendingPiasters = b.hasActivity ? monthDelta : 0;
        b.hasAnyMovementOrCarryover = b.hasActivity;
        if (b.hasActivity) {
          runningCarryover += monthDelta;
        }
      } else {
        b.openingCarryoverPiasters = runningCarryover;
        b.closingDueForSendingPiasters = b.openingCarryoverPiasters + monthDelta;
        b.hasAnyMovementOrCarryover =
          b.hasActivity || b.openingCarryoverPiasters !== 0 || b.closingDueForSendingPiasters !== 0;
        runningCarryover = b.closingDueForSendingPiasters;
      }
    }

    const sortAscending = effectiveSelectedYear >= 2027;
    const monthsOfYear = chronological
      .filter((b) => b.year === effectiveSelectedYear)
      .sort((a, b) => (sortAscending ? a.monthIndex - b.monthIndex : b.monthIndex - a.monthIndex));

    const firstOfYear = chronological.find((b) => b.year === effectiveSelectedYear);
    const lastElapsedOfYear = [...chronological]
      .reverse()
      .find((b) => b.year === effectiveSelectedYear && b.monthKey <= currentMonthKey);
    const futureActivityDeltaInYear = chronological
      .filter((b) => b.year === effectiveSelectedYear && b.monthKey > currentMonthKey && b.hasActivity)
      .reduce((s, b) => s + b.closingDueForSendingPiasters, 0);
    const yearClosingDuePiasters =
      (lastElapsedOfYear?.closingDueForSendingPiasters ?? 0) + futureActivityDeltaInYear;

    const sumIncoming = monthsOfYear.reduce((s, b) => s + b.incomingGrossPiasters, 0);
    const sumOutgoing = monthsOfYear.reduce((s, b) => s + b.outgoingPiasters, 0);
    const sumBankFees = monthsOfYear.reduce((s, b) => s + b.totalBankFeesPiasters, 0);
    const sumIncomingCount = monthsOfYear.reduce((s, b) => s + b.incomingCount, 0);
    const sumOutgoingCount = monthsOfYear.reduce((s, b) => s + b.outgoingCount, 0);
    const sumCommission3 = monthsOfYear.reduce((s, b) => s + b.commission3PctPiasters, 0);

    // Build quick monthly & yearly comparison metrics (no profits displayed)
    const summarizePeriod = (buckets: MonthlyStatsBucket[]) =>
      buckets.reduce(
        (acc, b) => ({
          incomingPiasters: acc.incomingPiasters + b.incomingGrossPiasters,
          outgoingPiasters: acc.outgoingPiasters + b.outgoingPiasters,
          bankFeesPiasters: acc.bankFeesPiasters + b.totalBankFeesPiasters,
          incomingCount: acc.incomingCount + b.incomingCount,
          outgoingCount: acc.outgoingCount + b.outgoingCount,
          totalCount: acc.totalCount + b.incomingCount + b.outgoingCount,
        }),
        {
          incomingPiasters: 0,
          outgoingPiasters: 0,
          bankFeesPiasters: 0,
          incomingCount: 0,
          outgoingCount: 0,
          totalCount: 0,
        }
      );

    const activeMonthsInSelectedYear = chronological.filter(
      (b) => b.year === effectiveSelectedYear && b.hasActivity
    );
    const compareMonthKey =
      effectiveSelectedYear === currentYear
        ? currentMonthKey
        : activeMonthsInSelectedYear[activeMonthsInSelectedYear.length - 1]?.monthKey ||
          `${effectiveSelectedYear}-12`;
    const comparePrevMonthKey = getAdjacentMonthKey(compareMonthKey, -1);

    const currentMonthBucket = bucketMap.get(compareMonthKey);
    const prevMonthBucket = bucketMap.get(comparePrevMonthKey);
    const prevYearBuckets = chronological.filter((b) => b.year === effectiveSelectedYear - 1);

    return {
      yearMonths: monthsOfYear,
      yearSummary: {
        openingIntoYearPiasters: firstOfYear?.openingCarryoverPiasters ?? 0,
        totalIncomingPiasters: sumIncoming,
        totalOutgoingPiasters: sumOutgoing,
        totalBankFeesPiasters: sumBankFees,
        totalCommission3PctPiasters: sumCommission3,
        closingDuePiasters: yearClosingDuePiasters,
        incomingCount: sumIncomingCount,
        outgoingCount: sumOutgoingCount,
      },
      allMonthsCarryoverEnd: runningCarryover,
      comparison: {
        monthly: {
          currentLabel: monthKeyToLabel(compareMonthKey),
          prevLabel: monthKeyToLabel(comparePrevMonthKey),
          current: summarizePeriod(currentMonthBucket ? [currentMonthBucket] : []),
          prev: summarizePeriod(prevMonthBucket ? [prevMonthBucket] : []),
          isCurrentPeriod: compareMonthKey === currentMonthKey,
        },
        yearly: {
          currentLabel: String(effectiveSelectedYear),
          prevLabel: String(effectiveSelectedYear - 1),
          current: summarizePeriod(monthsOfYear),
          prev: summarizePeriod(prevYearBuckets),
          isCurrentPeriod: effectiveSelectedYear === currentYear,
        },
      },
    };
  }, [incoming, outgoing, wallets, adjustments, walletsById, effectiveSelectedYear, selectedWalletId, currentYear, currentMonthKey]);

  const visibleMonths = hideEmptyMonths
    ? yearMonths.filter((m) => m.hasActivity)
    : yearMonths;

  const activeDetailMonth = detailMonthKey
    ? yearMonths.find((m) => m.monthKey === detailMonthKey) ?? null
    : null;

  const selectedWalletName =
    selectedWalletId === 'all'
      ? 'جميع الخزن والحسابات'
      : walletsById.get(selectedWalletId)?.name || 'خزنة محددة';

  // Daily breakdown & wallet breakdown inside the active month modal
  const activeMonthAnalytics = useMemo(() => {
    if (!activeDetailMonth) return { days: [], byWallet: [] };
    const dayMap = new Map<
      string,
      { date: string; inc: number; out: number; fees: number; net: number; incCount: number; outCount: number }
    >();
    const wMap = new Map<
      string,
      { key: string; name: string; inc: number; out: number; fees: number; net: number }
    >();

    const touchDay = (d: string) => {
      let row = dayMap.get(d);
      if (!row) {
        row = { date: d, inc: 0, out: 0, fees: 0, net: 0, incCount: 0, outCount: 0 };
        dayMap.set(d, row);
      }
      return row;
    };
    const touchW = (walletId: number | undefined, fallbackName: string) => {
      const hasId = typeof walletId === 'number' && walletId > 0;
      const liveName = hasId ? walletsById.get(walletId)?.name : undefined;
      const name = liveName || fallbackName || '—';
      const key = hasId ? `id:${walletId}` : `name:${name}`;
      let row = wMap.get(key);
      if (!row) {
        row = { key, name, inc: 0, out: 0, fees: 0, net: 0 };
        wMap.set(key, row);
      }
      return row;
    };

    for (const t of activeDetailMonth.incomingItems) {
      const d = (t.txDateCairo || '').slice(0, 10) || activeDetailMonth.monthKey;
      const amt = Number(t.amountPiasters || 0);
      const c3 = Number(t.profitPiasters || 0);
      const fee = Number(t.bankFeePiasters || 0);
      const dr = touchDay(d);
      dr.inc += amt;
      dr.fees += fee;
      dr.net += amt - c3 - fee;
      if (t.entryKind === 'normal' && !t.hasReversal) dr.incCount += 1;

      const wr = touchW(t.walletId, t.walletName || '—');
      wr.inc += amt;
      wr.fees += fee;
      wr.net += amt - c3 - fee;
    }

    for (const t of activeDetailMonth.outgoingItems) {
      const d = (t.txDateCairo || '').slice(0, 10) || activeDetailMonth.monthKey;
      const amt = Number(t.amountPiasters || 0);
      const fee = Number(t.bankFeePiasters || 0);
      const dr = touchDay(d);
      dr.out += amt;
      dr.fees += fee;
      dr.net -= amt + fee;
      if (t.entryKind === 'normal' && !t.hasReversal) dr.outCount += 1;

      const wr = touchW(t.walletId, t.walletName || '—');
      wr.out += amt;
      wr.fees += fee;
      wr.net -= amt + fee;
    }

    return {
      days: Array.from(dayMap.values()).sort((a, b) => b.date.localeCompare(a.date)),
      byWallet: Array.from(wMap.values()).sort((a, b) => b.inc - a.inc),
    };
  }, [activeDetailMonth, walletsById]);

  const modalInPaging = usePagination(activeDetailMonth?.incomingItems ?? [], 15);
  const modalOutPaging = usePagination(activeDetailMonth?.outgoingItems ?? [], 15);
  const modalDaysPaging = usePagination(activeMonthAnalytics.days, 15);

  const handlePrintYear = () => {
    onPrintReport({
      title: `الإحصائيات الشهرية — ${effectiveSelectedYear}`,
      subtitle: `${selectedWalletName} (تشمل الترحيل التلقائي دون احتساب أي أرباح أو عمولات إضافية)`,
      generatedAt: getCairoNow().cairoDisplay,
      summaryPairs: [
        { label: 'مرحل إلى بداية السنة', value: formatPiasters(yearSummary.openingIntoYearPiasters) },
        { label: 'إجمالي الوارد الخارجي', value: formatPiasters(yearSummary.totalIncomingPiasters) },
        { label: 'إجمالي الصادر الخارجي', value: formatPiasters(yearSummary.totalOutgoingPiasters) },
        { label: 'عمولات البنك', value: formatPiasters(yearSummary.totalBankFeesPiasters) },
        { label: 'المستحق للإرسال (بعد 3% والعمولات)', value: formatPiasters(yearSummary.closingDuePiasters) },
      ],
      headers: [
        'الشهر',
        'مرحل من الشهر السابق',
        'الوارد الشهري',
        'الصادر الشهري',
        'عمولات البنك',
        'تحويلات بين الخزن (صافي)',
        'المستحق للإرسال',
      ],
      rows: yearMonths.map((m) => [
        `${m.monthName} ${m.year}`,
        formatPiasters(m.openingCarryoverPiasters),
        formatPiasters(m.incomingGrossPiasters),
        formatPiasters(m.outgoingPiasters),
        formatPiasters(m.totalBankFeesPiasters),
        formatPiasters(m.internalNetPiasters),
        formatPiasters(m.closingDueForSendingPiasters),
      ]),
    });
  };

  const handleExportYearExcel = () => {
    exportToExcel(
      `إحصائيات_${effectiveSelectedYear}`,
      `الإحصائيات_الشهرية_${effectiveSelectedYear}_${getCairoNow().cairoDate}`,
      [
        'الشهر',
        'مرحل من السابق (ج.م)',
        'الوارد الشهري (ج.م)',
        'خصم 3% الأساسي (ج.م)',
        'الصادر الشهري (ج.م)',
        'عمولات البنك (ج.م)',
        'تحويل داخلي وارد (ج.م)',
        'تحويل داخلي صادر (ج.م)',
        'المستحق للإرسال (ج.م)',
        'عدد الوارد',
        'عدد الصادر',
      ],
      yearMonths.map((m) => [
        `${m.monthName} ${m.year}`,
        Number((m.openingCarryoverPiasters / 100).toFixed(2)),
        Number((m.incomingGrossPiasters / 100).toFixed(2)),
        Number((m.commission3PctPiasters / 100).toFixed(2)),
        Number((m.outgoingPiasters / 100).toFixed(2)),
        Number((m.totalBankFeesPiasters / 100).toFixed(2)),
        Number((m.internalInPiasters / 100).toFixed(2)),
        Number((m.internalOutPiasters / 100).toFixed(2)),
        Number((m.closingDueForSendingPiasters / 100).toFixed(2)),
        m.incomingCount,
        m.outgoingCount,
      ])
    );
  };

  const handlePrintMonthDetail = (m: MonthlyStatsBucket) => {
    onPrintReport({
      title: `تفاصيل الإحصائيات الشهرية — ${m.monthName} ${m.year}`,
      subtitle: `${selectedWalletName} — بدون عرض الأرباح الشهرية`,
      generatedAt: getCairoNow().cairoDisplay,
      summaryPairs: [
        { label: 'مرحل من الشهر السابق', value: formatPiasters(m.openingCarryoverPiasters) },
        { label: 'الوارد الشهري', value: formatPiasters(m.incomingGrossPiasters) },
        { label: 'الصادر الشهري', value: formatPiasters(m.outgoingPiasters) },
        { label: 'عمولات البنك الشهرية', value: formatPiasters(m.totalBankFeesPiasters) },
        { label: 'تحويلات داخلية (صافي)', value: formatPiasters(m.internalNetPiasters) },
        { label: 'المستحق للإرسال (بعد 3% والعمولات)', value: formatPiasters(m.closingDueForSendingPiasters) },
      ],
      headers: ['نوع الحركة', 'رقم العملية', 'التاريخ', 'الطرف', 'الخزنة', 'المبلغ', 'عمولة البنك'],
      rows: [
        ...m.transferLegs.map((tr) => [
          tr.direction === 'in' ? 'مرحل / تحويل وارد' : 'مرحل / تحويل صادر',
          tr.refCode,
          tr.direction === 'in' ? tr.toDate : tr.fromDate,
          tr.label,
          tr.direction === 'in' ? tr.toWalletName : tr.fromWalletName,
          `${tr.direction === 'in' ? '+' : '-'}${formatPiasters(tr.amountPiasters)}`,
          formatPiasters(tr.bankFeePiasters),
        ]),
        ...m.incomingItems.map((t) => [
          'وارد',
          t.txCode,
          t.txDateCairo,
          t.senderName || '—',
          walletsById.get(t.walletId)?.name || t.walletName || '—',
          formatPiasters(t.amountPiasters),
          formatPiasters(Number(t.bankFeePiasters || 0)),
        ]),
        ...m.outgoingItems.map((t) => [
          'صادر',
          t.txCode,
          t.txDateCairo,
          t.recipientName || '—',
          walletsById.get(t.walletId)?.name || t.walletName || '—',
          formatPiasters(t.amountPiasters),
          formatPiasters(Number(t.bankFeePiasters || 0)),
        ]),
      ],
    });
  };

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <span>الإحصائيات الشهرية — {effectiveSelectedYear}</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
              مربع مستقل لكل شهر يعرض الوارد والصادر وعمولات البنك والترحيل التلقائي من الشهر السابق والمستحق للإرسال بعد خصم 3% والعمولات — دون عرض الأرباح الشهرية ودون فرض أي عمولة جديدة عند الترحيل.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onPreviewRollover2027 && (
              <button
                type="button"
                onClick={onPreviewRollover2027}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg cursor-pointer transition-colors"
              >
                <Eye className="w-4 h-4 text-amber-700" />
                <span>معاينة تنبيه 2027</span>
              </button>
            )}
            {canInternalTransfer && onOpenInternalTransfer && (
              <button
                type="button"
                onClick={onOpenInternalTransfer}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer transition-colors"
              >
                <ArrowLeftRight className="w-4 h-4" />
                <span>تحويل / ترحيل بين الخزن</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportYearExcel}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Excel</span>
            </button>
            <button
              type="button"
              onClick={handlePrintYear}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer transition-colors"
            >
              <Printer className="w-4 h-4" />
              <span>طباعة / PDF</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">السنة:</span>
            <div className="flex flex-wrap items-center gap-1">
              {availableYears.map((yr) => (
                <button
                  key={yr}
                  type="button"
                  onClick={() => setSelectedYear(yr)}
                  className={`px-3 py-1.5 text-xs font-bold font-mono-num rounded-lg border transition-colors cursor-pointer ${
                    yr === effectiveSelectedYear
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-indigo-600 dark:border-indigo-600'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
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
              className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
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
                ? 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-800'
                : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            {hideEmptyMonths ? 'عرض الشهور النشطة فقط' : 'إخفاء الشهور الفارغة'}
          </button>
        </div>

        <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/80 dark:border-indigo-900/60 px-3.5 py-2.5 text-[11px] sm:text-xs text-indigo-950 dark:text-indigo-200 flex items-center gap-2 leading-relaxed">
          <ArrowLeftRight className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span>
            يتم ترحيل الرصيد المستحق للإرسال تلقائياً إلى الشهر التالي بمجرد دخول الشهر الجديد، وتظهر التحويلات الداخلية بين الخزن (مثل خزنة 2026 ← خزنة 2027) كـ <strong>«مرحل»</strong> دون أي خصم جديد لنسبة 3%.
          </span>
        </div>
      </div>

      {/* Year Summary KPIs (NO profit KPIs!) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-900/70 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>مرحل لبداية {effectiveSelectedYear}</span>
            <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="text-xl font-bold font-mono-num text-indigo-700 dark:text-indigo-300 mt-1.5 privacy-mask">
            {formatPiasters(yearSummary.openingIntoYearPiasters)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            دون احتساب أي نسبة 3% جديدة
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/70 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>الوارد الشهري ({effectiveSelectedYear})</span>
            <ArrowDownLeft className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-xl font-bold font-mono-num text-emerald-700 dark:text-emerald-300 mt-1.5 privacy-mask">
            {formatPiasters(yearSummary.totalIncomingPiasters)}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono-num">
            {yearSummary.incomingCount} عملية واردة معتمدة
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/70 rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>الصادر والعمولات ({effectiveSelectedYear})</span>
            <ArrowUpRight className="w-4 h-4 text-rose-600 dark:text-rose-400" />
          </div>
          <div className="text-xl font-bold font-mono-num text-rose-700 dark:text-rose-300 mt-1.5 privacy-mask">
            {formatPiasters(yearSummary.totalOutgoingPiasters)}
          </div>
          <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-1 font-mono-num">
            عمولات البنك: {formatPiasters(yearSummary.totalBankFeesPiasters)} · {yearSummary.outgoingCount} صادر
          </div>
        </div>

        <div className="bg-slate-900 dark:bg-slate-800 border border-slate-800 dark:border-slate-700 rounded-2xl p-4 text-white">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>المستحق للإرسال ({effectiveSelectedYear})</span>
            <CalendarDays className="w-4 h-4 text-amber-400" />
          </div>
          <div
            className={`text-xl font-extrabold font-mono-num mt-1.5 privacy-mask ${
              yearSummary.closingDuePiasters < 0 ? 'text-rose-300' : 'text-amber-300'
            }`}
          >
            {formatPiasters(yearSummary.closingDuePiasters)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            بعد خصم 3% والعمولات البنكية والصادر
          </div>
        </div>
      </div>

      {/* Quick Monthly / Yearly Performance Comparison (NO monthly profits displayed) */}
      {(() => {
        const activeComp = comparison[comparisonMode];
        const calcDelta = (curr: number, prev: number) => {
          const diff = curr - prev;
          if (prev === 0 && curr === 0) {
            return { diff, dir: 'flat' as const, badgeText: '0%' };
          }
          if (prev === 0 && curr > 0) {
            return { diff, dir: 'up' as const, badgeText: 'جديد' };
          }
          const pct = Math.round(((curr - prev) / prev) * 1000) / 10;
          const absPct = Math.abs(pct);
          const pctStr = Number.isInteger(absPct) ? `${absPct}%` : `${absPct.toFixed(1)}%`;
          if (diff > 0) return { diff, dir: 'up' as const, badgeText: `+${pctStr}` };
          if (diff < 0) return { diff, dir: 'down' as const, badgeText: `−${pctStr}` };
          return { diff: 0, dir: 'flat' as const, badgeText: '0%' };
        };

        const cards: {
          key: string;
          label: string;
          curr: number;
          prev: number;
          isCurrency: boolean;
          lowerIsBetter?: boolean;
          extraSubtext?: string;
        }[] = [
          {
            key: 'inc',
            label: 'الوارد الخارجي',
            curr: activeComp.current.incomingPiasters,
            prev: activeComp.prev.incomingPiasters,
            isCurrency: true,
          },
          {
            key: 'out',
            label: 'الصادر الخارجي',
            curr: activeComp.current.outgoingPiasters,
            prev: activeComp.prev.outgoingPiasters,
            isCurrency: true,
          },
          {
            key: 'fees',
            label: 'عمولات البنك',
            curr: activeComp.current.bankFeesPiasters,
            prev: activeComp.prev.bankFeesPiasters,
            isCurrency: true,
            lowerIsBetter: true,
          },
          {
            key: 'cnt',
            label: 'عدد العمليات',
            curr: activeComp.current.totalCount,
            prev: activeComp.prev.totalCount,
            isCurrency: false,
            extraSubtext: `وارد: ${activeComp.current.incomingCount} · صادر: ${activeComp.current.outgoingCount}`,
          },
        ];

        const formatDeltaVal = (diff: number, isCurrency: boolean) => {
          const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
          return isCurrency ? `${sign}${formatPiasters(Math.abs(diff))}` : `${sign}${Math.abs(diff)} عملية`;
        };

        const isFreshPeriod =
          activeComp.isCurrentPeriod &&
          activeComp.current.totalCount === 0 &&
          activeComp.prev.totalCount > 0;

        return (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>مقارنة الأداء السريعة</span>
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  مقارنة <strong>{activeComp.currentLabel}</strong> مقابل <strong>{activeComp.prevLabel}</strong>
                  {isFreshPeriod ? ' — بداية الفترة، تتحدث المؤشرات تلقائياً مع كل عملية معتمدة.' : ' (العمليات الخارجية فقط دون التحويلات الداخلية).'}
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => setComparisonMode('monthly')}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                    comparisonMode === 'monthly'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  شهرية
                </button>
                <button
                  type="button"
                  onClick={() => setComparisonMode('yearly')}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                    comparisonMode === 'yearly'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                  }`}
                >
                  سنوية
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {cards.map((c) => {
                const delta = calcDelta(c.curr, c.prev);
                const isPositiveTone =
                  delta.dir === 'flat'
                    ? 'flat'
                    : c.lowerIsBetter
                    ? delta.dir === 'down'
                      ? 'good'
                      : 'bad'
                    : delta.dir === 'up'
                    ? 'good'
                    : 'neutral';

                const badgeCls =
                  isPositiveTone === 'good'
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                    : isPositiveTone === 'bad'
                    ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                    : isPositiveTone === 'neutral'
                    ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800'
                    : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';

                const TrendIcon =
                  delta.dir === 'up' ? TrendingUp : delta.dir === 'down' ? TrendingDown : Minus;

                return (
                  <div
                    key={c.key}
                    className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                        {c.label}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold font-mono-num ${badgeCls}`}
                      >
                        <TrendIcon className="w-3 h-3" />
                        <span>{delta.badgeText}</span>
                      </span>
                    </div>

                    <div className="text-lg font-extrabold font-mono-num text-slate-900 dark:text-white privacy-mask">
                      {c.isCurrency ? formatPiasters(c.curr) : `${c.curr} عملية`}
                    </div>

                    <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70 flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-slate-500 dark:text-slate-400 font-mono-num privacy-mask">
                        {activeComp.prevLabel}: {c.isCurrency ? formatPiasters(c.prev) : `${c.prev}`}
                      </span>
                      <span className="font-mono-num font-bold text-slate-700 dark:text-slate-300 privacy-mask">
                        {formatDeltaVal(delta.diff, c.isCurrency)}
                      </span>
                    </div>

                    {c.extraSubtext && (
                      <div className="text-[10px] text-slate-400 font-mono-num">
                        {c.extraSubtext}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* Monthly Cards Grid */}
      {visibleMonths.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-sm text-slate-500">
          لا توجد حركات مسجلة في سنة {effectiveSelectedYear} ضمن التصفية المحددة.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {visibleMonths.map((m) => {
            const isCurrent = m.monthKey === currentMonthKey;
            const isFuture = m.monthKey > currentMonthKey;
            const hasCrossMonthIn = m.transferLegs.some((l) => l.direction === 'in' && l.isCrossMonth);
            const hasCrossMonthOut = m.transferLegs.some((l) => l.direction === 'out' && l.isCrossMonth);
            const cardStyle = isCurrent
              ? 'border-indigo-400 dark:border-indigo-500 ring-1 ring-indigo-200 dark:ring-indigo-900'
              : m.hasActivity
              ? 'border-slate-200 dark:border-slate-700 hover:border-indigo-300 dark:hover:border-indigo-600'
              : 'border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60';

            return (
              <button
                key={m.monthKey}
                type="button"
                onClick={() => {
                  setDetailMonthKey(m.monthKey);
                  setDetailTab('summary');
                }}
                className={`text-right bg-white dark:bg-slate-900 border rounded-2xl p-4 space-y-3 transition-all hover:shadow-sm cursor-pointer ${cardStyle}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                        {m.monthName}
                      </span>
                      <span className="text-[11px] font-mono-num text-slate-400">{m.year}</span>
                      {isCurrent && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200">
                          الحالي
                        </span>
                      )}
                      {isFuture && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                          قادم
                        </span>
                      )}
                    </div>
                    {(hasCrossMonthIn || hasCrossMonthOut) && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {hasCrossMonthIn && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                            مرحل من السابق
                          </span>
                        )}
                        {hasCrossMonthOut && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
                            مرحل للشهر التالي
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                    التفاصيل ←
                  </span>
                </div>

                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">مرحل من السابق</span>
                    <span className="font-mono-num font-semibold text-indigo-700 dark:text-indigo-300 privacy-mask">
                      {formatPiasters(m.openingCarryoverPiasters)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">الوارد الشهري</span>
                    <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400 privacy-mask">
                      {formatPiasters(m.incomingGrossPiasters)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">الصادر الشهري</span>
                    <span className="font-mono-num font-bold text-rose-700 dark:text-rose-400 privacy-mask">
                      {formatPiasters(m.outgoingPiasters)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">عمولات البنك</span>
                    <span className="font-mono-num font-semibold text-amber-700 dark:text-amber-400 privacy-mask">
                      {formatPiasters(m.totalBankFeesPiasters)}
                    </span>
                  </div>
                  {m.internalNetPiasters !== 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">تحويلات بين الخزن</span>
                      <span
                        className={`font-mono-num font-bold privacy-mask ${
                          m.internalNetPiasters > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {m.internalNetPiasters > 0 ? '+' : ''}
                        {formatPiasters(m.internalNetPiasters)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    المستحق للإرسال
                  </span>
                  <span
                    className={`text-sm font-extrabold font-mono-num privacy-mask ${
                      m.closingDueForSendingPiasters < 0
                        ? 'text-rose-700 dark:text-rose-400'
                        : 'text-slate-900 dark:text-white'
                    }`}
                  >
                    {formatPiasters(m.closingDueForSendingPiasters)}
                  </span>
                </div>

                <div className="text-[10px] text-slate-400 font-mono-num flex items-center justify-between">
                  <span>وارد: {m.incomingCount} · صادر: {m.outgoingCount}</span>
                  {m.transferLegs.length > 0 && <span>تحويلات: {m.transferLegs.length}</span>}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Overall Carryover Footer Bar */}
      {availableYears.length > 1 && (
        <div className="rounded-2xl bg-slate-900 dark:bg-slate-800 text-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs text-slate-300">
              صافي الرصيد المستحق للإرسال المرحّل تلقائياً عبر جميع السنوات ({selectedWalletName})
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              دون احتساب أي عمولات أو أرباح إضافية عند الترحيل من شهر لآخر أو بين الخزن.
            </div>
          </div>
          <div className="text-xl font-extrabold font-mono-num text-amber-300 privacy-mask">
            {formatPiasters(allMonthsCarryoverEnd)}
          </div>
        </div>
      )}

      {/* Month Detailed Breakdown Modal (NO MONTHLY PROFITS DISPLAYED) */}
      {activeDetailMonth && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
          onClick={() => setDetailMonthKey(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`تفاصيل شهر ${activeDetailMonth.monthName} ${activeDetailMonth.year}`}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-white dark:bg-slate-900 shrink-0">
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                  تفاصيل شهر {activeDetailMonth.monthName} {activeDetailMonth.year}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedWalletName} · إحصائيات تشغيلية وترحيل فقط (دون عرض الأرباح الشهرية)
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handlePrintMonthDetail(activeDetailMonth)}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDetailMonthKey(null)}
                  className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg cursor-pointer"
                  aria-label="إغلاق"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Sub-Tabs */}
            <div className="px-5 pt-3 pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto shrink-0 bg-slate-50/70 dark:bg-slate-900/80">
              {[
                { id: 'summary' as const, label: 'الملخص والمعادلة' },
                { id: 'transfers' as const, label: `الترحيل والتحويلات (${activeDetailMonth.transferLegs.length})` },
                { id: 'incoming' as const, label: `الوارد (${activeDetailMonth.incomingItems.length})` },
                { id: 'outgoing' as const, label: `الصادر (${activeDetailMonth.outgoingItems.length})` },
                { id: 'days' as const, label: `تفاصيل الأيام (${activeMonthAnalytics.days.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDetailTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                    detailTab === t.id
                      ? 'bg-indigo-600 text-white'
                      : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-5 overflow-y-auto space-y-5 text-xs sm:text-sm">
              {detailTab === 'summary' && (
                <>
                  {/* Top Summary Tiles */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/60 dark:bg-indigo-950/30 p-3">
                      <div className="text-[11px] text-indigo-800 dark:text-indigo-300">مرحل من الشهر السابق</div>
                      <div className="text-base font-extrabold font-mono-num text-indigo-900 dark:text-indigo-200 mt-0.5 privacy-mask">
                        {formatPiasters(activeDetailMonth.openingCarryoverPiasters)}
                      </div>
                      <div className="text-[10px] text-indigo-700/80 dark:text-indigo-300/80 mt-0.5">
                        {activeDetailMonth.monthKey > currentMonthKey
                          ? 'يبدأ الترحيل عند دخول الشهر'
                          : `من ${activeDetailMonth.prevMonthLabel}`}
                      </div>
                    </div>
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/30 p-3">
                      <div className="text-[11px] text-emerald-800 dark:text-emerald-300">الوارد الشهري</div>
                      <div className="text-base font-extrabold font-mono-num text-emerald-800 dark:text-emerald-300 mt-0.5 privacy-mask">
                        {formatPiasters(activeDetailMonth.incomingGrossPiasters)}
                      </div>
                      <div className="text-[10px] text-emerald-700/80 mt-0.5 font-mono-num">
                        {activeDetailMonth.incomingCount} عملية
                      </div>
                    </div>
                    <div className="rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/30 p-3">
                      <div className="text-[11px] text-rose-800 dark:text-rose-300">الصادر الشهري</div>
                      <div className="text-base font-extrabold font-mono-num text-rose-800 dark:text-rose-300 mt-0.5 privacy-mask">
                        {formatPiasters(activeDetailMonth.outgoingPiasters)}
                      </div>
                      <div className="text-[10px] text-rose-700/80 mt-0.5 font-mono-num">
                        {activeDetailMonth.outgoingCount} عملية
                      </div>
                    </div>
                    <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/60 dark:bg-amber-950/30 p-3">
                      <div className="text-[11px] text-amber-800 dark:text-amber-300">عمولات البنك الشهرية</div>
                      <div className="text-base font-extrabold font-mono-num text-amber-800 dark:text-amber-300 mt-0.5 privacy-mask">
                        {formatPiasters(activeDetailMonth.totalBankFeesPiasters)}
                      </div>
                      <div className="text-[10px] text-amber-700/80 mt-0.5">
                        واردة + صادرة
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3">
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">تحويلات بين الخزن (صافي)</div>
                      <div className="text-base font-extrabold font-mono-num text-slate-900 dark:text-white mt-0.5 privacy-mask">
                        {activeDetailMonth.internalNetPiasters > 0 ? '+' : ''}
                        {formatPiasters(activeDetailMonth.internalNetPiasters)}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                        بدون عمولة 3%
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-900 bg-slate-900 dark:bg-indigo-700 p-3 text-white flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] text-slate-300">المستحق للإرسال</div>
                        <div className="text-base font-extrabold font-mono-num text-amber-300 mt-0.5 privacy-mask">
                          {formatPiasters(activeDetailMonth.closingDueForSendingPiasters)}
                        </div>
                        <div className="text-[10px] text-slate-300/90 mt-0.5">
                          {activeDetailMonth.monthKey > currentMonthKey
                            ? 'شهر قادم — لم يبدأ بعد'
                            : activeDetailMonth.monthKey === currentMonthKey
                            ? `يرحّل إلى ${activeDetailMonth.nextMonthLabel} عند دخوله`
                            : `يرحّل تلقائياً إلى ${activeDetailMonth.nextMonthLabel}`}
                        </div>
                      </div>
                      <CopyButton
                        value={formatPiasters(activeDetailMonth.closingDueForSendingPiasters, false)}
                        title="نسخ المستحق للإرسال"
                        className="text-slate-300 hover:text-white hover:bg-white/10"
                      />
                    </div>
                  </div>

                  {/* Step-by-step arithmetic equation (NO monthly profits displayed!) */}
                  <div className="rounded-2xl border-2 border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 p-4 space-y-2.5 text-xs sm:text-sm">
                    <div className="font-extrabold text-slate-900 dark:text-white pb-2 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                      <span>المعادلة التشغيلية للشهر</span>
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        الترحيل لا يخصم أي 3% جديدة
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-700 dark:text-slate-200">
                        مرحل من الشهر السابق ({activeDetailMonth.prevMonthLabel})
                      </span>
                      <span className="font-mono-num font-bold text-indigo-700 dark:text-indigo-300 privacy-mask">
                        {formatPiasters(activeDetailMonth.openingCarryoverPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-700 dark:text-slate-200">+ الوارد الشهري الجديد</span>
                      <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400 privacy-mask">
                        + {formatPiasters(activeDetailMonth.incomingGrossPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-700 dark:text-slate-200">
                        − خصم 3% الأساسي (على الوارد الجديد فقط)
                      </span>
                      <span className="font-mono-num font-bold text-slate-700 dark:text-slate-300 privacy-mask">
                        − {formatPiasters(activeDetailMonth.commission3PctPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-700 dark:text-slate-200">− عمولات البنك الشهرية</span>
                      <span className="font-mono-num font-bold text-amber-700 dark:text-amber-400 privacy-mask">
                        − {formatPiasters(activeDetailMonth.totalBankFeesPiasters)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-slate-700 dark:text-slate-200">− الصادر الشهري</span>
                      <span className="font-mono-num font-bold text-rose-700 dark:text-rose-400 privacy-mask">
                        − {formatPiasters(activeDetailMonth.outgoingPiasters)}
                      </span>
                    </div>
                    {(activeDetailMonth.internalInPiasters !== 0 || activeDetailMonth.internalOutPiasters !== 0) && (
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-slate-700 dark:text-slate-200">
                          ± صافي التحويلات الداخلية والترحيل بين الخزن
                        </span>
                        <span className="font-mono-num font-bold text-indigo-700 dark:text-indigo-300 privacy-mask">
                          {activeDetailMonth.internalNetPiasters >= 0 ? '+ ' : '− '}
                          {formatPiasters(Math.abs(activeDetailMonth.internalNetPiasters))}
                        </span>
                      </div>
                    )}
                    {activeDetailMonth.adjustmentsPiasters !== 0 && (
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-slate-700 dark:text-slate-200">± تسويات مطابقة معتمدة</span>
                        <span className="font-mono-num font-bold text-slate-700 dark:text-slate-300 privacy-mask">
                          {activeDetailMonth.adjustmentsPiasters >= 0 ? '+ ' : '− '}
                          {formatPiasters(Math.abs(activeDetailMonth.adjustmentsPiasters))}
                        </span>
                      </div>
                    )}
                    <div className="pt-2.5 mt-1 border-t-2 border-slate-900 dark:border-slate-500 flex items-center justify-between gap-3">
                      <span className="font-extrabold text-slate-900 dark:text-white">
                        {activeDetailMonth.monthKey > currentMonthKey
                          ? '= المستحق للإرسال (شهر قادم — لم يبدأ بعد)'
                          : activeDetailMonth.monthKey === currentMonthKey
                          ? `= المستحق للإرسال (يرحّل إلى ${activeDetailMonth.nextMonthLabel} عند دخوله)`
                          : `= المستحق للإرسال (مرحل تلقائياً إلى ${activeDetailMonth.nextMonthLabel})`}
                      </span>
                      <span className="text-lg font-extrabold font-mono-num text-slate-900 dark:text-amber-300 privacy-mask">
                        {formatPiasters(activeDetailMonth.closingDueForSendingPiasters)}
                      </span>
                    </div>
                  </div>

                  {/* Highlighted Transfer / Rollover pairs if any */}
                  {activeDetailMonth.transferLegs.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="font-bold text-slate-900 dark:text-white text-xs flex items-center gap-1.5">
                        <ArrowLeftRight className="w-4 h-4 text-indigo-600" />
                        <span>التحويلات الداخلية والترحيل بين الخزن في هذا الشهر</span>
                      </h4>
                      <div className="space-y-2">
                        {activeDetailMonth.transferLegs.map((tr, idx) => (
                          <div
                            key={`${tr.refCode}_${tr.direction}_${idx}`}
                            className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2 ${
                              tr.direction === 'in'
                                ? 'bg-emerald-50/70 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800'
                                : 'bg-amber-50/70 border-amber-200 dark:bg-amber-950/30 dark:border-amber-800'
                            }`}
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="font-bold text-slate-900 dark:text-white text-xs">
                                {tr.label}
                              </div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-300 font-mono-num">
                                {tr.refCode} · {tr.fromEndpoint || tr.fromWalletName} ← {tr.toEndpoint || tr.toWalletName} · بدون عمولة 3%
                              </div>
                              {tr.notes && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">{tr.notes}</div>
                              )}
                            </div>
                            <span
                              className={`font-mono-num font-extrabold text-sm privacy-mask ${
                                tr.direction === 'in'
                                  ? 'text-emerald-700 dark:text-emerald-300'
                                  : 'text-rose-700 dark:text-rose-300'
                              }`}
                            >
                              {tr.direction === 'in' ? '+' : '−'} {formatPiasters(tr.amountPiasters)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Per-Wallet Breakdown for the Month */}
                  {selectedWalletId === 'all' && activeMonthAnalytics.byWallet.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="font-bold text-slate-900 dark:text-white text-xs">
                        توزيع الحركة حسب الخزنة ({activeMonthAnalytics.byWallet.length})
                      </h4>
                      <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl">
                        <table className="w-full text-xs text-right">
                          <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                            <tr>
                              <th className="px-3 py-2 font-bold">الخزنة</th>
                              <th className="px-3 py-2 font-bold">الوارد</th>
                              <th className="px-3 py-2 font-bold">الصادر</th>
                              <th className="px-3 py-2 font-bold">عمولات البنك</th>
                              <th className="px-3 py-2 font-bold">صافي حركة الشهر</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {activeMonthAnalytics.byWallet.map((w) => (
                              <tr key={w.key} className="bg-white dark:bg-slate-900">
                                <td className="px-3 py-2 font-semibold text-slate-800 dark:text-slate-200">{w.name}</td>
                                <td className="px-3 py-2 font-mono-num text-emerald-700 dark:text-emerald-400 privacy-mask">{formatPiasters(w.inc)}</td>
                                <td className="px-3 py-2 font-mono-num text-rose-700 dark:text-rose-400 privacy-mask">{formatPiasters(w.out)}</td>
                                <td className="px-3 py-2 font-mono-num text-amber-700 dark:text-amber-400 privacy-mask">{formatPiasters(w.fees)}</td>
                                <td className="px-3 py-2 font-mono-num font-bold text-slate-900 dark:text-white privacy-mask">{formatPiasters(w.net)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}

              {detailTab === 'transfers' && (
                <div className="space-y-3">
                  {canInternalTransfer && onOpenInternalTransfer && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setDetailMonthKey(null);
                          onOpenInternalTransfer();
                        }}
                        className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>إضافة تحويل / ترحيل بين الخزن</span>
                      </button>
                    </div>
                  )}
                  {activeDetailMonth.transferLegs.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-6 text-center text-slate-500 text-xs">
                      لا توجد تحويلات داخلية أو ترحيل يدوي بين الخزن في هذا الشهر.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {activeDetailMonth.transferLegs.map((tr, idx) => (
                        <div
                          key={`${tr.refCode}_${tr.direction}_${idx}`}
                          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 p-3.5 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                  tr.direction === 'in'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                }`}
                              >
                                {tr.direction === 'in' ? 'مرحل / وارد للخزنة' : 'مرحل / صادر من الخزنة'}
                              </span>
                              <span className="font-mono-num text-[11px] text-slate-500">{tr.refCode}</span>
                            </div>
                            <div className="font-bold text-slate-900 dark:text-white text-xs sm:text-sm">
                              {tr.label}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                              من: {tr.fromEndpoint || tr.fromWalletName} ({tr.fromDate}) · إلى: {tr.toEndpoint || tr.toWalletName} ({tr.toDate})
                            </div>
                            {tr.notes && <div className="text-[11px] text-slate-600 dark:text-slate-300">{tr.notes}</div>}
                          </div>
                          <div className="text-left">
                            <div
                              className={`font-mono-num font-extrabold text-sm privacy-mask ${
                                tr.direction === 'in'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {tr.direction === 'in' ? '+' : '−'} {formatPiasters(tr.amountPiasters)}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              عمولة 3%: 0 ج.م · بنك: {formatPiasters(tr.bankFeePiasters)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {detailTab === 'incoming' && (
                <div className="space-y-2">
                  {activeDetailMonth.incomingItems.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-6 text-center text-slate-500 text-xs">
                      لا توجد عمليات وارد معتمدة في هذا الشهر.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                      {modalInPaging.pagedItems.map((t) => (
                        <div
                          key={t.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white dark:bg-slate-900"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {t.channel === 'vodafone_cash' || t.channel === 'instapay' ? (
                              <ChannelBrandIcon channel={t.channel} size="sm" />
                            ) : (
                              <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                                <Wallet className="w-3.5 h-3.5" />
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 dark:text-white truncate text-xs">
                                {t.txCode} — {t.senderName || '—'}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                                {t.txDateCairo} · {walletsById.get(t.walletId)?.name || t.walletName} · {CHANNEL_LABELS[t.channel]}
                              </div>
                            </div>
                          </div>
                          <div className="text-left shrink-0">
                            <div className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400 text-xs sm:text-sm privacy-mask">
                              {formatPiasters(t.amountPiasters)}
                            </div>
                            {Number(t.bankFeePiasters || 0) > 0 && (
                              <div className="text-[10px] font-mono-num text-amber-700 dark:text-amber-400">
                                بنك: {formatPiasters(Number(t.bankFeePiasters || 0))}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                      <PaginationBar
                        currentPage={modalInPaging.page}
                        totalItems={modalInPaging.totalItems}
                        pageSize={modalInPaging.pageSize}
                        onPageChange={modalInPaging.setPage}
                        onPageSizeChange={modalInPaging.setPageSize}
                        itemLabel="عملية وارد"
                        compact
                      />
                    </div>
                  )}
                </div>
              )}

              {detailTab === 'outgoing' && (
                <div className="space-y-2">
                  {activeDetailMonth.outgoingItems.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-6 text-center text-slate-500 text-xs">
                      لا توجد عمليات صادر معتمدة في هذا الشهر.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                      {modalOutPaging.pagedItems.map((t) => (
                        <div
                          key={t.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-white dark:bg-slate-900"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {t.channel === 'vodafone_cash' || t.channel === 'instapay' ? (
                              <ChannelBrandIcon channel={t.channel} size="sm" />
                            ) : (
                              <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
                                <Wallet className="w-3.5 h-3.5" />
                              </span>
                            )}
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 dark:text-white truncate text-xs">
                                {t.txCode} — {t.recipientName || '—'}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                                {t.txDateCairo} · {walletsById.get(t.walletId)?.name || t.walletName} · {CHANNEL_LABELS[t.channel]}
                              </div>
                            </div>
                          </div>
                          <div className="text-left shrink-0">
                            <div className="font-mono-num font-bold text-rose-700 dark:text-rose-400 text-xs sm:text-sm privacy-mask">
                              {formatPiasters(t.amountPiasters)}
                            </div>
                            {Number(t.bankFeePiasters || 0) > 0 && (
                              <div className="text-[10px] font-mono-num text-amber-700 dark:text-amber-400">
                                بنك: {formatPiasters(Number(t.bankFeePiasters || 0))}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                      <PaginationBar
                        currentPage={modalOutPaging.page}
                        totalItems={modalOutPaging.totalItems}
                        pageSize={modalOutPaging.pageSize}
                        onPageChange={modalOutPaging.setPage}
                        onPageSizeChange={modalOutPaging.setPageSize}
                        itemLabel="عملية صادر"
                        compact
                      />
                    </div>
                  )}
                </div>
              )}

              {detailTab === 'days' && (
                <div className="space-y-2">
                  {activeMonthAnalytics.days.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-6 text-center text-slate-500 text-xs">
                      لا توجد حركة يومية خارجية مسجلة في هذا الشهر.
                    </div>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 dark:border-slate-700 rounded-xl">
                      <table className="w-full text-xs text-right">
                        <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                          <tr>
                            <th className="px-3 py-2 font-bold">التاريخ</th>
                            <th className="px-3 py-2 font-bold">الوارد</th>
                            <th className="px-3 py-2 font-bold">الصادر</th>
                            <th className="px-3 py-2 font-bold">عمولات البنك</th>
                            <th className="px-3 py-2 font-bold">صافي اليوم</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {modalDaysPaging.pagedItems.map((d) => (
                            <tr key={d.date} className="bg-white dark:bg-slate-900">
                              <td className="px-3 py-2 font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                                {d.date}
                              </td>
                              <td className="px-3 py-2 font-mono-num text-emerald-700 dark:text-emerald-400 privacy-mask">
                                {formatPiasters(d.inc)}
                              </td>
                              <td className="px-3 py-2 font-mono-num text-rose-700 dark:text-rose-400 privacy-mask">
                                {formatPiasters(d.out)}
                              </td>
                              <td className="px-3 py-2 font-mono-num text-amber-700 dark:text-amber-400 privacy-mask">
                                {formatPiasters(d.fees)}
                              </td>
                              <td
                                className={`px-3 py-2 font-mono-num font-bold privacy-mask ${
                                  d.net < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-slate-900 dark:text-white'
                                }`}
                              >
                                {formatPiasters(d.net)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <PaginationBar
                        currentPage={modalDaysPaging.page}
                        totalItems={modalDaysPaging.totalItems}
                        pageSize={modalDaysPaging.pageSize}
                        onPageChange={modalDaysPaging.setPage}
                        onPageSizeChange={modalDaysPaging.setPageSize}
                        itemLabel="يوم"
                        compact
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
