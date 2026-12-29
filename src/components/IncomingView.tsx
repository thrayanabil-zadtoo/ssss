import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Clock, Download, Plus, Printer, Search, Share2 } from 'lucide-react';
import { exportToExcel, type PrintableReportData } from '../lib/exportUtils.ts';
import { isInternalTransfer } from '../shared/internalTransfer.ts';
import { isLimitChannel, resolveTxLimitWalletNumber } from '../shared/limits.ts';
import { formatPercentFromThousandths, formatPiasters, getCairoNow, parseEgpToPiasters } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  CHANNEL_LABELS,
  PROFIT_METHOD_LABELS,
  type AuthUser,
  type IncomingTransaction,
  type ProfitMethod,
  type TransferChannel,
  type WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';
import { PaginationBar } from './Pagination.tsx';
import { QuickDateFilterBar } from './QuickDateFilterBar.tsx';
import { ShareReceiptModal } from './ShareReceiptModal.tsx';
import { IncomingDetailModal } from './TransactionModals.tsx';

interface IncomingViewProps {
  user: AuthUser;
  transactions: IncomingTransaction[];
  wallets: WalletRecord[];
  initialStatusFilter?: 'all' | 'approved' | 'pending';
  onOpenNewIncoming: () => void;
  onRefresh: () => void;
  onPrintReport: (report: PrintableReportData) => void;
}

const DEFAULT_PAGE_SIZE = 25;

export const IncomingView: React.FC<IncomingViewProps> = ({
  user,
  transactions,
  wallets,
  initialStatusFilter = 'approved',
  onOpenNewIncoming,
  onRefresh,
  onPrintReport,
}) => {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [walletFilter, setWalletFilter] = useState<string>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [profitFilter, setProfitFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'approved' | 'pending'>(initialStatusFilter);
  const [minAmountStr, setMinAmountStr] = useState('');
  const [maxAmountStr, setMaxAmountStr] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [selectedTx, setSelectedTx] = useState<IncomingTransaction | null>(null);
  const [selectedTxMode, setSelectedTxMode] = useState<'view' | 'editLimitWallet'>('view');
  const [receiptTx, setReceiptTx] = useState<IncomingTransaction | null>(null);

  const walletsById = useMemo(() => {
    const m = new Map<number, WalletRecord>();
    for (const w of wallets) m.set(w.id, w);
    return m;
  }, [wallets]);

  useEffect(() => {
    setStatusFilter(initialStatusFilter);
    setPage(1);
  }, [initialStatusFilter]);

  const totalAllTimeIncoming = useMemo(
    () => transactions.filter((t) => t.status === 'approved').reduce((acc, t) => acc + t.amountPiasters, 0),
    [transactions]
  );

  const currentCairoYear = getCairoNow().cairoDate.slice(0, 4);

  const pendingCount = useMemo(
    () => transactions.filter((t) => t.status === 'pending').length,
    [transactions]
  );

  const pending2026Count = useMemo(
    () =>
      transactions.filter((t) => {
        if (t.status !== 'pending') return false;
        const yr = String(t.txDateCairo || '').slice(0, 4);
        return /^\d{4}$/.test(yr) && yr <= '2026';
      }).length,
    [transactions]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const minP = minAmountStr.trim() ? parseEgpToPiasters(minAmountStr) : null;
    const maxP = maxAmountStr.trim() ? parseEgpToPiasters(maxAmountStr) : null;

    return transactions.filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (walletFilter !== 'all' && String(t.walletId) !== walletFilter) return false;
      if (channelFilter !== 'all' && t.channel !== channelFilter) return false;
      if (profitFilter !== 'all' && t.profitMethod !== profitFilter) return false;
      const d = t.txDateCairo.slice(0, 10);
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      if (minP !== null && Number.isInteger(minP) && Math.abs(t.amountPiasters) < minP) return false;
      if (maxP !== null && Number.isInteger(maxP) && Math.abs(t.amountPiasters) > maxP) return false;
      if (q) {
        const hay = `${t.txCode} ${t.senderName} ${t.senderPhone} ${t.limitWalletNumber || ''} ${t.referenceNumber} ${t.walletName} ${t.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, search, statusFilter, walletFilter, channelFilter, profitFilter, dateFrom, dateTo, minAmountStr, maxAmountStr]);

  const filteredApprovedAmount = useMemo(
    () => filtered.filter((t) => t.status === 'approved').reduce((acc, t) => acc + t.amountPiasters, 0),
    [filtered]
  );
  const filteredApprovedProfit = useMemo(
    () => filtered.filter((t) => t.status === 'approved').reduce((acc, t) => acc + t.profitPiasters, 0),
    [filtered]
  );
  const filteredApprovedBankFees = useMemo(
    () => filtered.filter((t) => t.status === 'approved').reduce((acc, t) => acc + Number(t.bankFeePiasters || 0), 0),
    [filtered]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const canCreate = userHasPermission(user, 'op.incoming.create');
  const canEditApproved = userHasPermission(user, 'op.incoming.approve') || userHasPermission(user, 'fin.tx.correct');
  const canEditWalletRow = (t: IncomingTransaction) =>
    t.entryKind === 'normal' && !t.hasReversal && (canEditApproved || (t.status === 'pending' && canCreate));
  const canExport = userHasPermission(user, 'view.reports') || userHasPermission(user, 'view.incoming');

  const buildRowsForExport = () =>
    filtered.map((t) => [
      t.txCode,
      t.txDateCairo,
      t.senderName || '—',
      t.senderPhone || '—',
      formatPiasters(t.amountPiasters, false),
      CHANNEL_LABELS[t.channel],
      t.walletName,
      resolveTxLimitWalletNumber(t, walletsById).display || '—',
      t.referenceNumber || '—',
      PROFIT_METHOD_LABELS[t.profitMethod],
      t.profitMethod === 'percentage' ? formatPercentFromThousandths(t.profitPercentThousandths) : '—',
      t.profitMethod === 'fixed' ? formatPiasters(t.profitFixedPiasters, false) : '—',
      formatPiasters(t.profitPiasters, false),
      formatPiasters(Number(t.bankFeePiasters || 0), false),
      t.entryKind === 'reversal' ? 'قيد عكسي' : t.status === 'approved' ? 'معتمدة' : 'معلقة',
      t.createdByUsername,
    ]);

  const exportHeaders = [
    'رقم العملية',
    'التاريخ والوقت',
    'المرسل',
    'هاتف المرسل',
    'مبلغ الوارد (ج.م)',
    'وسيلة الاستلام',
    'الحساب المستلم',
    'رقم المحفظة',
    'الرقم المرجعي',
    'طريقة الربح',
    'النسبة',
    'الربح الثابت',
    'الربح الفعلي (ج.م)',
    'عمولة البنك (ج.م)',
    'الحالة',
    'المسجل',
  ];

  return (
    <div className="space-y-5">
      {/* Top Summary Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الوارد (الفلتر الحالي)</div>
          <div className="text-xl font-bold text-emerald-700 font-mono-num mt-1 privacy-mask">{formatPiasters(filteredApprovedAmount)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الوارد منذ بداية العمل</div>
          <div className="text-xl font-bold text-slate-900 font-mono-num mt-1 privacy-mask">{formatPiasters(totalAllTimeIncoming)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي أرباح الوارد (الفلتر الحالي)</div>
          <div className="text-xl font-bold text-indigo-700 font-mono-num mt-1 privacy-mask">{formatPiasters(filteredApprovedProfit)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">عدد عمليات الاستلام</div>
          <div className="text-xl font-bold text-slate-900 font-mono-num mt-1">{filtered.length}</div>
        </div>
      </div>

      {/* Pending Incoming Quick Banner */}
      {pendingCount > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs sm:text-sm text-amber-900">
              <Clock className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                يوجد <strong className="font-mono-num">{pendingCount}</strong> عملية وارد <strong>في الانتظار</strong> (يمكنك التعديل أو الحذف أو الاعتماد — وسيُعتمد وقت الانتظار الأصلي داخل نفس السنة).
              </span>
            </div>
            {statusFilter === 'pending' ? (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('approved');
                  setPage(1);
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg cursor-pointer"
              >
                العودة للمعتمدة
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('pending');
                  setPage(1);
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
              >
                عرض الانتظار ({pendingCount})
              </button>
            )}
          </div>

          {pending2026Count > 0 && (
            <div className="flex items-start gap-2 rounded-lg bg-white/80 border border-amber-300/90 px-3 py-2 text-xs text-amber-950 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                <strong>تنبيه ترحيل 2026 ← 2027:</strong>{' '}
                يوجد <strong className="font-mono-num">{pending2026Count}</strong> عملية وارد في الانتظار مسجّلة في عام 2026.
                {currentCairoYear >= '2027'
                  ? ` عند اعتمادها الآن في عام ${currentCairoYear} ستدخل تلقائياً في خزنة عام ${currentCairoYear} مع خصم العمولات بشكل طبيعي، وتُدرج في إحصائيات عام ${currentCairoYear}.`
                  : ' إذا دخل عام 2027 وهي ما زالت في الانتظار ثم تم اعتمادها، فستدخل تلقائياً في خزنة عام 2027 مع خصم العمولات بشكل طبيعي، وتُدرج في إحصائيات عام 2027.'}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Filters & Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="بحث برقم العملية، اسم المرسل، رقم الهاتف، رقم المحفظة، أو الرقم المرجعي..."
              className="w-full pr-10 pl-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <>
                <button
                  onClick={() => exportToExcel('تفاصيل الوارد', 'tahweelat_incoming', exportHeaders, buildRowsForExport())}
                  className="px-3.5 py-2 text-xs font-medium border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير Excel</span>
                </button>
                <button
                  onClick={() =>
                    onPrintReport({
                      title: 'تقرير تفاصيل الوارد',
                      subtitle: `عدد العمليات: ${filtered.length}`,
                      generatedAt: new Date().toLocaleString('ar-EG'),
                      summaryPairs: [
                        { label: 'إجمالي الوارد (الفلتر)', value: formatPiasters(filteredApprovedAmount) },
                        { label: 'إجمالي الأرباح (الفلتر)', value: formatPiasters(filteredApprovedProfit) },
                      ],
                      headers: exportHeaders,
                      rows: buildRowsForExport(),
                    })
                  }
                  className="px-3.5 py-2 text-xs font-medium border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة / PDF</span>
                </button>
              </>
            )}
            {canCreate && (
              <button
                onClick={onOpenNewIncoming}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة وارد</span>
              </button>
            )}
          </div>
        </div>

        <div className="pt-2 border-t border-slate-100">
          <QuickDateFilterBar
            dateFrom={dateFrom}
            dateTo={dateTo}
            onSelectRange={(from, to) => {
              setDateFrom(from);
              setDateTo(to);
              setPage(1);
            }}
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            aria-label="من تاريخ"
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            aria-label="إلى تاريخ"
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
          />
          <select
            value={walletFilter}
            onChange={(e) => {
              setWalletFilter(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">كل المحافظ والحسابات</option>
            {wallets.map((w) => (
              <option key={w.id} value={String(w.id)}>
                {w.name}
              </option>
            ))}
          </select>
          <select
            value={channelFilter}
            onChange={(e) => {
              setChannelFilter(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">كل وسائل الاستلام</option>
            {(Object.keys(CHANNEL_LABELS) as TransferChannel[]).map((c) => (
              <option key={c} value={c}>
                {CHANNEL_LABELS[c]}
              </option>
            ))}
          </select>
          <select
            value={profitFilter}
            onChange={(e) => {
              setProfitFilter(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="all">كل طرق الربح</option>
            {(Object.keys(PROFIT_METHOD_LABELS) as ProfitMethod[]).map((m) => (
              <option key={m} value={m}>
                {PROFIT_METHOD_LABELS[m]}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as any);
              setPage(1);
            }}
            className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
          >
            <option value="approved">المعتمدة فقط</option>
            <option value="pending">المعلقة للاعتماد</option>
            <option value="all">جميع الحالات</option>
          </select>
          <div className="flex gap-1">
            <input
              type="text"
              placeholder="من ج.م"
              value={minAmountStr}
              onChange={(e) => setMinAmountStr(e.target.value)}
              className="w-1/2 px-2 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="إلى ج.م"
              value={maxAmountStr}
              onChange={(e) => setMaxAmountStr(e.target.value)}
              className="w-1/2 px-2 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg"
            />
          </div>
        </div>
      </div>

      {/* Incoming Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-right font-medium px-3 py-3">رقم العملية</th>
                <th className="text-right font-medium px-3 py-3">التاريخ والوقت</th>
                <th className="text-right font-medium px-3 py-3">المرسل</th>
                <th className="text-right font-medium px-3 py-3">مبلغ الوارد</th>
                <th className="text-right font-medium px-3 py-3">الوسيلة / الحساب</th>
                <th className="text-right font-medium px-3 py-3">الرقم المرجعي</th>
                <th className="text-right font-medium px-3 py-3">طريقة الربح</th>
                <th className="text-right font-medium px-3 py-3">النسبة / الثابت</th>
                <th className="text-right font-medium px-3 py-3">الربح الفعلي</th>
                <th className="text-right font-medium px-3 py-3">عمولة البنك</th>
                <th className="text-right font-medium px-3 py-3">الحالة</th>
                <th className="text-right font-medium px-3 py-3">المسجل</th>
                <th className="text-center font-medium px-2 py-3">إيصال</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={13} className="px-4 py-12 text-center text-slate-500">
                    لا توجد عمليات وارد مطابقة للبحث الحالي.
                  </td>
                </tr>
              ) : (
                pagedRows.map((t) => {
                  const resolvedWallet = resolveTxLimitWalletNumber(t, walletsById);
                  return (
                  <tr
                    key={t.id}
                    onClick={() => {
                      setSelectedTxMode('view');
                      setSelectedTx(t);
                    }}
                    className={`hover:bg-slate-50 cursor-pointer transition-colors ${
                      t.status === 'pending'
                        ? 'bg-amber-50/50'
                        : t.entryKind === 'reversal'
                        ? 'bg-amber-50/40'
                        : isInternalTransfer(t)
                        ? 'bg-indigo-50/35'
                        : ''
                    }`}
                  >
                    <td className="px-3 py-3 font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                      <div>{t.txCode}</div>
                      {isInternalTransfer(t) && (
                        <div className="mt-1 inline-block px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-sans font-bold">
                          تحويل داخلي
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">{t.txDateCairo}</td>
                    <td className="px-3 py-3 text-slate-800">
                      <div>{t.senderName || '—'}</div>
                      {t.senderPhone && <div className="text-xs text-slate-500 font-mono-num">{t.senderPhone}</div>}
                    </td>
                    <td className={`px-3 py-3 font-mono-num font-bold whitespace-nowrap privacy-mask ${t.amountPiasters < 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {formatPiasters(t.amountPiasters)}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-700">
                      <div className="flex items-center gap-1.5">
                        {isLimitChannel(t.channel) && <ChannelBrandIcon channel={t.channel} size="xs" />}
                        <span className={t.channel === 'vodafone_cash' ? 'font-semibold text-rose-700' : t.channel === 'instapay' ? 'font-semibold text-violet-700' : ''}>
                          {CHANNEL_LABELS[t.channel]}
                        </span>
                      </div>
                      <div className="text-slate-500">{t.walletName}</div>
                      {resolvedWallet.source !== 'none' ? (
                        <div dir="ltr" className="text-[11px] text-slate-500 font-mono-num inline-block mt-0.5">
                          {resolvedWallet.display}
                        </div>
                      ) : isLimitChannel(t.channel) && canEditWalletRow(t) ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTxMode('editLimitWallet');
                            setSelectedTx(t);
                          }}
                          className="text-[11px] text-amber-800 hover:text-amber-950 underline underline-offset-2 mt-0.5 block cursor-pointer"
                        >
                          إضافة رقم محفظة
                        </button>
                      ) : null}
                    </td>
                    <td className="px-3 py-3 font-mono-num text-xs text-slate-600">{t.referenceNumber || '—'}</td>
                    <td className="px-3 py-3 text-xs text-slate-700">{PROFIT_METHOD_LABELS[t.profitMethod]}</td>
                    <td className="px-3 py-3 font-mono-num text-xs text-slate-700">
                      {t.profitMethod === 'percentage'
                        ? formatPercentFromThousandths(t.profitPercentThousandths)
                        : t.profitMethod === 'fixed'
                        ? formatPiasters(t.profitFixedPiasters)
                        : '0'}
                    </td>
                    <td className={`px-3 py-3 font-mono-num font-bold whitespace-nowrap privacy-mask ${t.profitPiasters < 0 ? 'text-amber-700' : 'text-indigo-700'}`}>
                      {formatPiasters(t.profitPiasters)}
                    </td>
                    <td className="px-3 py-3 font-mono-num text-xs text-amber-700 whitespace-nowrap privacy-mask">
                      {Number(t.bankFeePiasters || 0) !== 0 ? formatPiasters(Number(t.bankFeePiasters || 0)) : '—'}
                    </td>
                    <td className="px-3 py-3 text-xs whitespace-nowrap">
                      {t.entryKind === 'reversal' ? (
                        <span className="text-amber-800 font-medium">قيد عكسي</span>
                      ) : t.status === 'approved' ? (
                        <span className="text-emerald-700 font-medium">{t.hasReversal ? 'معتمدة (معكوسة)' : 'معتمدة'}</span>
                      ) : (
                        <div className="inline-flex flex-col items-start gap-0.5">
                          <span className="text-amber-700 font-medium">معلقة</span>
                          {String(t.txDateCairo || '').slice(0, 4) <= '2026' && /^\d{4}$/.test(String(t.txDateCairo || '').slice(0, 4)) && (
                            <span className="text-[10px] font-bold text-amber-900 bg-amber-100 border border-amber-300 rounded px-1.5 py-0.5">
                              انتظار {String(t.txDateCairo || '').slice(0, 4)}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-600">{t.createdByUsername}</td>
                    <td className="px-2 py-3 text-center">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setReceiptTx(t);
                        }}
                        title="مشاركة إيصال العملية"
                        aria-label={`مشاركة إيصال ${t.txCode}`}
                        className="p-1.5 text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg cursor-pointer transition-colors"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
            <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-xs sm:text-sm">
              <tr>
                <td colSpan={3} className="px-3 py-3 text-slate-800">
                  الإجمالي للنتائج الظاهرة ({filtered.length} عملية)
                </td>
                <td className="px-3 py-3 font-mono-num text-emerald-700 privacy-mask">{formatPiasters(filteredApprovedAmount)}</td>
                <td colSpan={4} />
                <td className="px-3 py-3 font-mono-num text-indigo-700 privacy-mask">{formatPiasters(filteredApprovedProfit)}</td>
                <td className="px-3 py-3 font-mono-num text-amber-700 privacy-mask">{formatPiasters(filteredApprovedBankFees)}</td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Pagination */}
        <PaginationBar
          currentPage={safePage}
          totalItems={filtered.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
          itemLabel="عملية وارد"
        />
      </div>

      {selectedTx && (
        <IncomingDetailModal
          key={`${selectedTx.id}-${selectedTxMode}`}
          tx={selectedTx}
          allIncoming={transactions}
          wallets={wallets}
          user={user}
          initialMode={selectedTxMode}
          onClose={() => {
            setSelectedTx(null);
            setSelectedTxMode('view');
          }}
          onUpdated={onRefresh}
        />
      )}
      {receiptTx && (
        <ShareReceiptModal
          payload={{ kind: 'incoming', tx: receiptTx }}
          onClose={() => setReceiptTx(null)}
        />
      )}
    </div>
  );
};
