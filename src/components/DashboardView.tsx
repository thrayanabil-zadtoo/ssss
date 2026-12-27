import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  Banknote,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  Coins,
  Copy,
  DatabaseBackup,
  Eye,
  EyeOff,
  Gauge,
  Landmark,
  Lock,
  MessageCircle,
  PiggyBank,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import type { PrintableReportData } from '../lib/exportUtils.ts';
import {
  DASHBOARD_SECTIONS_DEFAULT,
  dismissBackupReminderForDate,
  getLastExternalBackupDownloadMs,
  isBackupReminderDismissedForDate,
  loadDashboardLayout,
  saveDashboardLayout,
  type DashboardLayoutPrefs,
  type DashboardSectionId,
} from '../lib/uiPreferences.ts';
import {
  CHANNEL_LIMIT_RULES,
  computeDirectionLimitReport,
  computeWalletNumberNetBalances,
  type LimitDirection,
} from '../shared/limits.ts';
import { formatPercentFromThousandths, formatPiasters, getCairoNow } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  CHANNEL_LABELS,
  SAVINGS_AUTO_SCHEDULE_LABELS,
  SAVINGS_CATEGORY_LABELS,
  type AuthUser,
  type DashboardSummary,
  type IncomingTransaction,
  type OutgoingTransaction,
  type SavingsBox,
  type SavingsMovement,
  type WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';
import { CopyButton } from './CopyButton.tsx';
import { DashboardTrendChart } from './DashboardTrendChart.tsx';

export type NavTarget =
  | { page: 'dashboard' }
  | { page: 'incoming'; statusFilter?: 'all' | 'approved' | 'pending' }
  | { page: 'outgoing'; statusFilter?: 'all' | 'approved' | 'pending' }
  | { page: 'profits'; tab?: 'ledger' | 'collections' | 'bank_fees' }
  | { page: 'monthly_profits' }
  | { page: 'monthly_stats' }
  | { page: 'savings' }
  | { page: 'wallets'; selectedWalletId?: number }
  | { page: 'wallets_banks' }
  | { page: 'frozen_funds' }
  | { page: 'frozen_stats' }
  | { page: 'limits'; direction?: 'send' | 'receive' }
  | { page: 'reconciliation' }
  | { page: 'reports' }
  | { page: 'magdy_statement' }
  | { page: 'notebook' }
  | { page: 'supervisors' }
  | { page: 'audit' }
  | { page: 'settings' };

interface DashboardViewProps {
  user: AuthUser;
  summary: DashboardSummary;
  canViewProfitTotals: boolean;
  wallets: WalletRecord[];
  incoming?: IncomingTransaction[];
  outgoing?: OutgoingTransaction[];
  savingsBoxes?: SavingsBox[];
  savingsMovements?: SavingsMovement[];
  onNavigate: (target: NavTarget) => void;
  onPrintReport?: (report: PrintableReportData) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  summary,
  canViewProfitTotals,
  wallets,
  incoming = [],
  outgoing = [],
  savingsBoxes = [],
  savingsMovements = [],
  onNavigate,
  onPrintReport,
}) => {
  const canViewIncoming = userHasPermission(user, 'view.incoming');
  const canViewOutgoing = userHasPermission(user, 'view.outgoing');
  const canViewProfits = userHasPermission(user, 'view.profits');
  const canViewWallets = userHasPermission(user, 'view.wallets');
  const canManageWallets = userHasPermission(user, 'fin.wallets.manage');
  const canViewReconciliation =
    userHasPermission(user, 'view.reconciliation') ||
    userHasPermission(user, 'fin.reversal.create') ||
    userHasPermission(user, 'fin.adjustment.approve');
  const showProfitsSection = canViewProfits && canViewProfitTotals;
  const canViewSavings =
    user.isSuperAdmin ||
    Boolean(user.isBranchOwner) ||
    userHasPermission(user, 'view.profits') ||
    userHasPermission(user, 'view.dashboard') ||
    userHasPermission(user, 'view.wallets');

  const todayCairo = getCairoNow().cairoDate;
  const currentMonthKey = todayCairo.slice(0, 7);
  const [closeDate, setCloseDate] = useState<string>(todayCairo);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const [dashLayout, setDashLayout] = useState<DashboardLayoutPrefs>(() => loadDashboardLayout(user.id));
  const [showCustomizeModal, setShowCustomizeModal] = useState(false);
  const [backupReminderDismissed, setBackupReminderDismissed] = useState(() =>
    isBackupReminderDismissedForDate(user.workspaceId, todayCairo)
  );

  const updateDashLayout = (next: DashboardLayoutPrefs) => {
    setDashLayout(next);
    saveDashboardLayout(next, user.id);
  };

  const toggleSectionVisibility = (id: DashboardSectionId) => {
    const isHidden = dashLayout.hidden.includes(id);
    const nextHidden = isHidden
      ? dashLayout.hidden.filter((x) => x !== id)
      : [...dashLayout.hidden, id];
    updateDashLayout({ ...dashLayout, hidden: nextHidden });
  };

  const moveSectionOrder = (id: DashboardSectionId, dir: -1 | 1) => {
    const idx = dashLayout.order.indexOf(id);
    if (idx === -1) return;
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= dashLayout.order.length) return;
    const nextOrder = [...dashLayout.order];
    const tmp = nextOrder[idx];
    nextOrder[idx] = nextOrder[targetIdx];
    nextOrder[targetIdx] = tmp;
    updateDashLayout({ ...dashLayout, order: nextOrder });
  };

  const isMainSuperAdmin = user.isSuperAdmin && user.accountScope === 'shared_main';
  const lastExtBackupMs = isMainSuperAdmin ? getLastExternalBackupDownloadMs(user.workspaceId) : null;
  const daysSinceExtBackup = lastExtBackupMs
    ? Math.floor((Date.now() - lastExtBackupMs) / (1000 * 60 * 60 * 24))
    : null;
  const showWeeklyBackupReminder =
    isMainSuperAdmin &&
    !backupReminderDismissed &&
    (lastExtBackupMs === null || (daysSinceExtBackup !== null && daysSinceExtBackup >= 7));

  const storageKey = `tahweelat_dash_expanded_${user.workspaceId}_${user.username}`;
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  });

  const updateExpanded = (updater: (prev: Record<string, boolean>) => Record<string, boolean>) => {
    setExpandedCards((prev) => {
      const next = updater(prev);
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const toggleCard = (id: string) => {
    updateExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const savingsStats = useMemo(() => {
    const perBox = new Map<
      number,
      {
        balance: number;
        appBalance: number;
        cashBalance: number;
        monthDeposits: number;
        monthAppDeposits: number;
        deductedFromProfit: number;
        movementCount: number;
      }
    >();
    for (const b of savingsBoxes) {
      perBox.set(b.id, {
        balance: 0,
        appBalance: 0,
        cashBalance: 0,
        monthDeposits: 0,
        monthAppDeposits: 0,
        deductedFromProfit: 0,
        movementCount: 0,
      });
    }
    let totalBalance = 0;
    let totalAppBalance = 0;
    let totalCashBalance = 0;
    let totalMonthDeposits = 0;
    let totalMonthAppDeposits = 0;
    let totalDeductedFromProfit = 0;

    for (const m of savingsMovements) {
      let entry = perBox.get(m.boxId);
      if (!entry) {
        entry = {
          balance: 0,
          appBalance: 0,
          cashBalance: 0,
          monthDeposits: 0,
          monthAppDeposits: 0,
          deductedFromProfit: 0,
          movementCount: 0,
        };
        perBox.set(m.boxId, entry);
      }
      const signed = m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters;
      const isCashBucket = m.sourceType === 'cash' && !m.deductFromProfit;
      const monthKey = (m.movementDateCairo || '').slice(0, 7);
      entry.balance += signed;
      entry.movementCount += 1;
      totalBalance += signed;
      if (isCashBucket) {
        entry.cashBalance += signed;
        totalCashBalance += signed;
      } else {
        entry.appBalance += signed;
        totalAppBalance += signed;
      }
      if (m.type === 'deposit' && monthKey === currentMonthKey) {
        entry.monthDeposits += m.amountPiasters;
        totalMonthDeposits += m.amountPiasters;
        if (!isCashBucket) {
          entry.monthAppDeposits += m.amountPiasters;
          totalMonthAppDeposits += m.amountPiasters;
        }
      }
      if (m.deductFromProfit) {
        entry.deductedFromProfit += signed;
        totalDeductedFromProfit += signed;
      }
    }

    const activeBoxes = savingsBoxes.filter((b) => b.isActive);
    const displayedBoxes = activeBoxes.length > 0 ? activeBoxes : savingsBoxes;

    const findMatch = (keywords: string[], excludeIds: Set<number>) =>
      displayedBoxes.find((b) => !excludeIds.has(b.id) && keywords.some((k) => b.name.includes(k))) ||
      savingsBoxes.find((b) => !excludeIds.has(b.id) && keywords.some((k) => b.name.includes(k)));
    const usedIds = new Set<number>();
    const quickBoxes: typeof savingsBoxes = [];
    const thuraya = findMatch(['ثريا', 'ثري'], usedIds);
    if (thuraya) {
      usedIds.add(thuraya.id);
      quickBoxes.push(thuraya);
    }
    const nabil = findMatch(['نبيل'], usedIds);
    if (nabil) {
      usedIds.add(nabil.id);
      quickBoxes.push(nabil);
    }
    for (const b of displayedBoxes) {
      if (quickBoxes.length >= 2) break;
      if (!usedIds.has(b.id)) {
        usedIds.add(b.id);
        quickBoxes.push(b);
      }
    }

    return {
      perBox,
      activeBoxes,
      displayedBoxes,
      quickBoxes,
      totalBalance,
      totalAppBalance,
      totalCashBalance,
      totalMonthDeposits,
      totalMonthAppDeposits,
      totalDeductedFromProfit,
    };
  }, [savingsBoxes, savingsMovements, currentMonthKey]);

  const canViewLimits = canViewIncoming || canViewOutgoing;
  const walletNumberBalances = useMemo(
    () =>
      canViewLimits
        ? computeWalletNumberNetBalances({ incoming, outgoing, wallets })
        : [],
    [canViewLimits, incoming, outgoing, wallets]
  );

  const totalNumberNetRemaining = useMemo(
    () =>
      walletNumberBalances.reduce(
        (acc, b) =>
          acc +
          (canViewProfitTotals
            ? b.netRemainingPiasters
            : b.totalIncomingPiasters -
              b.totalOutgoingPiasters -
              b.totalIncomingBankFeesPiasters -
              b.totalOutgoingBankFeesFromBalancePiasters -
              b.totalOutgoingBankFeesFromProfitPiasters),
        0
      ),
    [walletNumberBalances, canViewProfitTotals]
  );

  const smartLimitAlerts = useMemo(() => {
    if (!canViewLimits) return [];
    const alerts: {
      key: string;
      direction: LimitDirection;
      channel: 'vodafone_cash' | 'instapay';
      walletNumberDisplay: string;
      status: 'warning' | 'exceeded';
      maxPct: number;
      dailyPct: number | null;
      monthlyPct: number | null;
      alternativeNumber: string | null;
      alternativeDailyRem: number | null;
    }[] = [];

    const canMagdy = userHasPermission(user, 'view.magdy_statement');
    const checkDir = (dir: LimitDirection) => {
      if (dir === 'send' && !canViewOutgoing && !canMagdy) return;
      if (dir === 'receive' && !canViewIncoming && !canMagdy) return;
      const report = computeDirectionLimitReport({
        direction: dir,
        incoming,
        outgoing,
        wallets,
        targetDateCairo: todayCairo,
      });
      for (const w of report.wallets) {
        if (w.status !== 'warning' && w.status !== 'exceeded') continue;
        const candidates = report.wallets
          .filter(
            (other) =>
              other.channel === w.channel &&
              other.key !== w.key &&
              other.status !== 'exceeded' &&
              !other.isUnlimited
          )
          .sort(
            (a, b) =>
              Math.max(a.dailyPercent ?? 0, a.monthlyPercent ?? 0) -
              Math.max(b.dailyPercent ?? 0, b.monthlyPercent ?? 0)
          );
        const bestAlt = candidates[0] ?? null;
        alerts.push({
          key: `${dir}-${w.key}`,
          direction: dir,
          channel: w.channel,
          walletNumberDisplay: w.walletNumberDisplay,
          status: w.status,
          maxPct: Math.max(w.dailyPercent ?? 0, w.monthlyPercent ?? 0),
          dailyPct: w.dailyPercent,
          monthlyPct: w.monthlyPercent,
          alternativeNumber: bestAlt?.walletNumberDisplay ?? null,
          alternativeDailyRem: bestAlt?.dailyRemainingPiasters ?? null,
        });
      }
    };

    checkDir('send');
    checkDir('receive');
    return alerts;
  }, [user, canViewLimits, canViewIncoming, canViewOutgoing, incoming, outgoing, wallets, todayCairo]);

  const dailyCloseData = useMemo(() => {
    const targetDay = (closeDate || todayCairo).slice(0, 10);
    const incDay = incoming.filter((t) => t.status === 'approved' && (t.txDateCairo || '').slice(0, 10) === targetDay);
    const outDay = outgoing.filter((t) => t.status === 'approved' && (t.txDateCairo || '').slice(0, 10) === targetDay);
    const incDayIds = new Set(incDay.map((t) => t.id));

    const savOnDate = savingsMovements.filter(
      (m) => (m.movementDateCairo || '').slice(0, 10) === targetDay && !(m.sourceType === 'cash' && !m.deductFromProfit)
    );
    const isBulkOrPriorSavings = (m: SavingsMovement) =>
      m.entryKind === 'retroactive' ||
      Boolean(m.autoKey && (m.autoKey.startsWith('retro:') || m.autoKey.startsWith('weekly:'))) ||
      (m.linkedIncomingTxId != null && !incDayIds.has(m.linkedIncomingTxId));

    const savDay = savOnDate.filter((m) => !isBulkOrPriorSavings(m));
    const excludedBulkSavings = savOnDate
      .filter((m) => isBulkOrPriorSavings(m) && m.type === 'deposit')
      .reduce((a, m) => a + m.amountPiasters, 0);

    const totalIncoming = incDay.reduce((a, b) => a + b.amountPiasters, 0);
    const totalIncomingProfit = incDay.reduce((a, b) => a + b.profitPiasters, 0);
    const totalIncomingBankFees = incDay.reduce((a, b) => a + Number(b.bankFeePiasters || 0), 0);
    const totalOutgoing = outDay.reduce((a, b) => a + b.amountPiasters, 0);
    const totalOutgoingBankFees = outDay.reduce((a, b) => a + Number(b.bankFeePiasters || 0), 0);

    // Unified policy: bank fees deduct from the main incoming balance, never from earned profit.
    const dailyNetProfit = totalIncomingProfit;

    const totalSavingsDeductedFromProfit = savDay
      .filter((m) => Boolean(m.deductFromProfit))
      .reduce((a, m) => a + (m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters), 0);
    const dailyProfitAfterDailySavings = dailyNetProfit - totalSavingsDeductedFromProfit;

    const totalSavingsAdded = savDay
      .filter((m) => m.type === 'deposit')
      .reduce((a, m) => a + m.amountPiasters, 0);
    const totalSavingsWithdrawn = savDay
      .filter((m) => m.type === 'withdrawal')
      .reduce((a, m) => a + m.amountPiasters, 0);

    const incCount = incDay.filter((t) => t.entryKind === 'normal').length;
    const outCount = outDay.filter((t) => t.entryKind === 'normal').length;

    const lines = [
      `📊 ملخص إقفال يوم: ${targetDay}`,
      `━━━━━━━━━━━━━━`,
      ...(canViewIncoming ? [`📥 الوارد (${incCount} عملية): ${formatPiasters(totalIncoming)}`] : []),
      ...(canViewOutgoing ? [`📤 الصادر (${outCount} عملية): ${formatPiasters(totalOutgoing)}`] : []),
      `🏦 عمولات البنك (من الأساسي): ${formatPiasters(totalIncomingBankFees + totalOutgoingBankFees)}`,
      ...(showProfitsSection
        ? [
            `💰 ربح اليوم (من الوارد): ${formatPiasters(dailyNetProfit)}`,
            ...(totalSavingsDeductedFromProfit !== 0
              ? [`  (بعد توفير اليوم ${formatPiasters(totalSavingsDeductedFromProfit)}: ${formatPiasters(dailyProfitAfterDailySavings)})`]
              : []),
          ]
        : []),
      ...(canViewSavings
        ? [
            `🐷 المضاف للتوفير اليوم: ${formatPiasters(totalSavingsAdded)}${
              totalSavingsWithdrawn > 0 ? ` (سحب: ${formatPiasters(totalSavingsWithdrawn)})` : ''
            }`,
          ]
        : []),
      ...(canViewLimits && walletNumberBalances.length > 0
        ? [
            `━━━━━━━━━━━━━━`,
            `الرصيد الفعلي المتبقي لكل رقم:`,
            ...walletNumberBalances.map((b) => {
              const rem = canViewProfitTotals
                ? b.netRemainingPiasters
                : b.totalIncomingPiasters -
                  b.totalOutgoingPiasters -
                  b.totalIncomingBankFeesPiasters -
                  b.totalOutgoingBankFeesFromBalancePiasters;
              return `• ${b.walletNumberDisplay} (${CHANNEL_LIMIT_RULES[b.channel].shortLabel}): ${formatPiasters(rem)}`;
            }),
          ]
        : []),
    ];

    const text = lines.join('\n');
    return {
      targetDay,
      incCount,
      outCount,
      totalIncoming,
      totalOutgoing,
      totalBankFees: totalIncomingBankFees + totalOutgoingBankFees,
      totalSavingsDeductedFromProfit,
      netProfitAfterBankFees: dailyNetProfit,
      dailyProfitAfterDailySavings,
      totalSavingsAdded,
      totalSavingsWithdrawn,
      excludedBulkSavings,
      text,
    };
  }, [
    closeDate,
    todayCairo,
    incoming,
    outgoing,
    savingsMovements,
    canViewIncoming,
    canViewOutgoing,
    showProfitsSection,
    canViewSavings,
    canViewLimits,
    canViewProfitTotals,
    walletNumberBalances,
  ]);

  const handleCopyCloseSummary = async () => {
    try {
      await navigator.clipboard.writeText(dailyCloseData.text);
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2200);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };
  const handlePrintDailyClose = () => {
    if (!onPrintReport) return;
    const summaryPairs: { label: string; value: string }[] = [];
    if (canViewIncoming) {
      summaryPairs.push({
        label: `إجمالي الوارد (${dailyCloseData.incCount} عملية)`,
        value: formatPiasters(dailyCloseData.totalIncoming),
      });
    }
    if (canViewOutgoing) {
      summaryPairs.push({
        label: `إجمالي الصادر (${dailyCloseData.outCount} عملية)`,
        value: formatPiasters(dailyCloseData.totalOutgoing),
      });
    }
    summaryPairs.push({
      label: 'عمولات البنك اليوم',
      value: formatPiasters(dailyCloseData.totalBankFees),
    });
    if (showProfitsSection) {
      summaryPairs.push({
        label: 'ربح اليوم (من الوارد)',
        value: formatPiasters(dailyCloseData.netProfitAfterBankFees),
      });
    }
    if (canViewSavings) {
      summaryPairs.push({
        label: 'المضاف للتوفير اليوم',
        value: formatPiasters(dailyCloseData.totalSavingsAdded),
      });
    }

    const rows: (string | number)[][] = walletNumberBalances.map((b) => {
      const rem = canViewProfitTotals
        ? b.netRemainingPiasters
        : b.totalIncomingPiasters -
          b.totalOutgoingPiasters -
          b.totalIncomingBankFeesPiasters -
          b.totalOutgoingBankFeesFromBalancePiasters;
      return [
        b.walletNumberDisplay,
        CHANNEL_LIMIT_RULES[b.channel].shortLabel,
        formatPiasters(b.totalIncomingPiasters),
        formatPiasters(b.totalOutgoingPiasters),
        ...(canViewProfitTotals ? [formatPiasters(b.totalProfitPiasters)] : []),
        formatPiasters(rem),
      ];
    });

    onPrintReport({
      title: `تقرير إقفال اليوم (${dailyCloseData.targetDay})`,
      subtitle: 'ملخص العمليات اليومية والأرصدة المتبقية لكل رقم',
      generatedAt: getCairoNow().cairoDisplay,
      summaryPairs,
      headers: [
        'رقم المحفظة / الحساب',
        'القناة',
        'الوارد',
        'الصادر',
        ...(canViewProfitTotals ? ['الربح'] : []),
        'المتبقي الفعلي',
      ],
      rows,
    });
  };
  const grossBalanceBeforeDeductions = summary.availableBookBalancePiasters + summary.totalOutgoingBankFeesPiasters;

  const kpiCards: {
    id: string;
    title: string;
    value: string;
    sub: string;
    breakdown?: { label: string; value: string; tone?: string }[];
    accent: string;
    icon: React.ComponentType<{ className?: string }>;
    clickable: boolean;
    onClick: () => void;
  }[] = [
    ...(canViewIncoming
      ? [
          {
            id: 'incoming-total',
            title: 'إجمالي الوارد',
            value: formatPiasters(summary.totalIncomingPiasters),
            sub: `${summary.incomingCount} عملية معتمدة`,
            accent: 'text-emerald-700',
            icon: ArrowDownLeft,
            clickable: true,
            onClick: () => onNavigate({ page: 'incoming', statusFilter: 'approved' }),
          },
        ]
      : []),
    ...(canViewOutgoing
      ? [
          {
            id: 'outgoing-total',
            title: 'إجمالي الصادر',
            value: formatPiasters(summary.totalOutgoingPiasters),
            sub:
              summary.totalOutgoingBankFeesPiasters !== 0
                ? `${summary.outgoingCount} تحويل معتمد · عمولة بنك: ${formatPiasters(summary.totalOutgoingBankFeesPiasters)}`
                : `${summary.outgoingCount} تحويل معتمد`,
            accent: 'text-rose-700',
            icon: ArrowUpRight,
            clickable: true,
            onClick: () => onNavigate({ page: 'outgoing', statusFilter: 'approved' }),
          },
        ]
      : []),
    ...(canViewWallets && canViewProfitTotals
      ? [
          {
            id: 'net-after-commission',
            title: 'الرصيد المتاح بعد الخصومات',
            value: formatPiasters(summary.netAvailableAfterProfitPiasters),
            sub: '',
            breakdown: [
              { label: 'قيمة الرصيد', value: formatPiasters(grossBalanceBeforeDeductions), tone: 'text-slate-700' },
              {
                label: 'خصم البنك',
                value:
                  summary.totalBankFeesPiasters > 0
                    ? `-${formatPiasters(summary.totalBankFeesPiasters)}`
                    : formatPiasters(summary.totalBankFeesPiasters),
                tone: 'text-amber-700',
              },
              {
                label: 'خصم العمولة (من الوارد)',
                value:
                  summary.grossProfitDuePiasters > 0
                    ? `-${formatPiasters(summary.grossProfitDuePiasters)}`
                    : formatPiasters(summary.grossProfitDuePiasters),
                tone: 'text-indigo-700',
              },
            ],
            accent: summary.netAvailableAfterProfitPiasters < 0 ? 'text-amber-700' : 'text-teal-700',
            icon: Banknote,
            clickable: canViewWallets,
            onClick: () => onNavigate({ page: 'wallets' }),
          },
        ]
      : []),
    ...(showProfitsSection
      ? [
          {
            id: 'expected-profit',
            title: 'ربح متوقع (من الوارد)',
            value: formatPiasters(summary.grossProfitDuePiasters),
            sub: 'مستقل عن الخصومات — يُستقطع للتوفير عند الصادر فقط',
            accent: 'text-sky-700',
            icon: TrendingUp,
            clickable: canViewProfits,
            onClick: () => onNavigate({ page: 'profits', tab: 'ledger' }),
          },
          {
            id: 'profit-due',
            title: 'الربح المستحق',
            value: formatPiasters(summary.totalProfitDuePiasters),
            sub:
              Number(summary.totalSavingsDeductedFromProfitPiasters || 0) !== 0
                ? `المتوقع ${formatPiasters(summary.grossProfitDuePiasters)} · توفير: -${formatPiasters(Number(summary.totalSavingsDeductedFromProfitPiasters || 0))}`
                : 'مجموع أرباح الوارد',
            accent: 'text-indigo-700',
            icon: TrendingUp,
            clickable: canViewProfits,
            onClick: () => onNavigate({ page: 'profits', tab: 'ledger' }),
          },
          {
            id: 'bank-fees',
            title: 'العمولات البنكية',
            value: formatPiasters(summary.totalBankFeesPiasters),
            sub: 'مخصومة من الوارد الأساسي (لا تُخصم من الربح)',
            breakdown:
              summary.totalBankFeesPiasters !== 0
                ? [
                    {
                      label: 'صادر (من الوارد الأساسي)',
                      value: formatPiasters(summary.totalOutgoingBankFeesFromBalancePiasters),
                      tone: 'text-amber-700',
                    },
                    { label: 'وارد', value: formatPiasters(summary.totalIncomingBankFeesPiasters), tone: 'text-slate-700' },
                    {
                      label: 'الربح بعد التوفير',
                      value: formatPiasters(summary.netProfitAfterBankFeesPiasters),
                      tone: summary.netProfitAfterBankFeesPiasters < 0 ? 'text-rose-700' : 'text-emerald-700',
                    },
                  ]
                : undefined,
            accent: 'text-amber-700',
            icon: Landmark,
            clickable: canViewProfits,
            onClick: () => onNavigate({ page: 'profits', tab: 'bank_fees' }),
          },
          {
            id: 'profit-collected',
            title: 'الربح المحصل فعلياً',
            value: formatPiasters(summary.totalProfitCollectedPiasters),
            sub: 'دفتر تحصيل الأرباح المستقل',
            accent: 'text-indigo-700',
            icon: Coins,
            clickable: canViewProfits,
            onClick: () => onNavigate({ page: 'profits', tab: 'collections' }),
          },
          {
            id: 'profit-uncollected',
            title: 'الربح غير المحصل',
            value: formatPiasters(summary.uncollectedProfitPiasters),
            sub: summary.overCollectedWarning
              ? 'تحذير: زيادة تحصيل تتطلب مراجعة'
              : 'الصافي بعد العمولات والتوفير مطروحاً منه المحصل',
            accent: summary.overCollectedWarning ? 'text-amber-700' : 'text-slate-900',
            icon: AlertTriangle,
            clickable: canViewProfits,
            onClick: () => onNavigate({ page: 'profits', tab: 'ledger' }),
          },
        ]
      : []),
    ...(canViewIncoming
      ? [
          {
            id: 'incoming-count',
            title: 'عدد عمليات الوارد',
            value: String(summary.incomingCount),
            sub: summary.pendingIncomingCount > 0 ? `${summary.pendingIncomingCount} معلقة للاعتماد` : 'عرض سجل الوارد الكامل',
            accent: 'text-emerald-700',
            icon: ArrowDownLeft,
            clickable: true,
            onClick: () => onNavigate({ page: 'incoming', statusFilter: 'all' }),
          },
        ]
      : []),
    ...(canViewOutgoing
      ? [
          {
            id: 'outgoing-count',
            title: 'عدد عمليات الصادر',
            value: String(summary.outgoingCount),
            sub: summary.pendingOutgoingCount > 0 ? `${summary.pendingOutgoingCount} معلقة للاعتماد` : 'عرض سجل الصادر الكامل',
            accent: 'text-rose-700',
            icon: ArrowUpRight,
            clickable: true,
            onClick: () => onNavigate({ page: 'outgoing', statusFilter: 'all' }),
          },
        ]
      : []),
    ...(canViewSavings
      ? [
          {
            id: 'savings-total',
            title: 'إجمالي توفير البرنامج',
            value: formatPiasters(savingsStats.totalAppBalance),
            sub:
              savingsStats.activeBoxes.length > 0
                ? `${savingsStats.activeBoxes.length} صندوق نشط · هذا الشهر: ${formatPiasters(savingsStats.totalMonthAppDeposits)}`
                : 'عرض وإدارة صناديق التوفير',
            accent: 'text-emerald-700',
            icon: PiggyBank,
            clickable: true,
            onClick: () => onNavigate({ page: 'savings' }),
          },
        ]
      : []),
  ];

  const pendingParts: string[] = [];
  if (canViewIncoming && summary.pendingIncomingCount > 0) pendingParts.push(`${summary.pendingIncomingCount} وارد`);
  if (canViewOutgoing && summary.pendingOutgoingCount > 0) pendingParts.push(`${summary.pendingOutgoingCount} صادر`);
  if (canViewReconciliation && summary.pendingAdjustmentsCount > 0) pendingParts.push(`${summary.pendingAdjustmentsCount} تسوية`);
  const hasPending = pendingParts.length > 0;

  const renderDashboardSection = (sectionId: DashboardSectionId): React.ReactNode => {
    if (sectionId === 'daily_monthly_profit') {
      if (!showProfitsSection) return null;
      return (
        <div key={sectionId} className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate({ page: 'profits', tab: 'ledger' })}
            className="border rounded-xl px-3.5 py-2.5 text-right transition-colors cursor-pointer bg-teal-100 border-teal-300 text-teal-950 hover:bg-teal-200/70"
          >
            <div className="text-[11px] font-bold truncate opacity-90 flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 shrink-0 text-teal-700" />
              <span className="truncate">الربح اليومي</span>
            </div>
            <div
              className={`text-base sm:text-lg font-bold font-mono-num mt-0.5 truncate privacy-mask ${
                Number(summary.profitStats.todayIncomingExpectedPiasters ?? summary.profitStats.todayProfitPiasters) < 0
                  ? 'text-rose-700'
                  : 'text-teal-900'
              }`}
            >
              {formatPiasters(
                Number(summary.profitStats.todayIncomingExpectedPiasters ?? summary.profitStats.todayProfitPiasters)
              )}
            </div>
            <div className="text-[10px] font-medium text-teal-800/80 mt-0.5 truncate">
              {Number(summary.profitStats.todayIncomingExpectedPiasters ?? summary.profitStats.todayProfitPiasters) !== 0
                ? 'من وارد اليوم كاملاً · قبل التوفير والعمولات'
                : 'لا يوجد وارد اليوم · العمولات من المبلغ الأساسي'}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              onNavigate(canViewProfitTotals ? { page: 'monthly_profits' } : { page: 'profits', tab: 'ledger' })
            }
            className="border rounded-xl px-3.5 py-2.5 text-right transition-colors cursor-pointer bg-violet-100 border-violet-300 text-violet-950 hover:bg-violet-200/70"
          >
            <div className="text-[11px] font-bold truncate opacity-90 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 shrink-0 text-violet-700" />
              <span className="truncate">الربح الشهري</span>
            </div>
            <div
              className={`text-base sm:text-lg font-bold font-mono-num mt-0.5 truncate privacy-mask ${
                Number(summary.profitStats.monthProfitBeforeSavingsPiasters ?? summary.profitStats.monthProfitPiasters) < 0
                  ? 'text-rose-700'
                  : 'text-violet-900'
              }`}
            >
              {formatPiasters(
                Number(summary.profitStats.monthProfitBeforeSavingsPiasters ?? summary.profitStats.monthProfitPiasters)
              )}
            </div>
            <div className="text-[10px] font-medium text-violet-800/80 mt-0.5 truncate">
              حتى الآن · قبل التوفير · العمولات من المبلغ الأساسي
            </div>
          </button>
        </div>
      );
    }

    if (sectionId === 'wallet_numbers') {
      if (!canViewLimits || walletNumberBalances.length === 0) return null;
      return (
        <div
          key={sectionId}
          className={`grid grid-cols-2 gap-2.5 ${
            walletNumberBalances.length === 1
              ? 'sm:grid-cols-1'
              : walletNumberBalances.length === 2
              ? 'sm:grid-cols-2'
              : walletNumberBalances.length === 3
              ? 'sm:grid-cols-3'
              : 'sm:grid-cols-4'
          }`}
        >
          {walletNumberBalances.slice(0, 4).map((bal) => {
            const remaining = canViewProfitTotals
              ? bal.netRemainingPiasters
              : bal.totalIncomingPiasters -
                bal.totalOutgoingPiasters -
                bal.totalIncomingBankFeesPiasters -
                bal.totalOutgoingBankFeesFromBalancePiasters -
                bal.totalOutgoingBankFeesFromProfitPiasters;
            const toneClass =
              bal.channel === 'vodafone_cash'
                ? 'bg-rose-50 border-rose-300 text-rose-950 hover:bg-rose-100/70'
                : bal.channel === 'instapay'
                ? 'bg-sky-50 border-sky-300 text-sky-950 hover:bg-sky-100/70'
                : 'bg-amber-50 border-amber-300 text-amber-950 hover:bg-amber-100/70';
            const amtClass =
              remaining < 0
                ? 'text-rose-700'
                : bal.channel === 'vodafone_cash'
                ? 'text-rose-800'
                : bal.channel === 'instapay'
                ? 'text-sky-800'
                : 'text-amber-800';
            return (
              <div
                key={bal.key}
                role="button"
                tabIndex={0}
                onClick={() => onNavigate({ page: 'limits' })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onNavigate({ page: 'limits' });
                  }
                }}
                className={`border rounded-xl px-3 py-2 text-right transition-colors cursor-pointer ${toneClass}`}
              >
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <div className="flex items-center gap-1 min-w-0">
                    <ChannelBrandIcon channel={bal.channel} size="sm" />
                    <span dir="ltr" className="text-[11px] font-bold font-mono-num truncate">
                      {bal.walletNumberDisplay}
                    </span>
                  </div>
                  <CopyButton value={bal.walletNumberDisplay} title="نسخ الرقم" />
                </div>
                <div className={`text-sm sm:text-base font-bold font-mono-num mt-1 truncate privacy-mask ${amtClass}`}>
                  {formatPiasters(remaining)}
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    if (sectionId === 'trend_chart') {
      return (
        <DashboardTrendChart
          key={sectionId}
          incoming={incoming}
          outgoing={outgoing}
          canViewIncoming={canViewIncoming}
          canViewOutgoing={canViewOutgoing}
          showProfitsSection={showProfitsSection}
        />
      );
    }

    return null;
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: Customize Dashboard */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500">نظرة سريعة على الأرصدة والأرباح</span>
        <button
          type="button"
          onClick={() => setShowCustomizeModal(true)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg cursor-pointer transition-colors"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>تخصيص اللوحة</span>
        </button>
      </div>

      {/* Weekly External Backup Reminder (Main Super Admin only) */}
      {showWeeklyBackupReminder && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/95 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-amber-950 min-w-0">
            <DatabaseBackup className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {lastExtBackupMs === null
                ? 'تذكير حماية: يُفضّل تنزيل نسخة احتياطية خارجية (JSON) على جهازك مرة أسبوعياً.'
                : `مرّ ${daysSinceExtBackup} يوم منذ آخر تنزيل لنسخة احتياطية خارجية — يُنصح بحفظ نسخة جديدة.`}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate({ page: 'settings' })}
              className="px-3 py-1.5 text-xs font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-lg cursor-pointer"
            >
              النسخ الاحتياطي
            </button>
            <button
              type="button"
              onClick={() => {
                dismissBackupReminderForDate(user.workspaceId, todayCairo);
                setBackupReminderDismissed(true);
              }}
              className="px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 rounded-lg cursor-pointer"
            >
              تذكير غداً
            </button>
          </div>
        </div>
      )}

      {/* Quick Top Strip: Program Savings Boxes (ثريا & نبيل) */}
      {canViewSavings && savingsStats.quickBoxes.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5">
          {savingsStats.quickBoxes.map((box, idx) => {
            const boxAppBalance = savingsStats.perBox.get(box.id)?.appBalance ?? 0;
            const isFirst = idx === 0;
            const colorClass = isFirst
              ? 'bg-emerald-100 border-emerald-300 text-emerald-950 hover:bg-emerald-200/70'
              : 'bg-indigo-100 border-indigo-300 text-indigo-950 hover:bg-indigo-200/70';
            const valueColor = isFirst ? 'text-emerald-800' : 'text-indigo-800';
            const iconColor = isFirst ? 'text-emerald-700' : 'text-indigo-700';
            return (
              <button
                key={box.id}
                type="button"
                onClick={() => onNavigate({ page: 'savings' })}
                className={`border rounded-xl px-3.5 py-2.5 text-right transition-colors cursor-pointer flex items-center justify-between gap-2 ${colorClass}`}
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-bold truncate opacity-90 flex items-center gap-1.5">
                    <PiggyBank className={`w-3.5 h-3.5 shrink-0 ${iconColor}`} />
                    <span className="truncate">{box.name}</span>
                  </div>
                  <div className={`text-base sm:text-lg font-bold font-mono-num mt-0.5 truncate privacy-mask ${valueColor}`}>
                    {formatPiasters(boxAppBalance)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* User-ordered Top Sections */}
      {dashLayout.order
        .filter(
          (id) =>
            !dashLayout.hidden.includes(id) &&
            (id === 'daily_monthly_profit' || id === 'wallet_numbers' || id === 'trend_chart')
        )
        .map((id) => renderDashboardSection(id))}

      {summary.overCollectedWarning && showProfitsSection && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-amber-900 text-sm">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
            <span>
              تنبيه مراجعة: إجمالي الربح المحصل يتجاوز صافي الربح بعد العمولات والتوفير بمقدار{' '}
              <strong className="font-mono-num">{formatPiasters(Math.abs(summary.uncollectedProfitPiasters))}</strong>. يرجى مراجعة دفتر التحصيل.
            </span>
          </div>
          {canViewProfits && (
            <button
              onClick={() => onNavigate({ page: 'profits', tab: 'collections' })}
              className="px-3.5 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 rounded-lg shrink-0 cursor-pointer"
            >
              مراجعة التحصيل
            </button>
          )}
        </div>
      )}

      {hasPending && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-800">
            عمليات بانتظار المراجعة والاعتماد:{' '}
            <span className="font-semibold">{pendingParts.join(' · ')}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {summary.pendingIncomingCount > 0 && canViewIncoming && (
              <button
                onClick={() => onNavigate({ page: 'incoming', statusFilter: 'pending' })}
                className="px-3 py-1.5 text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg cursor-pointer"
              >
                مراجعة الوارد المعلق
              </button>
            )}
            {summary.pendingOutgoingCount > 0 && canViewOutgoing && (
              <button
                onClick={() => onNavigate({ page: 'outgoing', statusFilter: 'pending' })}
                className="px-3 py-1.5 text-xs font-medium bg-rose-50 text-rose-800 border border-rose-200 rounded-lg cursor-pointer"
              >
                مراجعة الصادر المعلق
              </button>
            )}
            {summary.pendingAdjustmentsCount > 0 && canViewReconciliation && (
              <button
                onClick={() => onNavigate({ page: 'reconciliation' })}
                className="px-3 py-1.5 text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 rounded-lg cursor-pointer"
              >
                مراجعة التسويات المعلقة
              </button>
            )}
          </div>
        </div>
      )}

      {smartLimitAlerts.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/90 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-950">
              <Gauge className="w-4 h-4 text-amber-700 shrink-0" />
              <span>تنبيهات حدود المحافظ والأرقام ({smartLimitAlerts.length})</span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate({ page: 'limits', direction: smartLimitAlerts[0].direction })}
              className="text-xs font-semibold text-amber-900 underline hover:text-amber-950 cursor-pointer"
            >
              فتح صفحة الحدود ←
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {smartLimitAlerts.map((a) => (
              <button
                key={a.key}
                type="button"
                onClick={() => onNavigate({ page: 'limits', direction: a.direction })}
                className={`text-right rounded-lg border p-3 transition-colors cursor-pointer ${
                  a.status === 'exceeded'
                    ? 'bg-rose-50 border-rose-200 hover:border-rose-400'
                    : 'bg-white border-amber-200 hover:border-amber-400'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                    <ChannelBrandIcon channel={a.channel} size="xs" framed />
                    <span dir="ltr" className="font-mono-num">
                      {a.walletNumberDisplay}
                    </span>
                    <span className="font-normal text-slate-500">
                      ({a.direction === 'send' ? 'إرسال' : 'استقبال'})
                    </span>
                  </span>
                  <span
                    className={`font-mono-num font-bold ${
                      a.status === 'exceeded' ? 'text-rose-700' : 'text-amber-700'
                    }`}
                  >
                    {a.maxPct}% {a.status === 'exceeded' ? 'تجاوز الحد' : 'قريب من الحد'}
                  </span>
                </div>
                {a.alternativeNumber && (
                  <div className="text-[11px] text-indigo-800 mt-1">
                    البديل الأقل استخداماً:{' '}
                    <strong dir="ltr" className="font-mono-num inline-block">
                      {a.alternativeNumber}
                    </strong>
                    {a.alternativeDailyRem !== null && (
                      <span className="font-mono-num">
                        {' '}
                        (متبقي يومي: {formatPiasters(a.alternativeDailyRem)})
                      </span>
                    )}
                  </div>
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {kpiCards.length === 0 && !canViewWallets && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
          لم يتم تفعيل أقسام أخرى لعرض إحصائياتها في لوحة التحكم حالياً.
        </div>
      )}

      {/* Interactive Collapsible KPI Cards */}
      {kpiCards.length > 0 && !dashLayout.hidden.includes('kpi_grid') && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="text-xs font-semibold text-slate-500">ملخص الإحصائيات</span>
            <button
              type="button"
              onClick={() => {
                const allExpanded = kpiCards.every((c) => expandedCards[c.id]);
                updateExpanded((prev) => {
                  const next = { ...prev };
                  for (const c of kpiCards) next[c.id] = !allExpanded;
                  return next;
                });
              }}
              className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${
                  kpiCards.every((c) => expandedCards[c.id]) ? 'rotate-180' : ''
                }`}
              />
              <span>{kpiCards.every((c) => expandedCards[c.id]) ? 'طي الكل' : 'إظهار كل التفاصيل'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {kpiCards.map((card) => {
              const Icon = card.icon;
              const isExpanded = Boolean(expandedCards[card.id]);
              return (
                <div
                  key={card.id}
                  onClick={() => toggleCard(card.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleCard(card.id);
                    }
                  }}
                  aria-expanded={isExpanded}
                  className={`text-right bg-white border rounded-xl p-4 sm:p-5 transition-all cursor-pointer select-none flex flex-col justify-between gap-2.5 ${
                    isExpanded
                      ? 'border-slate-300 shadow-sm'
                      : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="text-xs font-medium text-slate-500 truncate">{card.title}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Icon className={`w-4 h-4 ${card.accent}`} />
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                          isExpanded ? 'rotate-180 text-slate-700' : ''
                        }`}
                      />
                    </div>
                  </div>
                  <div className={`text-2xl font-bold font-mono-num tracking-tight privacy-mask ${card.accent}`}>
                    {card.value}
                  </div>
                  {isExpanded && (
                    <div className="flex items-end justify-between gap-2 w-full text-xs text-slate-500 pt-2.5 border-t border-slate-100">
                      {card.breakdown ? (
                        <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[11px] leading-snug">
                          {card.breakdown.map((item) => (
                            <span key={item.label} className="whitespace-nowrap">
                              {item.label}:{' '}
                              <strong className={`font-mono-num ${item.tone || 'text-slate-700'}`}>
                                {item.value}
                              </strong>
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="leading-snug">{card.sub}</span>
                      )}
                      {card.clickable && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            card.onClick();
                          }}
                          className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-slate-700 hover:text-slate-950 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <span>فتح</span>
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Daily Close Report Panel (Collapsible) */}
      {(canViewIncoming || canViewOutgoing || canViewSavings) && !dashLayout.hidden.includes('daily_close') && (() => {
        const isCloseOpen = Boolean(expandedCards['panel-daily-close']);
        return (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div
              role="button"
              tabIndex={0}
              onClick={() => toggleCard('panel-daily-close')}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggleCard('panel-daily-close');
                }
              }}
              aria-expanded={isCloseOpen}
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 cursor-pointer select-none hover:bg-slate-50/60 transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Calendar className="w-4 h-4 text-slate-700 shrink-0" />
                <h2 className="text-base font-bold text-slate-900">تقرير إقفال اليوم</h2>
                <span className="text-xs font-mono-num text-slate-500">{dailyCloseData.targetDay}</span>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                {showProfitsSection && !isCloseOpen && (
                  <span className="text-sm font-bold font-mono-num text-indigo-700">
                    {formatPiasters(dailyCloseData.netProfitAfterBankFees)}
                  </span>
                )}
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                    isCloseOpen ? 'rotate-180 text-slate-700' : ''
                  }`}
                />
              </div>
            </div>

            {isCloseOpen && (
              <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={closeDate}
                    onChange={(e) => setCloseDate(e.target.value)}
                    className="px-3 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={handleCopyCloseSummary}
                    className="px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedSummary ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSummary ? 'تم النسخ' : 'نسخ الملخص'}</span>
                  </button>
                  {onPrintReport && (
                    <button
                      type="button"
                      onClick={handlePrintDailyClose}
                      className="px-3.5 py-1.5 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>طباعة / PDF</span>
                    </button>
                  )}
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(dailyCloseData.text)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>إرسال عبر واتساب</span>
                  </a>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                  {canViewIncoming && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-[11px] text-slate-500">وارد اليوم ({dailyCloseData.incCount})</div>
                      <div className="text-base font-bold font-mono-num text-emerald-700 mt-0.5">
                        {formatPiasters(dailyCloseData.totalIncoming)}
                      </div>
                    </div>
                  )}
                  {canViewOutgoing && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-[11px] text-slate-500">صادر اليوم ({dailyCloseData.outCount})</div>
                      <div className="text-base font-bold font-mono-num text-rose-700 mt-0.5">
                        {formatPiasters(dailyCloseData.totalOutgoing)}
                      </div>
                    </div>
                  )}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                    <div className="text-[11px] text-slate-500">عمولات البنك اليوم</div>
                    <div className="text-base font-bold font-mono-num text-amber-700 mt-0.5">
                      {formatPiasters(dailyCloseData.totalBankFees)}
                    </div>
                  </div>
                  {showProfitsSection && (
                    <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/50 p-3">
                      <div className="text-[11px] text-indigo-700">ربح اليوم (من الوارد)</div>
                      <div className="text-base font-bold font-mono-num text-indigo-800 mt-0.5">
                        {formatPiasters(dailyCloseData.netProfitAfterBankFees)}
                      </div>
                      {dailyCloseData.totalSavingsDeductedFromProfit !== 0 && (
                        <div className="text-[10px] text-indigo-600/90 mt-1 font-mono-num">
                          بعد توفير اليوم: {formatPiasters(dailyCloseData.dailyProfitAfterDailySavings)}
                        </div>
                      )}
                    </div>
                  )}
                  {canViewSavings && (
                    <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 p-3">
                      <div className="text-[11px] text-emerald-700">المضاف للتوفير اليوم</div>
                      <div className="text-base font-bold font-mono-num text-emerald-800 mt-0.5">
                        {formatPiasters(dailyCloseData.totalSavingsAdded)}
                      </div>
                      {dailyCloseData.excludedBulkSavings > 0 && (
                        <div className="text-[10px] text-slate-500 mt-1 font-mono-num">
                          مستبعد (بأثر رجعي/أسبوعي): {formatPiasters(dailyCloseData.excludedBulkSavings)}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Savings Boxes Live Snapshot */}
      {canViewSavings && !dashLayout.hidden.includes('savings_overview') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <PiggyBank className="w-4 h-4 text-emerald-700" />
              <h2 className="text-base font-bold text-slate-900">صناديق التوفير</h2>
              {savingsStats.activeBoxes.length > 0 && (
                <span className="text-xs font-mono-num text-slate-500">
                  ({savingsStats.activeBoxes.length})
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {savingsStats.displayedBoxes.length > 0 && (
                <>
                  <div className="text-xs text-slate-600">
                    إجمالي البرنامج:{' '}
                    <strong className="font-mono-num text-emerald-700">
                      {formatPiasters(savingsStats.totalAppBalance)}
                    </strong>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const allOpen = savingsStats.displayedBoxes.every((b) => expandedCards[`sav-${b.id}`]);
                      updateExpanded((prev) => {
                        const next = { ...prev };
                        for (const b of savingsStats.displayedBoxes) next[`sav-${b.id}`] = !allOpen;
                        return next;
                      });
                    }}
                    className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${
                        savingsStats.displayedBoxes.every((b) => expandedCards[`sav-${b.id}`]) ? 'rotate-180' : ''
                      }`}
                    />
                    <span>
                      {savingsStats.displayedBoxes.every((b) => expandedCards[`sav-${b.id}`]) ? 'طي الكل' : 'إظهار الكل'}
                    </span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => onNavigate({ page: 'savings' })}
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-900 cursor-pointer"
              >
                فتح وإدارة صناديق التوفير ←
              </button>
            </div>
          </div>

          {savingsStats.displayedBoxes.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-slate-500">
              لا توجد صناديق توفير مضافة بعد.
            </div>
          ) : (
            <div
              className={`p-4 grid gap-4 ${
                savingsStats.displayedBoxes.length === 1
                  ? 'grid-cols-1'
                  : savingsStats.displayedBoxes.length === 2
                  ? 'grid-cols-1 md:grid-cols-2'
                  : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
              }`}
            >
              {savingsStats.displayedBoxes.map((box) => {
                const st = savingsStats.perBox.get(box.id) || {
                  balance: 0,
                  appBalance: 0,
                  cashBalance: 0,
                  monthDeposits: 0,
                  monthAppDeposits: 0,
                  deductedFromProfit: 0,
                  movementCount: 0,
                };
                const hasTarget = box.targetAmountPiasters > 0;
                const progressPct = hasTarget
                  ? Math.min(100, Math.max(0, Math.round((st.appBalance / box.targetAmountPiasters) * 100)))
                  : 0;
                const autoMode = box.autoMode || (box.autoPercentThousandths > 0 ? 'percent' : 'none');
                const autoEnabled = autoMode !== 'none' && (box.autoEnabled !== undefined ? box.autoEnabled : true);
                const autoLabel =
                  autoMode === 'percent' && box.autoPercentThousandths > 0
                    ? `${formatPercentFromThousandths(box.autoPercentThousandths)} · ${SAVINGS_AUTO_SCHEDULE_LABELS[box.autoSchedule || 'per_deposit']}`
                    : autoMode === 'fixed' && Number(box.autoFixedPiasters || 0) > 0
                    ? `${formatPiasters(Number(box.autoFixedPiasters || 0))} · ${SAVINGS_AUTO_SCHEDULE_LABELS[box.autoSchedule || 'per_deposit']}`
                    : '';

                const cardKey = `sav-${box.id}`;
                const isExpanded = Boolean(expandedCards[cardKey]);

                return (
                  <div
                    key={box.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleCard(cardKey)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleCard(cardKey);
                      }
                    }}
                    aria-expanded={isExpanded}
                    className={`text-right rounded-xl border p-4 transition-all cursor-pointer select-none flex flex-col justify-between gap-3 ${
                      box.isActive
                        ? isExpanded
                          ? 'bg-emerald-50/20 border-emerald-300 shadow-sm'
                          : 'bg-slate-50/50 border-slate-200 hover:border-emerald-300'
                        : 'bg-slate-50/70 border-slate-200 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-base font-bold text-slate-900 truncate flex items-center gap-1.5">
                          <span className="truncate">{box.name}</span>
                          {box.isLocked && <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                        </div>
                        {isExpanded && (
                          <div className="text-[11px] font-medium text-slate-500 mt-0.5">
                            {SAVINGS_CATEGORY_LABELS[box.category]}
                            {!box.isActive ? ' · مؤرشف' : ''}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-xl font-bold font-mono-num text-emerald-700">
                          {formatPiasters(st.appBalance)}
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                            isExpanded ? 'rotate-180 text-emerald-700' : ''
                          }`}
                        />
                      </div>
                    </div>

                    {isExpanded && (
                      <>
                        {hasTarget && (
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px] text-slate-600">
                              <span>
                                الهدف:{' '}
                                <strong className="font-mono-num text-slate-800">
                                  {formatPiasters(box.targetAmountPiasters)}
                                </strong>
                              </span>
                              <span className="font-mono-num font-bold text-emerald-700">{progressPct}%</span>
                            </div>
                            <div className="w-full h-1.5 rounded-full bg-slate-200/80 overflow-hidden">
                              <div
                                className="h-full bg-emerald-600 rounded-full transition-all"
                                style={{ width: `${progressPct}%` }}
                              />
                            </div>
                          </div>
                        )}

                        <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-600">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span>
                              من البرنامج:{' '}
                              <strong className="font-mono-num text-indigo-700">
                                {formatPiasters(st.appBalance)}
                              </strong>
                            </span>
                            {st.deductedFromProfit !== 0 && (
                              <span>
                                من الربح:{' '}
                                <strong className="font-mono-num text-amber-700">
                                  {formatPiasters(st.deductedFromProfit)}
                                </strong>
                              </span>
                            )}
                            <span>
                              هذا الشهر:{' '}
                              <strong className="font-mono-num text-indigo-700">
                                {formatPiasters(st.monthAppDeposits)}
                              </strong>
                            </span>
                            <span className="font-mono-num text-slate-500">{st.movementCount} حركة</span>
                            {autoLabel && (
                              <span className={autoEnabled ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                                {autoEnabled ? `تلقائي: ${autoLabel}` : `متوقف: ${autoLabel}`}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigate({ page: 'savings' });
                            }}
                            className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 cursor-pointer shrink-0"
                          >
                            <span>فتح الصندوق</span>
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Per-Number Actual Remaining Balances Snapshot */}
      {canViewLimits && walletNumberBalances.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Banknote className="w-4 h-4 text-teal-700" />
              <h2 className="text-base font-bold text-slate-900">
                {canViewProfitTotals
                  ? 'الرصيد الفعلي المتبقي لكل رقم (بعد خصم الربح والصادر)'
                  : 'الرصيد المتبقي لكل رقم (بعد خصم الصادر)'}
              </h2>
              <span className="text-xs font-mono-num text-slate-500">({walletNumberBalances.length})</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-xs text-slate-600">
                الإجمالي:{' '}
                <strong
                  className={`font-mono-num ${
                    totalNumberNetRemaining < 0 ? 'text-rose-700' : 'text-teal-700'
                  }`}
                >
                  {formatPiasters(totalNumberNetRemaining)}
                </strong>
              </div>
              <button
                type="button"
                onClick={() => {
                  const allOpen = walletNumberBalances.every((b) => expandedCards[`num-${b.key}`]);
                  updateExpanded((prev) => {
                    const next = { ...prev };
                    for (const b of walletNumberBalances) next[`num-${b.key}`] = !allOpen;
                    return next;
                  });
                }}
                className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${
                    walletNumberBalances.every((b) => expandedCards[`num-${b.key}`]) ? 'rotate-180' : ''
                  }`}
                />
                <span>
                  {walletNumberBalances.every((b) => expandedCards[`num-${b.key}`]) ? 'طي الكل' : 'إظهار الكل'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ page: 'limits', direction: 'receive' })}
                className="text-xs font-semibold text-teal-700 hover:text-teal-900 cursor-pointer"
              >
                عرض الحدود والتفاصيل ←
              </button>
            </div>
          </div>

          <div
            className={`p-4 grid gap-3 ${
              walletNumberBalances.length === 1
                ? 'grid-cols-1'
                : walletNumberBalances.length === 2
                ? 'grid-cols-1 md:grid-cols-2'
                : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
            }`}
          >
            {walletNumberBalances.map((bal) => {
              const remaining = canViewProfitTotals
                ? bal.netRemainingPiasters
                : bal.totalIncomingPiasters - bal.totalOutgoingPiasters - bal.totalOutgoingBankFeesFromBalancePiasters;
              const cardKey = `num-${bal.key}`;
              const isExpanded = Boolean(expandedCards[cardKey]);
              return (
                <div
                  key={bal.key}
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleCard(cardKey)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleCard(cardKey);
                    }
                  }}
                  aria-expanded={isExpanded}
                  className={`text-right rounded-xl border p-4 transition-all cursor-pointer select-none flex flex-col justify-between gap-2.5 ${
                    isExpanded
                      ? 'border-teal-300 bg-teal-50/20 shadow-sm'
                      : 'border-slate-200 bg-slate-50/50 hover:border-teal-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ChannelBrandIcon channel={bal.channel} size="sm" framed />
                      <div className="min-w-0">
                        <div dir="ltr" className="font-mono-num text-sm font-bold text-slate-900 inline-block truncate">
                          {bal.walletNumberDisplay}
                        </div>
                        {isExpanded && bal.linkedWalletNames.length > 0 && (
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {bal.linkedWalletNames.join('، ')}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <CopyButton value={bal.walletNumberDisplay} title="نسخ الرقم" />
                      <div
                        className={`text-lg font-bold font-mono-num privacy-mask ${
                          remaining < 0 ? 'text-rose-700' : 'text-teal-700'
                        }`}
                      >
                        {formatPiasters(remaining)}
                      </div>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                          isExpanded ? 'rotate-180 text-teal-700' : ''
                        }`}
                      />
                    </div>
                  </div>
                  {isExpanded && (
                    <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num text-slate-600">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span>
                          وارد: <strong className="text-emerald-700">{formatPiasters(bal.totalIncomingPiasters)}</strong>
                        </span>
                        {canViewProfitTotals && (
                          <span>
                            ربح: <strong className="text-indigo-700">-{formatPiasters(bal.totalProfitPiasters)}</strong>
                          </span>
                        )}
                        <span>
                          صادر: <strong className="text-rose-700">-{formatPiasters(bal.totalOutgoingPiasters)}</strong>
                        </span>
                        {bal.totalOutgoingBankFeesFromBalancePiasters !== 0 && (
                          <span>
                            بنك:{' '}
                            <strong className="text-amber-700">
                              -{formatPiasters(bal.totalOutgoingBankFeesFromBalancePiasters)}
                            </strong>
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate({ page: 'limits', direction: 'receive' });
                        }}
                        className="inline-flex items-center gap-0.5 font-sans text-[11px] font-semibold text-teal-700 hover:text-teal-900 cursor-pointer shrink-0"
                      >
                        <span>الحدود</span>
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Wallets Live Snapshot */}
      {canViewWallets && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-slate-700" />
              <h2 className="text-base font-bold text-slate-900">أرصدة المحافظ والحسابات</h2>
            </div>
            <div className="flex items-center gap-3">
              {wallets.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const allOpen = wallets.every((w) => expandedCards[`wallet-${w.id}`]);
                    updateExpanded((prev) => {
                      const next = { ...prev };
                      for (const w of wallets) next[`wallet-${w.id}`] = !allOpen;
                      return next;
                    });
                  }}
                  className="md:hidden text-[11px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      wallets.every((w) => expandedCards[`wallet-${w.id}`]) ? 'rotate-180' : ''
                    }`}
                  />
                  <span>{wallets.every((w) => expandedCards[`wallet-${w.id}`]) ? 'طي الكل' : 'إظهار الكل'}</span>
                </button>
              )}
              <button
                onClick={() => onNavigate({ page: 'wallets' })}
                className="text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
              >
                {canManageWallets ? 'إدارة وكشف حركة الحسابات ←' : 'عرض وكشف حركة الحسابات ←'}
              </button>
            </div>
          </div>

          {/* Mobile Collapsible Cards */}
          <div className="md:hidden p-3 space-y-2.5">
            {wallets.map((w) => {
              const cardKey = `wallet-${w.id}`;
              const isOpen = Boolean(expandedCards[cardKey]);
              return (
                <div
                  key={w.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleCard(cardKey)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleCard(cardKey);
                    }
                  }}
                  aria-expanded={isOpen}
                  className={`rounded-xl border p-3.5 transition-all cursor-pointer select-none ${
                    isOpen ? 'border-slate-300 bg-slate-50/70 shadow-sm' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      {w.walletType === 'vodafone_cash' || w.walletType === 'instapay' ? (
                        <ChannelBrandIcon channel={w.walletType} size="sm" framed />
                      ) : (
                        <span className="w-7 h-7 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                          <Wallet className="w-3.5 h-3.5 text-slate-600" />
                        </span>
                      )}
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900 truncate">
                          {w.name}
                          {!w.isActive && <span className="text-xs text-slate-400 mr-1.5">(موقوف)</span>}
                        </div>
                        {isOpen && (
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {CHANNEL_LABELS[w.walletType]}
                            {w.bankOrNetwork ? ` · ${w.bankOrNetwork}` : ''}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-base font-bold font-mono-num ${
                          canViewProfitTotals && w.netBalanceAfterProfitPiasters < 0
                            ? 'text-amber-700'
                            : canViewProfitTotals
                            ? 'text-teal-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {formatPiasters(w.netBalanceAfterProfitPiasters)}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-slate-700' : ''
                        }`}
                      />
                    </div>
                  </div>
                  {isOpen && (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-200/80 space-y-2">
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-slate-500">الافتتاحي:</span>
                          <span className="font-mono-num font-semibold text-slate-700">
                            {formatPiasters(w.openingBalancePiasters)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-slate-500">الوارد:</span>
                          <span className="font-mono-num font-semibold text-emerald-700">
                            {formatPiasters(w.totalIncomingPiasters)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-slate-500">الصادر:</span>
                          <span className="font-mono-num font-semibold text-rose-700">
                            {formatPiasters(w.totalOutgoingPiasters)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-slate-500">خصم البنك:</span>
                          <span className="font-mono-num font-semibold text-amber-700">
                            {formatPiasters(w.totalOutgoingBankFeesPiasters)}
                          </span>
                        </div>
                        {canViewProfitTotals && (
                          <div className="flex items-center justify-between gap-1 col-span-2">
                            <span className="text-slate-500">العمولة المستحقة:</span>
                            <span className="font-mono-num font-semibold text-indigo-700">
                              {formatPiasters(w.totalProfitDuePiasters)}
                            </span>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate({ page: 'wallets', selectedWalletId: w.id });
                        }}
                        className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-slate-700 hover:text-slate-950 cursor-pointer"
                      >
                        <span>كشف حركة الحساب</span>
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-right font-medium px-4 py-3">الحساب / المحفظة</th>
                  <th className="text-right font-medium px-4 py-3">النوع</th>
                  <th className="text-right font-medium px-4 py-3">الرصيد الافتتاحي</th>
                  <th className="text-right font-medium px-4 py-3">إجمالي الوارد</th>
                  <th className="text-right font-medium px-4 py-3">إجمالي الصادر</th>
                  <th className="text-right font-medium px-4 py-3">خصومات البنك</th>
                  {canViewProfitTotals && <th className="text-right font-medium px-4 py-3">العمولة</th>}
                  <th className="text-right font-medium px-4 py-3">
                    {canViewProfitTotals ? 'الرصيد المتاح بعد الخصومات' : 'الرصيد المتاح'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {wallets.map((w) => (
                  <tr
                    key={w.id}
                    onClick={() => onNavigate({ page: 'wallets', selectedWalletId: w.id })}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3 font-medium text-slate-900">
                      <div>
                        {w.name}
                        {!w.isActive && <span className="text-xs text-slate-400 mr-2">(موقوف)</span>}
                      </div>
                      {w.bankOrNetwork && (
                        <div className="text-xs text-slate-500 font-normal mt-0.5">{w.bankOrNetwork}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-600 text-xs">{CHANNEL_LABELS[w.walletType]}</td>
                    <td className="px-4 py-3 font-mono-num text-slate-600">{formatPiasters(w.openingBalancePiasters)}</td>
                    <td className="px-4 py-3 font-mono-num text-emerald-700">{formatPiasters(w.totalIncomingPiasters)}</td>
                    <td className="px-4 py-3 font-mono-num text-rose-700">{formatPiasters(w.totalOutgoingPiasters)}</td>
                    <td className="px-4 py-3 font-mono-num text-amber-700">
                      <div>{formatPiasters(w.totalOutgoingBankFeesPiasters)}</div>
                    </td>
                    {canViewProfitTotals && (
                      <td className="px-4 py-3 font-mono-num text-indigo-700">
                        <div>{formatPiasters(w.totalProfitDuePiasters)}</div>
                      </td>
                    )}
                    <td
                      className={`px-4 py-3 font-mono-num font-bold ${
                        canViewProfitTotals && w.netBalanceAfterProfitPiasters < 0
                          ? 'text-amber-700'
                          : canViewProfitTotals
                          ? 'text-teal-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {formatPiasters(w.netBalanceAfterProfitPiasters)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Dashboard Customization Modal */}
      {showCustomizeModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowCustomizeModal(false)}
        >
          <div
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm sm:text-base font-bold text-slate-900">تخصيص لوحة التحكم</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomizeModal(false)}
                className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2">
              <p className="text-xs text-slate-500 mb-2">
                اختر الأقسام الظاهرة ورتّب الشرائط العلوية حسب تفضيلك (يُحفظ لحسابك فقط على هذا الجهاز ولا يغيّر أي أرصدة).
              </p>
              {dashLayout.order.map((id, idx) => {
                const meta = DASHBOARD_SECTIONS_DEFAULT.find((s) => s.id === id);
                if (!meta) return null;
                const isHidden = dashLayout.hidden.includes(id);
                const isReorderable =
                  id === 'daily_monthly_profit' || id === 'wallet_numbers' || id === 'trend_chart';
                return (
                  <div
                    key={id}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border ${
                      isHidden ? 'bg-slate-50 border-slate-200 opacity-70' : 'bg-white border-slate-200'
                    }`}
                  >
                    <span className="text-xs sm:text-sm font-semibold text-slate-800 truncate">
                      {meta.label}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {isReorderable && (
                        <>
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveSectionOrder(id, -1)}
                            title="تحريك لأعلى"
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === dashLayout.order.length - 1}
                            onClick={() => moveSectionOrder(id, 1)}
                            title="تحريك لأسفل"
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleSectionVisibility(id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
                          isHidden
                            ? 'bg-white text-slate-600 border-slate-300'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        }`}
                      >
                        {isHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        <span>{isHidden ? 'مخفي' : 'ظاهر'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
              <button
                type="button"
                onClick={() =>
                  updateDashLayout({
                    order: DASHBOARD_SECTIONS_DEFAULT.map((s) => s.id),
                    hidden: [],
                  })
                }
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة الافتراضي</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCustomizeModal(false)}
                className="px-4 py-1.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                تم
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
