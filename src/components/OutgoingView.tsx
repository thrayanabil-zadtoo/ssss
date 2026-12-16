import React, { useMemo, useState } from 'react';
import { Download, Plus, Printer, Search } from 'lucide-react';
import { exportToExcel, type PrintableReportData } from '../lib/exportUtils.ts';
import { formatPiasters, parseEgpToPiasters } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  CHANNEL_LABELS,
  type AuthUser,
  type OutgoingTransaction,
  type TransferChannel,
  type WalletRecord,
} from '../shared/types.ts';
import { OutgoingDetailModal } from './TransactionModals.tsx';

interface OutgoingViewProps {
  user: AuthUser;
  transactions: OutgoingTransaction[];
  wallets: WalletRecord[];
  initialStatusFilter?: 'all' | 'approved' | 'pending';
  onOpenNewOutgoing: () => void;
  onRefresh: () => void;
  onPrintReport: (report: PrintableReportData) => void;
}

const PAGE_SIZE = 25;

export const OutgoingView: React.FC<OutgoingViewProps> = ({
  user,
  transactions,
  wallets,
  initialStatusFilter = 'approved',
  onOpenNewOutgoing,
  onRefresh,
  onPrintReport,
}) => {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [walletFilter, setWalletFilter] = useState<string>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'approved' | 'pending'>(initialStatusFilter);
  const [minAmountStr, setMinAmountStr] = useState('');
  const [maxAmountStr, setMaxAmountStr] = useState('');
  const [page, setPage] = useState(1);
  const [selectedTx, setSelectedTx] = useState<OutgoingTransaction | null>(null);

  const totalAllTimeOutgoing = useMemo(
    () => transactions.filter((t) => t.status === 'approved').reduce((acc, t) => acc + t.amountPiasters, 0),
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
      const d = t.txDateCairo.slice(0, 10);
      if (dateFrom && d < dateFrom) return false;
      if (dateTo && d > dateTo) return false;
      if (minP !== null && Number.isInteger(minP) && Math.abs(t.amountPiasters) < minP) return false;
      if (maxP !== null && Number.isInteger(maxP) && Math.abs(t.amountPiasters) > maxP) return false;
      if (q) {
        const hay = `${t.txCode} ${t.recipientName} ${t.recipientPhone} ${t.referenceNumber} ${t.walletName} ${t.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, search, statusFilter, walletFilter, channelFilter, dateFrom, dateTo, minAmountStr, maxAmountStr]);

  const filteredApprovedTotal = useMemo(
    () => filtered.filter((t) => t.status === 'approved').reduce((acc, t) => acc + t.amountPiasters, 0),
    [filtered]
  );

  const uniqueRecipientsCount = useMemo(() => {
    const s = new Set(filtered.filter((t) => t.entryKind === 'normal').map((t) => `${t.recipientName}|${t.recipientPhone}`));
    return s.size;
  }, [filtered]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const canCreate = userHasPermission(user, 'op.outgoing.create');
  const canExport = userHasPermission(user, 'view.reports') || userHasPermission(user, 'view.outgoing');

  const exportHeaders = [
    'رقم العملية',
    'التاريخ والوقت',
    'اسم المستلم',
    'هاتف المستلم',
    'المبلغ المحول (ج.م)',
    'وسيلة التحويل',
    'الحساب المصدر',
    'الرقم المرجعي',
    'الحالة',
    'المسجل',
  ];

  const buildRows = () =>
    filtered.map((t) => [
      t.txCode,
      t.txDateCairo,
      t.recipientName,
      t.recipientPhone || '—',
      formatPiasters(t.amountPiasters, false),
      CHANNEL_LABELS[t.channel],
      t.walletName,
      t.referenceNumber || '—',
      t.entryKind === 'reversal' ? 'قيد عكسي' : t.status === 'approved' ? 'معتمدة' : 'معلقة',
      t.createdByUsername,
    ]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الصادر (الفلتر الحالي)</div>
          <div className="text-xl font-bold text-rose-700 font-mono-num mt-1">{formatPiasters(filteredApprovedTotal)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الصادر منذ بداية العمل</div>
          <div className="text-xl font-bold text-slate-900 font-mono-num mt-1">{formatPiasters(totalAllTimeOutgoing)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">عدد التحويلات</div>
          <div className="text-xl font-bold text-slate-900 font-mono-num mt-1">{filtered.length}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">عدد المستلمين</div>
          <div className="text-xl font-bold text-slate-900 font-mono-num mt-1">{uniqueRecipientsCount}</div>
        </div>
      </div>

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
              placeholder="بحث برقم العملية، اسم المستلم، الهاتف، أو الرقم المرجعي..."
              className="w-full pr-10 pl-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <>
                <button
                  onClick={() => exportToExcel('تفاصيل الصادر', 'tahweelat_outgoing', exportHeaders, buildRows())}
                  className="px-3.5 py-2 text-xs font-medium border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تصدير Excel</span>
                </button>
                <button
                  onClick={() =>
                    onPrintReport({
                      title: 'تقرير التحويلات الصادرة',
                      subtitle: `عدد التحويلات: ${filtered.length}`,
                      generatedAt: new Date().toLocaleString('ar-EG'),
                      summaryPairs: [
                        { label: 'إجمالي الصادر (الفلتر)', value: formatPiasters(filteredApprovedTotal) },
                        { label: 'عدد المستلمين', value: String(uniqueRecipientsCount) },
                      ],
                      headers: exportHeaders,
                      rows: buildRows(),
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
                onClick={onOpenNewOutgoing}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>تسجيل صادر</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-slate-100">
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg" />
          <select value={walletFilter} onChange={(e) => setWalletFilter(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
            <option value="all">كل المحافظ المصدر</option>
            {wallets.map((w) => (
              <option key={w.id} value={String(w.id)}>
                {w.name}
              </option>
            ))}
          </select>
          <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
            <option value="all">كل وسائل التحويل</option>
            {(Object.keys(CHANNEL_LABELS) as TransferChannel[]).map((c) => (
              <option key={c} value={c}>
                {CHANNEL_LABELS[c]}
              </option>
            ))}
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as any)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white">
            <option value="approved">المعتمدة فقط</option>
            <option value="pending">المعلقة للاعتماد</option>
            <option value="all">جميع الحالات</option>
          </select>
          <div className="flex gap-1">
            <input type="text" placeholder="من ج.م" value={minAmountStr} onChange={(e) => setMinAmountStr(e.target.value)} className="w-1/2 px-2 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg" />
            <input type="text" placeholder="إلى ج.م" value={maxAmountStr} onChange={(e) => setMaxAmountStr(e.target.value)} className="w-1/2 px-2 py-1.5 text-xs font-mono-num border border-slate-300 rounded-lg" />
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-right font-medium px-3 py-3">رقم العملية</th>
                <th className="text-right font-medium px-3 py-3">التاريخ والوقت</th>
                <th className="text-right font-medium px-3 py-3">المستلم</th>
                <th className="text-right font-medium px-3 py-3">هاتف المستلم</th>
                <th className="text-right font-medium px-3 py-3">المبلغ المحول</th>
                <th className="text-right font-medium px-3 py-3">وسيلة التحويل</th>
                <th className="text-right font-medium px-3 py-3">الحساب المصدر</th>
                <th className="text-right font-medium px-3 py-3">الرقم المرجعي</th>
                <th className="text-right font-medium px-3 py-3">الحالة</th>
                <th className="text-right font-medium px-3 py-3">المسجل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-12 text-center text-slate-500">
                    لا توجد تحويلات صادرة مطابقة للبحث الحالي.
                  </td>
                </tr>
              ) : (
                pagedRows.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => setSelectedTx(t)}
                    className={`hover:bg-slate-50 cursor-pointer transition-colors ${t.entryKind === 'reversal' ? 'bg-amber-50/40' : ''}`}
                  >
                    <td className="px-3 py-3 font-mono-num font-semibold text-slate-900 whitespace-nowrap">{t.txCode}</td>
                    <td className="px-3 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">{t.txDateCairo}</td>
                    <td className="px-3 py-3 font-medium text-slate-900">{t.recipientName}</td>
                    <td className="px-3 py-3 font-mono-num text-xs text-slate-600">{t.recipientPhone || '—'}</td>
                    <td className={`px-3 py-3 font-mono-num font-bold whitespace-nowrap ${t.amountPiasters < 0 ? 'text-amber-700' : 'text-rose-700'}`}>
                      {formatPiasters(t.amountPiasters)}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-700">{CHANNEL_LABELS[t.channel]}</td>
                    <td className="px-3 py-3 text-xs text-slate-700">{t.walletName}</td>
                    <td className="px-3 py-3 font-mono-num text-xs text-slate-600">{t.referenceNumber || '—'}</td>
                    <td className="px-3 py-3 text-xs whitespace-nowrap">
                      {t.entryKind === 'reversal' ? (
                        <span className="text-amber-800 font-medium">قيد عكسي</span>
                      ) : t.status === 'approved' ? (
                        <span className="text-emerald-700 font-medium">{t.hasReversal ? 'معتمدة (معكوسة)' : 'معتمدة'}</span>
                      ) : (
                        <span className="text-amber-700 font-medium">معلقة</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-slate-600">{t.createdByUsername}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-xs sm:text-sm">
              <tr>
                <td colSpan={4} className="px-3 py-3 text-slate-800">
                  الإجمالي للنتائج الظاهرة ({filtered.length} تحويل)
                </td>
                <td className="px-3 py-3 font-mono-num text-rose-700">{formatPiasters(filteredApprovedTotal)}</td>
                <td colSpan={5} />
              </tr>
            </tfoot>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 text-xs text-slate-600">
            <span>
              صفحة {safePage} من {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <button disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} className="px-3 py-1 border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer">
                السابق
              </button>
              <button disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)} className="px-3 py-1 border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer">
                التالي
              </button>
            </div>
          </div>
        )}
      </div>

      {selectedTx && (
        <OutgoingDetailModal
          tx={selectedTx}
          allOutgoing={transactions}
          user={user}
          onClose={() => setSelectedTx(null)}
          onUpdated={onRefresh}
        />
      )}
    </div>
  );
};
