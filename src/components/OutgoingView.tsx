import React, { useEffect, useMemo, useState } from 'react';
import { Download, Link2, Pencil, Plus, Printer, Search, Share2, Unlink, X } from 'lucide-react';
import { exportToExcel, type PrintableReportData } from '../lib/exportUtils.ts';
import { isInternalTransfer } from '../shared/internalTransfer.ts';
import { isLimitChannel, resolveTxLimitWalletNumber } from '../shared/limits.ts';
import { formatPiasters, parseEgpToPiasters } from '../shared/money.ts';
import {
  getLinkGroupsStorageKey,
  readStoredLinkGroups,
  resolveOutgoingLinkGroups,
  type OutgoingLinkGroup,
  type ResolvedLinkGroup,
} from '../shared/outgoingLinkGroups.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  BANK_FEE_SOURCE_LABELS,
  CHANNEL_LABELS,
  type AuthUser,
  type BankFeeSource,
  type OutgoingTransaction,
  type TransferChannel,
  type WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';
import { QuickDateFilterBar } from './QuickDateFilterBar.tsx';
import { ShareReceiptModal } from './ShareReceiptModal.tsx';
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
  const [selectedTxMode, setSelectedTxMode] = useState<'view' | 'editBankFee' | 'editLimitWallet'>('view');
  const [manualGroups, setManualGroups] = useState<OutgoingLinkGroup[]>(() => readStoredLinkGroups(user.workspaceId));
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [groupLabelInput, setGroupLabelInput] = useState('');
  const [receiptTx, setReceiptTx] = useState<OutgoingTransaction | null>(null);

  useEffect(() => {
    setManualGroups(readStoredLinkGroups(user.workspaceId));
    setSelectedIds([]);
  }, [user.workspaceId]);

  const persistManualGroups = (next: OutgoingLinkGroup[]) => {
    setManualGroups(next);
    try {
      window.localStorage.setItem(getLinkGroupsStorageKey(user.workspaceId), JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  const walletsById = useMemo(() => {
    const m = new Map<number, WalletRecord>();
    for (const w of wallets) m.set(w.id, w);
    return m;
  }, [wallets]);

  useEffect(() => {
    setStatusFilter(initialStatusFilter);
    setPage(1);
  }, [initialStatusFilter]);

  const totalAllTimeOutgoing = useMemo(
    () => transactions.filter((t) => t.status === 'approved').reduce((acc, t) => acc + t.amountPiasters, 0),
    [transactions]
  );

  const totalAllTimeBankFees = useMemo(
    () => transactions.filter((t) => t.status === 'approved').reduce((acc, t) => acc + Number(t.bankFeePiasters || 0), 0),
    [transactions]
  );

  const totalAllTimeBankFeesFromBalance = totalAllTimeBankFees;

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
        const hay = `${t.txCode} ${t.recipientName} ${t.recipientPhone} ${t.limitWalletNumber || ''} ${t.referenceNumber} ${t.walletName} ${t.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, search, statusFilter, walletFilter, channelFilter, dateFrom, dateTo, minAmountStr, maxAmountStr]);

  const filteredApprovedTotal = useMemo(
    () => filtered.filter((t) => t.status === 'approved').reduce((acc, t) => acc + t.amountPiasters, 0),
    [filtered]
  );

  const filteredApprovedBankFees = useMemo(
    () => filtered.filter((t) => t.status === 'approved').reduce((acc, t) => acc + Number(t.bankFeePiasters || 0), 0),
    [filtered]
  );

  const filteredApprovedBankFeesFromBalance = filteredApprovedBankFees;
  const filteredApprovedMainDeducted = filteredApprovedTotal + filteredApprovedBankFeesFromBalance;

  const uniqueRecipientsCount = useMemo(() => {
    const s = new Set(filtered.filter((t) => t.entryKind === 'normal').map((t) => `${t.recipientName}|${t.recipientPhone}`));
    return s.size;
  }, [filtered]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const txById = useMemo(() => {
    const m = new Map<number, OutgoingTransaction>();
    for (const t of transactions) m.set(t.id, t);
    return m;
  }, [transactions]);

  const resolvedLinkGroups = useMemo<ResolvedLinkGroup[]>(
    () => resolveOutgoingLinkGroups(transactions, manualGroups),
    [transactions, manualGroups]
  );

  const txGroupInfoMap = useMemo(() => {
    const m = new Map<number, { label: string; groupIndex: number; source: 'manual' | 'auto' }>();
    resolvedLinkGroups.forEach((g, idx) => {
      g.txs.forEach((t) => m.set(t.id, { label: g.label, groupIndex: idx + 1, source: g.source }));
    });
    return m;
  }, [resolvedLinkGroups]);

  const selectedTxs = useMemo(
    () => selectedIds.map((id) => txById.get(id)).filter((t): t is OutgoingTransaction => Boolean(t)),
    [selectedIds, txById]
  );

  const selectedTotalAmount = useMemo(
    () => selectedTxs.reduce((acc, t) => acc + t.amountPiasters, 0),
    [selectedTxs]
  );

  const toggleSelectTx = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleLinkSelected = () => {
    if (selectedTxs.length < 2) return;
    const uniqueRecipients = Array.from(
      new Set(selectedTxs.map((t) => `${t.recipientName || ''}${t.recipientPhone ? ` (${t.recipientPhone})` : ''}`).filter(Boolean))
    );
    const defaultLabel = uniqueRecipients.length === 1 ? uniqueRecipients[0] : `مجموعة ${manualGroups.length + 1} (${selectedTxs.length} تحويلات)`;
    const label = groupLabelInput.trim() || defaultLabel;
    const newId = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const selectedSet = new Set(selectedTxs.map((t) => t.id));
    // Remove newly linked transactions from older manual groups so each transfer belongs to one clean group
    const cleaned = manualGroups
      .map((g) => ({ ...g, txIds: g.txIds.filter((id) => !selectedSet.has(id)) }))
      .filter((g) => g.txIds.length >= 2);
    persistManualGroups([
      ...cleaned,
      {
        id: newId,
        label,
        txIds: selectedTxs.map((t) => t.id),
        createdAt: new Date().toISOString(),
      },
    ]);
    setSelectedIds([]);
    setGroupLabelInput('');
  };

  const handleUnlinkGroup = (groupId: string) => {
    persistManualGroups(manualGroups.filter((g) => g.id !== groupId));
  };

  const canCreate = userHasPermission(user, 'op.outgoing.create');
  const canEditApproved = userHasPermission(user, 'op.outgoing.approve') || userHasPermission(user, 'fin.tx.correct');
  const canEditRow = (t: OutgoingTransaction) =>
    t.entryKind === 'normal' && !t.hasReversal && (canEditApproved || (t.status === 'pending' && canCreate));
  const canExport = userHasPermission(user, 'view.reports') || userHasPermission(user, 'view.outgoing');

  const exportHeaders = [
    'رقم العملية',
    'التاريخ والوقت',
    'اسم المستلم',
    'هاتف المستلم',
    'المبلغ المحول (ج.م)',
    'عمولة البنك (ج.م)',
    'جهة خصم العمولة',
    'المخصوم من الرصيد الأساسي (ج.م)',
    'وسيلة التحويل',
    'الحساب المصدر',
    'رقم المحفظة',
    'الرقم المرجعي',
    'الحالة',
    'المسجل',
  ];

  const buildRows = () =>
    filtered.map((t) => {
      const fee = Number(t.bankFeePiasters || 0);
      const mainDeducted = t.amountPiasters + fee;
      return [
        t.txCode,
        t.txDateCairo,
        t.recipientName,
        t.recipientPhone || '—',
        formatPiasters(t.amountPiasters, false),
        formatPiasters(fee, false),
        fee !== 0 ? 'مخصومة من الوارد الأساسي' : '—',
        formatPiasters(mainDeducted, false),
        CHANNEL_LABELS[t.channel],
        t.walletName,
        resolveTxLimitWalletNumber(t, walletsById).display || '—',
        t.referenceNumber || '—',
        t.entryKind === 'reversal' ? 'قيد عكسي' : t.status === 'approved' ? 'معتمدة' : 'معلقة',
        t.createdByUsername,
      ];
    });

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الصادر (الفلتر الحالي)</div>
          <div className="text-xl font-bold text-rose-700 font-mono-num mt-1 privacy-mask">{formatPiasters(filteredApprovedTotal)}</div>
          <div className="text-[11px] text-slate-500 font-mono-num mt-1 privacy-mask">
            المخصوم من الرصيد الأساسي: {formatPiasters(filteredApprovedMainDeducted)}
          </div>
        </div>
        <div className="bg-white border border-amber-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">خصومات البنك (الصادر)</div>
          <div className="text-xl font-bold text-amber-700 font-mono-num mt-1 privacy-mask">{formatPiasters(filteredApprovedBankFees)}</div>
          <div className="text-[11px] text-slate-500 font-mono-num mt-1 privacy-mask">
            من الوارد الأساسي · منذ البداية: {formatPiasters(totalAllTimeBankFees)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">إجمالي الصادر منذ بداية العمل</div>
          <div className="text-xl font-bold text-slate-900 font-mono-num mt-1 privacy-mask">{formatPiasters(totalAllTimeOutgoing)}</div>
          <div className="text-[11px] text-slate-500 font-mono-num mt-1 privacy-mask">
            المخصوم من الرصيد الأساسي: {formatPiasters(totalAllTimeOutgoing + totalAllTimeBankFeesFromBalance)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">عدد التحويلات / المستلمين</div>
          <div className="text-xl font-bold text-slate-900 font-mono-num mt-1">{filtered.length}</div>
          <div className="text-[11px] text-slate-500 mt-1">{uniqueRecipientsCount} مستلم</div>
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
              placeholder="بحث برقم العملية، اسم المستلم، الهاتف، رقم المحفظة، أو الرقم المرجعي..."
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
                        { label: 'إجمالي خصومات البنك (من الوارد الأساسي)', value: formatPiasters(filteredApprovedBankFees) },
                        { label: 'المخصوم من الرصيد الأساسي', value: formatPiasters(filteredApprovedMainDeducted) },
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

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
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

      {selectedIds.length > 0 && (
        <div className="bg-indigo-50 border-2 border-indigo-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-1.5 text-sm font-bold text-indigo-950">
              <Link2 className="w-4 h-4 text-indigo-700" />
              <span>تم تحديد {selectedIds.length} تحويل</span>
            </div>
            <div className="text-xs sm:text-sm font-mono-num font-bold text-rose-700 bg-white border border-indigo-200 rounded-lg px-2.5 py-1">
              المجموع: {formatPiasters(selectedTotalAmount)}
            </div>
            {selectedIds.length < 2 && (
              <span className="text-xs text-indigo-800">اختر تحويلاً واحداً أو أكثر إضافياً لربطها كمجموعة</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.length >= 2 && (
              <>
                <input
                  type="text"
                  value={groupLabelInput}
                  onChange={(e) => setGroupLabelInput(e.target.value)}
                  placeholder="وصف اختياري (مثل: اسم أو رقم المستلم)"
                  className="px-3 py-1.5 text-xs bg-white border border-indigo-300 rounded-lg min-w-[200px] focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
                <button
                  type="button"
                  onClick={handleLinkSelected}
                  className="px-3.5 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>ربط المحدد كمجموعة</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setSelectedIds([]);
                setGroupLabelInput('');
              }}
              className="px-2.5 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100 rounded-lg inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>إلغاء التحديد</span>
            </button>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-center font-medium px-2.5 py-3 w-10" title="تحديد لربط التحويلات معاً">ربط</th>
                <th className="text-right font-medium px-3 py-3">رقم العملية</th>
                <th className="text-right font-medium px-3 py-3">التاريخ والوقت</th>
                <th className="text-right font-medium px-3 py-3">المستلم</th>
                <th className="text-right font-medium px-3 py-3">هاتف المستلم</th>
                <th className="text-right font-medium px-3 py-3">المبلغ المحول</th>
                <th className="text-right font-medium px-3 py-3">عمولة البنك</th>
                <th className="text-right font-medium px-3 py-3">المخصوم من الرصيد الأساسي</th>
                <th className="text-right font-medium px-3 py-3">وسيلة التحويل</th>
                <th className="text-right font-medium px-3 py-3">الحساب المصدر</th>
                <th className="text-right font-medium px-3 py-3">الرقم المرجعي</th>
                <th className="text-right font-medium px-3 py-3">الحالة</th>
                <th className="text-right font-medium px-3 py-3">المسجل</th>
                <th className="text-center font-medium px-2 py-3">إيصال</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={14} className="px-4 py-12 text-center text-slate-500">
                    لا توجد تحويلات صادرة مطابقة للبحث الحالي.
                  </td>
                </tr>
              ) : (
                pagedRows.map((t) => {
                  const fee = Number(t.bankFeePiasters || 0);
                  const mainDeducted = t.amountPiasters + fee;
                  const editable = canEditRow(t);
                  const resolvedWallet = resolveTxLimitWalletNumber(t, walletsById);
                  const isChecked = selectedIds.includes(t.id);
                  const groupInfo = txGroupInfoMap.get(t.id);
                  return (
                    <tr
                      key={t.id}
                      onClick={() => {
                        setSelectedTxMode('view');
                        setSelectedTx(t);
                      }}
                      className={`hover:bg-slate-50 cursor-pointer transition-colors ${
                        isChecked ? 'bg-indigo-50/60' : groupInfo ? 'bg-teal-50/25' : t.entryKind === 'reversal' ? 'bg-amber-50/40' : ''
                      }`}
                    >
                      <td
                        className="px-2.5 py-3 text-center"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelectTx(t.id);
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {}}
                          aria-label={`تحديد العملية ${t.txCode} للربط`}
                          className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                        />
                      </td>
                      <td className="px-3 py-3 font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                        <div>{t.txCode}</div>
                        {isInternalTransfer(t) && (
                          <div className="mt-1 inline-block px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-sans font-bold">
                            تحويل داخلي
                          </div>
                        )}
                        {groupInfo && (
                          <div className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[10px] font-sans font-bold">
                            <Link2 className="w-2.5 h-2.5" />
                            <span>مجموعة {groupInfo.groupIndex}</span>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">{t.txDateCairo}</td>
                      <td className="px-3 py-3 font-medium text-slate-900">{t.recipientName}</td>
                      <td className="px-3 py-3 font-mono-num text-xs text-slate-600">{t.recipientPhone || '—'}</td>
                      <td className={`px-3 py-3 font-mono-num font-bold whitespace-nowrap privacy-mask ${t.amountPiasters < 0 ? 'text-amber-700' : 'text-rose-700'}`}>
                        {formatPiasters(t.amountPiasters)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <div>
                            <div className="font-mono-num font-semibold text-amber-700 privacy-mask">{formatPiasters(fee)}</div>
                            {fee !== 0 && (
                              <div className="text-[11px] font-medium text-slate-500">
                                من الوارد الأساسي
                              </div>
                            )}
                          </div>
                          {editable && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedTxMode('editBankFee');
                                setSelectedTx(t);
                              }}
                              title={fee === 0 ? 'إضافة عمولة البنك' : 'تعديل عمولة البنك'}
                              aria-label={`${fee === 0 ? 'إضافة' : 'تعديل'} عمولة البنك للعملية ${t.txCode}`}
                              className="px-1.5 py-0.5 text-[11px] font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded inline-flex items-center gap-0.5 cursor-pointer"
                            >
                              {fee === 0 ? <Plus className="w-3 h-3" /> : <Pencil className="w-3 h-3" />}
                              <span>{fee === 0 ? 'إضافة' : 'تعديل'}</span>
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <div className="font-mono-num font-bold text-slate-900 privacy-mask">{formatPiasters(mainDeducted)}</div>
                      </td>
                      <td className="px-3 py-3 text-xs text-slate-700">
                        <div className="flex items-center gap-1.5">
                          {isLimitChannel(t.channel) && <ChannelBrandIcon channel={t.channel} size="xs" />}
                          <span className={t.channel === 'vodafone_cash' ? 'font-semibold text-rose-700' : t.channel === 'instapay' ? 'font-semibold text-violet-700' : ''}>
                            {CHANNEL_LABELS[t.channel]}
                          </span>
                        </div>
                        {resolvedWallet.source !== 'none' ? (
                          <div dir="ltr" className="text-[11px] text-slate-500 font-mono-num inline-block mt-0.5">
                            {resolvedWallet.display}
                          </div>
                        ) : isLimitChannel(t.channel) && editable ? (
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
                <td colSpan={5} className="px-3 py-3 text-slate-800">
                  الإجمالي للنتائج الظاهرة ({filtered.length} تحويل)
                </td>
                <td className="px-3 py-3 font-mono-num text-rose-700 privacy-mask">{formatPiasters(filteredApprovedTotal)}</td>
                <td className="px-3 py-3 font-mono-num text-amber-700 privacy-mask">{formatPiasters(filteredApprovedBankFees)}</td>
                <td className="px-3 py-3 font-mono-num text-slate-900 privacy-mask">{formatPiasters(filteredApprovedMainDeducted)}</td>
                <td colSpan={6} />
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

      {/* Separate Combined Totals Section for Linked Outgoing Transfers */}
      <div className="bg-white border-2 border-indigo-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <Link2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                مجموع التحويلات الصادرة المرتبطة (لنفس الرقم / مقسّمة على عدة محافظ)
              </h3>
              <p className="text-xs text-slate-500">
                يظهر كل ربط ومجموعه منفصلاً هنا لتوضيح المبلغ الكامل المرسل لنفس المستلم عبر أكثر من محفظة
              </p>
            </div>
          </div>
          {resolvedLinkGroups.length > 0 && (
            <span className="text-xs font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 px-3 py-1 rounded-lg">
              {resolvedLinkGroups.length} {resolvedLinkGroups.length === 1 ? 'مجموعة' : 'مجموعات'}
            </span>
          )}
        </div>

        {resolvedLinkGroups.length === 0 ? (
          <div className="rounded-xl bg-slate-50 border border-dashed border-slate-300 px-4 py-6 text-center text-xs sm:text-sm text-slate-600">
            لا توجد تحويلات مرتبطة بعد. حدّد <strong>تحويلين أو 3 تحويلات</strong> من عمود «ربط» في الجدول أعلاه ثم اضغط{' '}
            <strong>«ربط المحدد كمجموعة»</strong> ليظهر مجموعها منفصلاً هنا.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {resolvedLinkGroups.map((group, idx) => (
              <div
                key={group.id}
                className="border border-indigo-200 bg-indigo-50/40 rounded-xl p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-[11px] font-bold text-white bg-indigo-600 px-2 py-0.5 rounded-md">
                      {idx + 1}
                    </span>
                    <span className="text-xs sm:text-sm font-bold text-indigo-950 truncate">{group.label}</span>
                    <span className="text-[11px] font-medium text-indigo-800 bg-white border border-indigo-200 px-2 py-0.5 rounded-md">
                      {group.txs.length} عمليات
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-sm sm:text-base font-extrabold font-mono-num text-rose-700">
                      {formatPiasters(group.totalAmountPiasters)}
                    </span>
                    {group.source === 'manual' && (
                      <button
                        type="button"
                        onClick={() => handleUnlinkGroup(group.id)}
                        title="إلغاء الربط"
                        className="p-1.5 text-rose-600 bg-white hover:bg-rose-50 border border-rose-200 rounded-lg cursor-pointer"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {group.txs.map((t) => {
                    const rw = resolveTxLimitWalletNumber(t, walletsById);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setSelectedTxMode('view');
                          setSelectedTx(t);
                        }}
                        className="px-2 py-1 text-[11px] bg-white hover:bg-slate-50 border border-indigo-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <span className="font-mono-num font-bold text-slate-800">{t.txCode}</span>
                        <span className="font-mono-num font-semibold text-rose-700">
                          {formatPiasters(t.amountPiasters)}
                        </span>
                        {rw.source !== 'none' && (
                          <span dir="ltr" className="font-mono-num text-slate-500">
                            ({rw.display})
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {group.totalBankFeesPiasters > 0 && (
                  <div className="text-[11px] font-mono-num text-amber-800">
                    عمولات البنك: {formatPiasters(group.totalBankFeesPiasters)}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {selectedTx && (
        <OutgoingDetailModal
          key={`${selectedTx.id}-${selectedTxMode}`}
          tx={selectedTx}
          allOutgoing={transactions}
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
          payload={{ kind: 'outgoing', tx: receiptTx }}
          onClose={() => setReceiptTx(null)}
        />
      )}
    </div>
  );
};
