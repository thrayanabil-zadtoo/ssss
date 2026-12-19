import React from 'react';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Banknote, ChevronLeft, Coins, Landmark, TrendingUp, Wallet } from 'lucide-react';
import { formatPiasters } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import { CHANNEL_LABELS, type AuthUser, type DashboardSummary, type WalletRecord } from '../shared/types.ts';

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
  onNavigate: (target: NavTarget) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  summary,
  canViewProfitTotals,
  wallets,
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
              summary.totalOutgoingBankFeesFromProfitPiasters !== 0
                ? `الأصل ${formatPiasters(summary.grossProfitDuePiasters)} · خصم بنك: -${formatPiasters(summary.totalOutgoingBankFeesFromProfitPiasters)}`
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
