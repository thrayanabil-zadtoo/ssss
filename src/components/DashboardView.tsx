import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  ChevronLeft,
  Coins,
  Landmark,
  Lock,
  PiggyBank,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { computeWalletNumberNetBalances } from '../shared/limits.ts';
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

export type NavTarget =
  | { page: 'dashboard' }
  | { page: 'incoming'; statusFilter?: 'all' | 'approved' | 'pending' }
  | { page: 'outgoing'; statusFilter?: 'all' | 'approved' | 'pending' }
  | { page: 'profits'; tab?: 'ledger' | 'collections' | 'bank_fees' }
  | { page: 'savings' }
  | { page: 'wallets'; selectedWalletId?: number }
  | { page: 'limits'; direction?: 'send' | 'receive' }
  | { page: 'reconciliation' }
  | { page: 'reports' }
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

  const currentMonthKey = getCairoNow().cairoDate.slice(0, 7);

  const savingsStats = useMemo(() => {
    const perBox = new Map<
      number,
      { balance: number; monthDeposits: number; deductedFromProfit: number; movementCount: number }
    >();
    for (const b of savingsBoxes) {
      perBox.set(b.id, { balance: 0, monthDeposits: 0, deductedFromProfit: 0, movementCount: 0 });
    }
    let totalBalance = 0;
    let totalMonthDeposits = 0;
    let totalDeductedFromProfit = 0;

    for (const m of savingsMovements) {
      let entry = perBox.get(m.boxId);
      if (!entry) {
        entry = { balance: 0, monthDeposits: 0, deductedFromProfit: 0, movementCount: 0 };
        perBox.set(m.boxId, entry);
      }
      const signed = m.type === 'deposit' ? m.amountPiasters : -m.amountPiasters;
      entry.balance += signed;
      entry.movementCount += 1;
      totalBalance += signed;
      if (m.type === 'deposit' && (m.movementDateCairo || '').slice(0, 7) === currentMonthKey) {
        entry.monthDeposits += m.amountPiasters;
        totalMonthDeposits += m.amountPiasters;
      }
      if (m.deductFromProfit) {
        entry.deductedFromProfit += signed;
        totalDeductedFromProfit += signed;
      }
    }

    const activeBoxes = savingsBoxes.filter((b) => b.isActive);
    const displayedBoxes = activeBoxes.length > 0 ? activeBoxes : savingsBoxes;

    return { perBox, activeBoxes, displayedBoxes, totalBalance, totalMonthDeposits, totalDeductedFromProfit };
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
            : b.totalIncomingPiasters - b.totalOutgoingPiasters - b.totalOutgoingBankFeesFromBalancePiasters),
        0
      ),
    [walletNumberBalances, canViewProfitTotals]
  );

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
                label: summary.totalOutgoingBankFeesFromProfitPiasters !== 0 ? 'خصم البنك (من الرصيد)' : 'خصم البنك',
                value:
                  summary.totalOutgoingBankFeesFromBalancePiasters > 0
                    ? `-${formatPiasters(summary.totalOutgoingBankFeesFromBalancePiasters)}`
                    : formatPiasters(summary.totalOutgoingBankFeesFromBalancePiasters),
                tone: 'text-amber-700',
              },
              ...(summary.totalOutgoingBankFeesFromProfitPiasters !== 0
                ? [
                    {
                      label: 'بنك من الربح',
                      value:
                        summary.totalOutgoingBankFeesFromProfitPiasters > 0
                          ? `-${formatPiasters(summary.totalOutgoingBankFeesFromProfitPiasters)}`
                          : formatPiasters(summary.totalOutgoingBankFeesFromProfitPiasters),
                      tone: 'text-amber-700',
                    },
                  ]
                : []),
              {
                label: 'خصم العمولة',
                value:
                  summary.totalProfitDuePiasters > 0
                    ? `-${formatPiasters(summary.totalProfitDuePiasters)}`
                    : formatPiasters(summary.totalProfitDuePiasters),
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
            id: 'profit-due',
            title: 'الربح المستحق',
            value: formatPiasters(summary.totalProfitDuePiasters),
            sub:
              summary.totalOutgoingBankFeesFromProfitPiasters !== 0 ||
              Number(summary.totalSavingsDeductedFromProfitPiasters || 0) !== 0
                ? [
                    `الأصل ${formatPiasters(summary.grossProfitDuePiasters)}`,
                    summary.totalOutgoingBankFeesFromProfitPiasters !== 0
                      ? `خصم بنك: -${formatPiasters(summary.totalOutgoingBankFeesFromProfitPiasters)}`
                      : '',
                    Number(summary.totalSavingsDeductedFromProfitPiasters || 0) !== 0
                      ? `توفير: -${formatPiasters(Number(summary.totalSavingsDeductedFromProfitPiasters || 0))}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : 'مجموع أرباح الوارد المستقلة',
            accent: 'text-indigo-700',
            icon: TrendingUp,
            clickable: canViewProfits,
            onClick: () => onNavigate({ page: 'profits', tab: 'ledger' }),
          },
          {
            id: 'bank-fees',
            title: 'العمولات البنكية',
            value: formatPiasters(summary.totalBankFeesPiasters),
            sub: `الربح بعد الخصم: ${formatPiasters(summary.netProfitAfterBankFeesPiasters)}`,
            breakdown:
              summary.totalOutgoingBankFeesPiasters !== 0
                ? [
                    {
                      label: 'صادر من الرصيد',
                      value: formatPiasters(summary.totalOutgoingBankFeesFromBalancePiasters),
                      tone: 'text-amber-700',
                    },
                    ...(summary.totalOutgoingBankFeesFromProfitPiasters !== 0
                      ? [
                          {
                            label: 'صادر من الربح',
                            value: formatPiasters(summary.totalOutgoingBankFeesFromProfitPiasters),
                            tone: 'text-indigo-700',
                          },
                        ]
                      : []),
                    { label: 'وارد للعرض', value: formatPiasters(summary.totalIncomingBankFeesPiasters), tone: 'text-slate-700' },
                    {
                      label: 'الربح بعد الخصم',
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
            sub: summary.overCollectedWarning ? 'تحذير: زيادة تحصيل تتطلب مراجعة' : 'المستحق مطروحاً منه المحصل',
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
            title: 'إجمالي صناديق التوفير',
            value: formatPiasters(savingsStats.totalBalance),
            sub:
              savingsStats.activeBoxes.length > 0
                ? `${savingsStats.activeBoxes.length} صندوق نشط · هذا الشهر: ${formatPiasters(savingsStats.totalMonthDeposits)}`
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

  return (
    <div className="space-y-6">
      {summary.overCollectedWarning && showProfitsSection && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-amber-900 text-sm">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
            <span>
              تنبيه مراجعة: إجمالي الربح المحصل يتجاوز إجمالي الربح المستحق بمقدار{' '}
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

      {kpiCards.length === 0 && !canViewWallets && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
          لم يتم تفعيل أقسام أخرى لعرض إحصائياتها في لوحة التحكم حالياً.
        </div>
      )}

      {/* Interactive Clickable KPI Cards */}
      {kpiCards.length > 0 && (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              disabled={!card.clickable}
              onClick={card.onClick}
              className={`text-right bg-white border border-slate-200 rounded-xl p-5 transition-colors flex flex-col justify-between gap-3 ${
                card.clickable ? 'hover:border-slate-400 hover:bg-slate-50/50 cursor-pointer' : 'opacity-80 cursor-default'
              }`}
            >
              <div className="flex items-center justify-between w-full">
                <span className="text-xs font-medium text-slate-500">{card.title}</span>
                <Icon className={`w-4 h-4 ${card.accent}`} />
              </div>
              <div className={`text-2xl font-bold font-mono-num ${card.accent}`}>{card.value}</div>
              <div className="flex items-end justify-between gap-2 w-full text-xs text-slate-500 pt-2 border-t border-slate-100">
                {card.breakdown ? (
                  <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] leading-snug">
                    {card.breakdown.map((item) => (
                      <span key={item.label} className="whitespace-nowrap">
                        {item.label}:{' '}
                        <strong className={`font-mono-num ${item.tone || 'text-slate-700'}`}>{item.value}</strong>
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="truncate">{card.sub}</span>
                )}
                {card.clickable && <ChevronLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />}
              </div>
            </button>
          );
        })}
      </div>
      )}

      {/* Savings Boxes Live Snapshot */}
      {canViewSavings && (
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
            <div className="flex items-center gap-4">
              {savingsStats.displayedBoxes.length > 0 && (
                <div className="text-xs text-slate-600">
                  الإجمالي:{' '}
                  <strong className="font-mono-num text-emerald-700">
                    {formatPiasters(savingsStats.totalBalance)}
                  </strong>
                </div>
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
                  monthDeposits: 0,
                  deductedFromProfit: 0,
                  movementCount: 0,
                };
                const hasTarget = box.targetAmountPiasters > 0;
                const progressPct = hasTarget
                  ? Math.min(100, Math.max(0, Math.round((st.balance / box.targetAmountPiasters) * 100)))
                  : 0;
                const autoMode = box.autoMode || (box.autoPercentThousandths > 0 ? 'percent' : 'none');
                const autoEnabled = autoMode !== 'none' && (box.autoEnabled !== undefined ? box.autoEnabled : true);
                const autoLabel =
                  autoMode === 'percent' && box.autoPercentThousandths > 0
                    ? `${formatPercentFromThousandths(box.autoPercentThousandths)} · ${SAVINGS_AUTO_SCHEDULE_LABELS[box.autoSchedule || 'per_deposit']}`
                    : autoMode === 'fixed' && Number(box.autoFixedPiasters || 0) > 0
                    ? `${formatPiasters(Number(box.autoFixedPiasters || 0))} · ${SAVINGS_AUTO_SCHEDULE_LABELS[box.autoSchedule || 'per_deposit']}`
                    : '';

                return (
                  <button
                    key={box.id}
                    type="button"
                    onClick={() => onNavigate({ page: 'savings' })}
                    className={`text-right rounded-xl border p-4 transition-colors cursor-pointer flex flex-col justify-between gap-3 ${
                      box.isActive
                        ? 'bg-slate-50/50 border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/20'
                        : 'bg-slate-50/70 border-slate-200 opacity-75 hover:opacity-100'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-slate-500">
                          {SAVINGS_CATEGORY_LABELS[box.category]}
                          {!box.isActive ? ' · مؤرشف' : ''}
                        </div>
                        <div className="text-base font-bold text-slate-900 truncate mt-0.5 flex items-center gap-1.5">
                          <span className="truncate">{box.name}</span>
                          {box.isLocked && <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                        </div>
                      </div>
                      <div className="text-left shrink-0">
                        <div className="text-[11px] text-slate-500">الرصيد المتاح</div>
                        <div className="text-xl font-bold font-mono-num text-emerald-700">
                          {formatPiasters(st.balance)}
                        </div>
                      </div>
                    </div>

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
                            {formatPiasters(st.monthDeposits)}
                          </strong>
                        </span>
                        <span className="font-mono-num text-slate-500">{st.movementCount} حركة</span>
                      </div>
                      {autoLabel && (
                        <span className={autoEnabled ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                          {autoEnabled ? `تلقائي: ${autoLabel}` : `متوقف: ${autoLabel}`}
                        </span>
                      )}
                    </div>
                  </button>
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
            <div className="flex items-center gap-4">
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
              return (
                <button
                  key={bal.key}
                  type="button"
                  onClick={() => onNavigate({ page: 'limits', direction: 'receive' })}
                  className="text-right rounded-xl border border-slate-200 bg-slate-50/50 hover:border-teal-400 hover:bg-teal-50/20 p-4 transition-colors cursor-pointer flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ChannelBrandIcon channel={bal.channel} size="sm" framed />
                      <div className="min-w-0">
                        <div dir="ltr" className="font-mono-num text-sm font-bold text-slate-900 inline-block truncate">
                          {bal.walletNumberDisplay}
                        </div>
                        {bal.linkedWalletNames.length > 0 && (
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {bal.linkedWalletNames.join('، ')}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-left shrink-0">
                      <div className="text-[10px] text-slate-500">المتبقي الفعلي</div>
                      <div
                        className={`text-lg font-bold font-mono-num ${
                          remaining < 0 ? 'text-rose-700' : 'text-teal-700'
                        }`}
                      >
                        {formatPiasters(remaining)}
                      </div>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono-num text-slate-600">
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
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Wallets Live Snapshot */}
      {canViewWallets && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-slate-700" />
              <h2 className="text-base font-bold text-slate-900">أرصدة المحافظ والحسابات</h2>
            </div>
            <button
              onClick={() => onNavigate({ page: 'wallets' })}
              className="text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
            >
              {canManageWallets ? 'إدارة وكشف حركة الحسابات ←' : 'عرض وكشف حركة الحسابات ←'}
            </button>
          </div>
          <div className="overflow-x-auto">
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
                      {canViewProfitTotals && w.totalOutgoingBankFeesFromProfitPiasters !== 0 && (
                        <div className="text-[11px] text-slate-500 font-normal mt-0.5">
                          {w.totalOutgoingBankFeesFromBalancePiasters !== 0
                            ? `من الرصيد: ${formatPiasters(w.totalOutgoingBankFeesFromBalancePiasters)} · `
                            : ''}
                          <span className="text-indigo-700">
                            من الربح: {formatPiasters(w.totalOutgoingBankFeesFromProfitPiasters)}
                          </span>
                        </div>
                      )}
                    </td>
                    {canViewProfitTotals && (
                      <td className="px-4 py-3 font-mono-num text-indigo-700">
                        <div>{formatPiasters(w.totalProfitDuePiasters)}</div>
                        {w.totalOutgoingBankFeesFromProfitPiasters !== 0 && (
                          <div className="text-[11px] text-slate-500 font-normal mt-0.5">
                            الأصل: {formatPiasters(w.grossProfitDuePiasters)}
                          </div>
                        )}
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
    </div>
  );
};
