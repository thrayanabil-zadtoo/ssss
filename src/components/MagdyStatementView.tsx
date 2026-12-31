import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileDown,
  FileSpreadsheet,
  Link2,
  Printer,
  Search,
  Wallet,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { exportToExcel, type PrintableReportData, type PrintableReportPage } from '../lib/exportUtils.ts';
import { getInternalTransferPairKey, isInternalTransfer } from '../shared/internalTransfer.ts';
import { resolveTxLimitWalletNumber } from '../shared/limits.ts';
import { formatPiasters, getCairoNow } from '../shared/money.ts';
import {
  getLinkGroupsStorageKey,
  readStoredLinkGroups,
  resolveOutgoingLinkGroups,
  type OutgoingLinkGroup,
} from '../shared/outgoingLinkGroups.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  CHANNEL_LABELS,
  type AuthUser,
  type IncomingTransaction,
  type OutgoingTransaction,
  type TransferChannel,
  type WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';
import { CopyButton } from './CopyButton.tsx';
import { PaginationBar, usePagination } from './Pagination.tsx';
import { QuickDateFilterBar } from './QuickDateFilterBar.tsx';

interface MagdyStatementViewProps {
  user: AuthUser;
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
  onPrintReport?: (report: PrintableReportData) => void;
}

const ARABIC_MONTHS: Record<string, string> = {
  '01': 'يناير',
  '02': 'فبراير',
  '03': 'مارس',
  '04': 'أبريل',
  '05': 'مايو',
  '06': 'يونيو',
  '07': 'يوليو',
  '08': 'أغسطس',
  '09': 'سبتمبر',
  '10': 'أكتوبر',
  '11': 'نوفمبر',
  '12': 'ديسمبر',
};

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-');
  return `${ARABIC_MONTHS[m] || m} ${y}`;
}

export const MagdyStatementView: React.FC<MagdyStatementViewProps> = ({
  user,
  incoming,
  outgoing,
  wallets,
  onPrintReport,
}) => {
  const canViewMagdy = userHasPermission(user, 'view.magdy_statement');
  const canViewIncoming = canViewMagdy || userHasPermission(user, 'view.incoming');
  const canViewOutgoing = canViewMagdy || userHasPermission(user, 'view.outgoing');

  const [searchQuery, setSearchQuery] = useState('');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [monthFilter, setMonthFilter] = useState<string>('all');
  const [walletFilter, setWalletFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [incomingExpanded, setIncomingExpanded] = useState(false);
  const [outgoingExpanded, setOutgoingExpanded] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copiedIncoming, setCopiedIncoming] = useState(false);
  const [copiedOutgoing, setCopiedOutgoing] = useState(false);
  const [manualLinkGroups, setManualLinkGroups] = useState<OutgoingLinkGroup[]>(() =>
    readStoredLinkGroups(user.workspaceId)
  );

  useEffect(() => {
    setManualLinkGroups(readStoredLinkGroups(user.workspaceId));
    const storageKey = getLinkGroupsStorageKey(user.workspaceId);
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey) {
        setManualLinkGroups(readStoredLinkGroups(user.workspaceId));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [user.workspaceId]);

  const copyTextSafe = async (text: string): Promise<boolean> => {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fall through to textarea fallback
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.className = 'fixed opacity-0 pointer-events-none';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  };

  const availableYears = useMemo(() => {
    const set = new Set<string>(['2026', '2027']);
    if (canViewIncoming) {
      for (const t of incoming) {
        if (t.status === 'approved' && t.txDateCairo && t.txDateCairo.length >= 4) {
          set.add(t.txDateCairo.slice(0, 4));
        }
      }
    }
    if (canViewOutgoing) {
      for (const t of outgoing) {
        if (t.status === 'approved' && t.txDateCairo && t.txDateCairo.length >= 4) {
          set.add(t.txDateCairo.slice(0, 4));
        }
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [incoming, outgoing, canViewIncoming, canViewOutgoing]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    if (canViewIncoming) {
      for (const t of incoming) {
        if (t.status === 'approved' && t.txDateCairo) {
          const mk = t.txDateCairo.slice(0, 7);
          if (yearFilter === 'all' || mk.startsWith(`${yearFilter}-`)) set.add(mk);
        }
      }
    }
    if (canViewOutgoing) {
      for (const t of outgoing) {
        if (t.status === 'approved' && t.txDateCairo) {
          const mk = t.txDateCairo.slice(0, 7);
          if (yearFilter === 'all' || mk.startsWith(`${yearFilter}-`)) set.add(mk);
        }
      }
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [incoming, outgoing, canViewIncoming, canViewOutgoing, yearFilter]);

  const normalizedQuery = searchQuery
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .trim()
    .toLowerCase();

  const matchesCommonFilters = (txDateCairo: string, walletId: number, searchableFields: (string | null | undefined)[]) => {
    const day = (txDateCairo || '').slice(0, 10);
    const year = day.slice(0, 4);
    const month = day.slice(0, 7);
    if (yearFilter !== 'all' && year !== yearFilter) return false;
    if (monthFilter !== 'all' && month !== monthFilter) return false;
    if (walletFilter !== 'all' && String(walletId) !== walletFilter) return false;
    if (dateFrom && day < dateFrom) return false;
    if (dateTo && day > dateTo) return false;
    if (normalizedQuery) {
      const hit = searchableFields.some((f) => String(f ?? '').toLowerCase().includes(normalizedQuery));
      if (!hit) return false;
    }
    return true;
  };

  const filteredIncoming = useMemo(() => {
    if (!canViewIncoming) return [];
    return incoming
      .filter((t) => t.status === 'approved')
      .filter((t) =>
        matchesCommonFilters(t.txDateCairo, t.walletId, [
          t.txCode,
          t.senderName,
          t.senderPhone,
          t.walletName,
          t.limitWalletNumber,
          t.referenceNumber,
          t.notes,
        ])
      )
      .sort((a, b) => (b.txDateCairo !== a.txDateCairo ? b.txDateCairo.localeCompare(a.txDateCairo) : b.id - a.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming, canViewIncoming, yearFilter, monthFilter, walletFilter, dateFrom, dateTo, normalizedQuery]);

  const filteredOutgoing = useMemo(() => {
    if (!canViewOutgoing) return [];
    return outgoing
      .filter((t) => t.status === 'approved')
      .filter((t) =>
        matchesCommonFilters(t.txDateCairo, t.walletId, [
          t.txCode,
          t.recipientName,
          t.recipientPhone,
          t.walletName,
          t.limitWalletNumber,
          t.referenceNumber,
          t.notes,
        ])
      )
      .sort((a, b) => (b.txDateCairo !== a.txDateCairo ? b.txDateCairo.localeCompare(a.txDateCairo) : b.id - a.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outgoing, canViewOutgoing, yearFilter, monthFilter, walletFilter, dateFrom, dateTo, normalizedQuery]);

  const outgoingDropdownItems = useMemo(() => {
    const groups = resolveOutgoingLinkGroups(filteredOutgoing, manualLinkGroups);
    const groupedTxIds = new Set<number>();
    for (const g of groups) {
      for (const t of g.txs) groupedTxIds.add(t.id);
    }

    type Item =
      | { kind: 'group'; key: string; sortDate: string; sortId: number; group: (typeof groups)[number] }
      | { kind: 'tx'; key: string; sortDate: string; sortId: number; tx: OutgoingTransaction };

    const items: Item[] = [];
    for (const g of groups) {
      const latest = g.txs[g.txs.length - 1];
      items.push({
        kind: 'group',
        key: `grp:${g.id}`,
        sortDate: latest?.txDateCairo || '',
        sortId: latest?.id || 0,
        group: g,
      });
    }
    for (const tx of filteredOutgoing) {
      if (groupedTxIds.has(tx.id)) continue;
      items.push({
        kind: 'tx',
        key: `tx:${tx.id}`,
        sortDate: tx.txDateCairo,
        sortId: tx.id,
        tx,
      });
    }
    return items.sort((a, b) => (b.sortDate !== a.sortDate ? b.sortDate.localeCompare(a.sortDate) : b.sortId - a.sortId));
  }, [filteredOutgoing, manualLinkGroups]);

  const magdyInPaging = usePagination(filteredIncoming, 15);
  const magdyOutPaging = usePagination(outgoingDropdownItems, 15);

  const stats = useMemo(() => {
    const walletsById = new Map<number, WalletRecord>();
    for (const w of wallets) walletsById.set(w.id, w);

    const externalIncoming = filteredIncoming.filter((t) => !isInternalTransfer(t));
    const externalOutgoing = filteredOutgoing.filter((t) => !isInternalTransfer(t));
    const internalIncoming = filteredIncoming.filter((t) => isInternalTransfer(t));
    const internalOutgoing = filteredOutgoing.filter((t) => isInternalTransfer(t));

    const totalIncomingPiasters = externalIncoming.reduce((a, t) => a + t.amountPiasters, 0);
    const incomingCount = externalIncoming.filter((t) => t.entryKind === 'normal' && !t.hasReversal).length;

    const totalOutgoingPiasters = externalOutgoing.reduce((a, t) => a + t.amountPiasters, 0);
    const outgoingCount = externalOutgoing.filter((t) => t.entryKind === 'normal' && !t.hasReversal).length;

    const internalInTotal = internalIncoming.reduce((a, t) => a + t.amountPiasters, 0);
    const internalOutTotal = internalOutgoing.reduce((a, t) => a + t.amountPiasters, 0);
    const internalNetTotal = internalInTotal - internalOutTotal;

    const differencePiasters = totalIncomingPiasters - totalOutgoingPiasters + internalNetTotal;
    const profit3PercentPiasters = externalIncoming.reduce(
      (a, t) => a + Number(t.profitPiasters || 0),
      0
    );
    const flat3PercentPiasters = Math.round((totalIncomingPiasters * 3) / 100);
    const profitRoundingDiffPiasters = flat3PercentPiasters - profit3PercentPiasters;
    const totalIncomingBankFeesPiasters = filteredIncoming.reduce(
      (a, t) => a + Number(t.bankFeePiasters || 0),
      0
    );
    const totalOutgoingBankFeesPiasters = filteredOutgoing.reduce(
      (a, t) => a + Number(t.bankFeePiasters || 0),
      0
    );
    const totalBankFeesPiasters = totalIncomingBankFeesPiasters + totalOutgoingBankFeesPiasters;
    const remainingAfterProfitPiasters = differencePiasters - profit3PercentPiasters - totalBankFeesPiasters;

    // Map internal transfer reference code -> source outgoing channel across ALL approved outgoing
    // so transfers into general vaults marked 'other' (e.g. خزنة عام 2027) still reflect their true channel
    const internalSourceChannelByRef = new Map<string, TransferChannel>();
    for (const outTx of outgoing) {
      if (outTx.status !== 'approved' || !isInternalTransfer(outTx)) continue;
      const pairKey = getInternalTransferPairKey(outTx);
      if (pairKey && outTx.channel !== 'other') {
        internalSourceChannelByRef.set(pairKey, outTx.channel);
      }
    }

    const resolveEffectiveChannel = (t: IncomingTransaction | OutgoingTransaction): TransferChannel => {
      if (t.channel !== 'other') return t.channel;
      if (isInternalTransfer(t)) {
        const pairKey = getInternalTransferPairKey(t);
        if (pairKey) {
          const srcCh = internalSourceChannelByRef.get(pairKey);
          if (srcCh) return srcCh;
        }
      }
      return t.channel;
    };

    const computeChannelBox = (channel: 'vodafone_cash' | 'instapay') => {
      let inc = 0;
      let out = 0;
      let internalIn = 0;
      let internalOut = 0;
      let fees = 0;
      let profit = 0;
      const walletKeys = new Set<string>();
      for (const t of filteredIncoming) {
        if (resolveEffectiveChannel(t) !== channel) continue;
        if (isInternalTransfer(t)) {
          internalIn += t.amountPiasters;
        } else {
          inc += t.amountPiasters;
          profit += Number(t.profitPiasters || 0);
        }
        fees += Number(t.bankFeePiasters || 0);
        const resolved = resolveTxLimitWalletNumber(t, walletsById);
        const wk = resolved.normalized || (t.walletId ? `id:${t.walletId}` : '');
        if (wk) walletKeys.add(wk);
      }
      for (const t of filteredOutgoing) {
        if (resolveEffectiveChannel(t) !== channel) continue;
        if (isInternalTransfer(t)) {
          internalOut += t.amountPiasters;
        } else {
          out += t.amountPiasters;
        }
        fees += Number(t.bankFeePiasters || 0);
        const resolved = resolveTxLimitWalletNumber(t, walletsById);
        const wk = resolved.normalized || (t.walletId ? `id:${t.walletId}` : '');
        if (wk) walletKeys.add(wk);
      }
      const internalNet = internalIn - internalOut;
      const available = inc - out - profit + internalNet - fees;
      return {
        incomingPiasters: inc,
        outgoingPiasters: out,
        internalNetPiasters: internalNet,
        bankFeesPiasters: fees,
        profit3Piasters: profit,
        availablePiasters: available,
        walletCount: walletKeys.size,
      };
    };

    const hasOtherChannels =
      filteredIncoming.some((t) => {
        const ch = resolveEffectiveChannel(t);
        return ch !== 'vodafone_cash' && ch !== 'instapay';
      }) ||
      filteredOutgoing.some((t) => {
        const ch = resolveEffectiveChannel(t);
        return ch !== 'vodafone_cash' && ch !== 'instapay';
      });
    const vodafoneCash = computeChannelBox('vodafone_cash');
    const instapay = computeChannelBox('instapay');
    const otherChannelsAvailablePiasters =
      remainingAfterProfitPiasters - (vodafoneCash.availablePiasters + instapay.availablePiasters);

    return {
      totalIncomingPiasters,
      incomingCount,
      totalOutgoingPiasters,
      outgoingCount,
      differencePiasters,
      internalNetPiasters: internalNetTotal,
      profit3PercentPiasters,
      profitRoundingDiffPiasters,
      remainingAfterProfitPiasters,
      totalOutgoingBankFeesPiasters,
      totalBankFeesPiasters,
      vodafoneCash,
      instapay,
      hasOtherChannels,
      otherChannelsAvailablePiasters,
    };
  }, [filteredIncoming, filteredOutgoing, outgoing, wallets]);

  const hasActiveFilter =
    yearFilter !== 'all' ||
    monthFilter !== 'all' ||
    walletFilter !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    Boolean(normalizedQuery);

  const periodSubtitle = useMemo(() => {
    const parts: string[] = [];
    if (monthFilter !== 'all') {
      parts.push(formatMonthLabel(monthFilter));
    } else if (yearFilter !== 'all') {
      parts.push(`سنة ${yearFilter}`);
    }
    if (dateFrom || dateTo) parts.push(`${dateFrom || 'البداية'} ← ${dateTo || 'الآن'}`);
    if (walletFilter !== 'all') {
      const w = wallets.find((x) => String(x.id) === walletFilter);
      if (w) parts.push(w.name);
    }
    if (normalizedQuery) parts.push(`بحث: ${searchQuery.trim()}`);
    return parts.length > 0 ? parts.join(' · ') : 'جميع الأشهر والأرصدة المعتمدة';
  }, [yearFilter, monthFilter, dateFrom, dateTo, walletFilter, wallets, normalizedQuery, searchQuery]);

  const formatTxNotesWithStatus = (
    notes: string | null | undefined,
    entryKind: string,
    hasReversal: boolean
  ): string => {
    const tags: string[] = [];
    if (entryKind === 'reversal') tags.push('عكسي');
    if (hasReversal) tags.push('معكوسة');
    const cleanNotes = (notes || '').trim();
    if (cleanNotes) tags.push(cleanNotes);
    return tags.join(' · ');
  };

  const buildIncomingRows = () =>
    filteredIncoming.map((t) => [
      t.txCode,
      t.txDateCairo,
      t.senderName || '—',
      t.senderPhone || '—',
      t.limitWalletNumber || t.walletName,
      CHANNEL_LABELS[t.channel],
      formatPiasters(t.amountPiasters),
      formatTxNotesWithStatus(t.notes, t.entryKind, t.hasReversal) || '—',
    ]);

  const buildOutgoingRows = () =>
    filteredOutgoing.map((t) => [
      t.txCode,
      t.txDateCairo,
      t.recipientName || '—',
      t.recipientPhone || '—',
      t.limitWalletNumber || t.walletName,
      CHANNEL_LABELS[t.channel],
      formatPiasters(t.amountPiasters),
      formatPiasters(Number(t.bankFeePiasters || 0)),
      formatTxNotesWithStatus(t.notes, t.entryKind, t.hasReversal) || '—',
    ]);

  const handleCopySummary = async () => {
    const lines = [
      'بيان مجدي',
      periodSubtitle,
      '──────────────',
      ...(canViewIncoming
        ? [
            `الوارد (${stats.incomingCount} عملية): ${formatPiasters(stats.totalIncomingPiasters)}`,
            `الربح من الوارد (3%): ${formatPiasters(stats.profit3PercentPiasters)}`,
          ]
        : []),
      ...(canViewOutgoing
        ? [`الصادر (${stats.outgoingCount} عملية): ${formatPiasters(stats.totalOutgoingPiasters)}`]
        : []),
      ...(canViewIncoming && canViewOutgoing
        ? [
            `المبلغ المتبقي (الفرق): ${formatPiasters(stats.differencePiasters)}`,
            `المتوفر في محافظ فودافون كاش: ${formatPiasters(stats.vodafoneCash.availablePiasters)}`,
            `المتوفر في محافظ إنستاباي: ${formatPiasters(stats.instapay.availablePiasters)}`,
            ...(stats.otherChannelsAvailablePiasters !== 0
              ? [`قنوات أخرى: ${formatPiasters(stats.otherChannelsAvailablePiasters)}`]
              : []),
            `الحصيلة النهائية (مجموع المربعين بعد خصم الربح 3% وعمولات البنك): ${formatPiasters(stats.remainingAfterProfitPiasters)} (متاح للإرسال — قبل عمولات البنك للتحويلات القادمة)`,
            `الربح المخصوم (3%): ${formatPiasters(stats.profit3PercentPiasters)}`,
            `تنبيه: عمولات البنك وقدرها ${formatPiasters(stats.totalBankFeesPiasters)} تم خصمها من مبلغ الوارد الأساسي`,
            `عمولات البنك حتى الآن: ${formatPiasters(stats.totalBankFeesPiasters)}`,
          ]
        : []),
    ];
    if (await copyTextSafe(lines.join('\n'))) {
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2000);
    }
  };

  const handleCopyIncoming = async () => {
    const lines = [
      'بيان مجدي — تفاصيل الوارد',
      periodSubtitle,
      `عدد العمليات المعتمدة: ${stats.incomingCount}`,
      `إجمالي الوارد: ${formatPiasters(stats.totalIncomingPiasters)}`,
      `الربح من الوارد (3%): ${formatPiasters(stats.profit3PercentPiasters)}`,
      '──────────────',
      ...(filteredIncoming.length === 0
        ? ['لا توجد عمليات وارد مطابقة حالياً']
        : filteredIncoming.map((t, i) => {
            const noteStr = formatTxNotesWithStatus(t.notes, t.entryKind, t.hasReversal);
            return [
              `${i + 1}) ${t.txCode} | ${t.txDateCairo} | ${t.senderName || t.senderPhone || '—'}`,
              `   المبلغ: ${formatPiasters(t.amountPiasters)} | ${CHANNEL_LABELS[t.channel]} | ${t.limitWalletNumber || t.walletName}${noteStr ? ` | ${noteStr}` : ''}`,
            ].join('\n');
          })),
    ];
    if (await copyTextSafe(lines.join('\n'))) {
      setCopiedIncoming(true);
      window.setTimeout(() => setCopiedIncoming(false), 2000);
    }
  };

  const handleCopyOutgoing = async () => {
    const lines = [
      'بيان مجدي — تفاصيل الصادر',
      periodSubtitle,
      `عدد التحويلات المعتمدة: ${stats.outgoingCount}`,
      `إجمالي الصادر: ${formatPiasters(stats.totalOutgoingPiasters)}`,
      `عمولات البنك على الصادر: ${formatPiasters(stats.totalOutgoingBankFeesPiasters)}`,
      'سيتم خصم العمولات البنكية مع كل عملية صادر حسب تعرفة البنك، وتُخصم من قيمة الوارد (المبلغ الأساسي).',
      '──────────────',
      ...(filteredOutgoing.length === 0
        ? ['لا توجد عمليات صادر مطابقة حالياً']
        : filteredOutgoing.map((t, i) => {
            const noteStr = formatTxNotesWithStatus(t.notes, t.entryKind, t.hasReversal);
            const fee = Number(t.bankFeePiasters || 0);
            return [
              `${i + 1}) ${t.txCode} | ${t.txDateCairo} | ${t.recipientName || t.recipientPhone || '—'}`,
              `   المبلغ: ${formatPiasters(t.amountPiasters)}${fee !== 0 ? ` | عمولة البنك: ${formatPiasters(fee)}` : ''} | ${CHANNEL_LABELS[t.channel]} | ${t.limitWalletNumber || t.walletName}${noteStr ? ` | ${noteStr}` : ''}`,
            ].join('\n');
          })),
    ];
    if (await copyTextSafe(lines.join('\n'))) {
      setCopiedOutgoing(true);
      window.setTimeout(() => setCopiedOutgoing(false), 2000);
    }
  };

  const handleExportIncomingExcel = () => {
    exportToExcel(
      'الوارد',
      `بيان_مجدي_الوارد_${getCairoNow().cairoDate}`,
      ['رقم العملية', 'التاريخ', 'المرسل', 'الهاتف', 'المحفظة', 'رقم المحفظة', 'القناة', 'المبلغ (ج.م)', 'الحالة / ملاحظات'],
      filteredIncoming.map((t) => [
        t.txCode,
        t.txDateCairo,
        t.senderName || '',
        t.senderPhone || '',
        t.walletName,
        t.limitWalletNumber || '',
        CHANNEL_LABELS[t.channel],
        Number((t.amountPiasters / 100).toFixed(2)),
        formatTxNotesWithStatus(t.notes, t.entryKind, t.hasReversal),
      ])
    );
  };

  const handleExportOutgoingExcel = () => {
    exportToExcel(
      'الصادر',
      `بيان_مجدي_الصادر_${getCairoNow().cairoDate}`,
      ['رقم العملية', 'التاريخ', 'المستلم', 'الهاتف', 'المحفظة', 'رقم المحفظة', 'القناة', 'المبلغ (ج.م)', 'عمولة البنك (ج.م)', 'الحالة / ملاحظات'],
      filteredOutgoing.map((t) => [
        t.txCode,
        t.txDateCairo,
        t.recipientName || '',
        t.recipientPhone || '',
        t.walletName,
        t.limitWalletNumber || '',
        CHANNEL_LABELS[t.channel],
        Number((t.amountPiasters / 100).toFixed(2)),
        Number((Number(t.bankFeePiasters || 0) / 100).toFixed(2)),
        formatTxNotesWithStatus(t.notes, t.entryKind, t.hasReversal),
      ])
    );
  };

  const handlePrintIncoming = () => {
    if (!onPrintReport) return;
    onPrintReport({
      title: 'بيان مجدي — الوارد',
      subtitle: periodSubtitle,
      generatedAt: getCairoNow().cairoDisplay,
      summaryPairs: [
        { label: 'إجمالي الوارد', value: formatPiasters(stats.totalIncomingPiasters) },
        { label: 'الربح من الوارد (3%)', value: formatPiasters(stats.profit3PercentPiasters) },
        { label: 'عدد العمليات المعتمدة', value: String(stats.incomingCount) },
      ],
      headers: ['رقم العملية', 'التاريخ', 'المرسل', 'الهاتف', 'المحفظة / الرقم', 'القناة', 'المبلغ', 'ملاحظات'],
      rows: buildIncomingRows(),
    });
  };

  const handlePrintOutgoing = () => {
    if (!onPrintReport) return;
    onPrintReport({
      title: 'بيان مجدي — الصادر',
      subtitle: periodSubtitle,
      generatedAt: getCairoNow().cairoDisplay,
      summaryPairs: [
        { label: 'إجمالي الصادر', value: formatPiasters(stats.totalOutgoingPiasters) },
        { label: 'عمولات البنك على الصادر', value: formatPiasters(stats.totalOutgoingBankFeesPiasters) },
        { label: 'عدد التحويلات المعتمدة', value: String(stats.outgoingCount) },
      ],
      headers: ['رقم العملية', 'التاريخ', 'المستلم', 'الهاتف', 'المحفظة / الرقم', 'القناة', 'المبلغ', 'عمولة البنك', 'ملاحظات'],
      rows: buildOutgoingRows(),
    });
  };

  const handleExportPdfThreePages = () => {
    if (!onPrintReport) return;
    const generatedAt = getCairoNow().cairoDisplay;
    const pages: PrintableReportPage[] = [];

    if (canViewIncoming) {
      pages.push({
        title: 'بيان مجدي — الوارد',
        subtitle: periodSubtitle,
        generatedAt,
        pageLabel: canViewOutgoing ? 'صفحة 1 من 3' : 'صفحة 1 من 1',
        summaryPairs: [
          { label: 'إجمالي الوارد', value: formatPiasters(stats.totalIncomingPiasters) },
          { label: 'الربح من الوارد (3%)', value: formatPiasters(stats.profit3PercentPiasters) },
          { label: 'عدد العمليات المعتمدة', value: String(stats.incomingCount) },
        ],
        headers: ['رقم العملية', 'التاريخ', 'المرسل', 'الهاتف', 'المحفظة / الرقم', 'القناة', 'المبلغ', 'ملاحظات'],
        rows: buildIncomingRows(),
        emptyMessage: 'لا توجد عمليات وارد مطابقة للفلاتر الحالية',
      });
    }

    if (canViewOutgoing) {
      pages.push({
        title: 'بيان مجدي — الصادر',
        subtitle: periodSubtitle,
        generatedAt,
        pageLabel: canViewIncoming ? 'صفحة 2 من 3' : 'صفحة 1 من 1',
        summaryPairs: [
          { label: 'إجمالي الصادر', value: formatPiasters(stats.totalOutgoingPiasters) },
          { label: 'عمولات البنك على الصادر', value: formatPiasters(stats.totalOutgoingBankFeesPiasters) },
          { label: 'عدد التحويلات المعتمدة', value: String(stats.outgoingCount) },
        ],
        headers: ['رقم العملية', 'التاريخ', 'المستلم', 'الهاتف', 'المحفظة / الرقم', 'القناة', 'المبلغ', 'عمولة البنك', 'ملاحظات'],
        rows: buildOutgoingRows(),
        emptyMessage: 'لا توجد عمليات صادر مطابقة للفلاتر الحالية',
      });
    }

    if (canViewIncoming && canViewOutgoing) {
      // Page 3: Three boxes — Difference, Remaining after 3% incoming profit deduction, and Notice.
      pages.push({
        title: 'الملخص النهائي',
        minimalBoxes: [
          {
            label: 'المبلغ المتبقي (الفرق)',
            value: formatPiasters(stats.differencePiasters),
            tone: stats.differencePiasters < 0 ? 'rose' : 'emerald',
          },
          {
            label: 'المتوفر الحالي — فودافون كاش',
            value: formatPiasters(stats.vodafoneCash.availablePiasters),
            subtext: `الوارد: ${formatPiasters(stats.vodafoneCash.incomingPiasters)} · الصادر: ${formatPiasters(stats.vodafoneCash.outgoingPiasters)}`,
            tone: stats.vodafoneCash.availablePiasters < 0 ? 'rose' : 'emerald',
          },
          {
            label: 'المتوفر الحالي — إنستاباي',
            value: formatPiasters(stats.instapay.availablePiasters),
            subtext: `الوارد: ${formatPiasters(stats.instapay.incomingPiasters)} · الصادر: ${formatPiasters(stats.instapay.outgoingPiasters)}`,
            tone: stats.instapay.availablePiasters < 0 ? 'rose' : 'indigo',
          },
          {
            label: 'الحصيلة النهائية (مجموع فودافون كاش + إنستاباي)',
            value: formatPiasters(stats.remainingAfterProfitPiasters),
            highlightText: 'متاح للإرسال',
            subtext: `الربح المخصوم (3%): ${formatPiasters(stats.profit3PercentPiasters)} · عمولات البنك السابقة: ${formatPiasters(stats.totalBankFeesPiasters)}${stats.otherChannelsAvailablePiasters !== 0 ? ` · قنوات أخرى: ${formatPiasters(stats.otherChannelsAvailablePiasters)}` : ''} · غير شامل عمولات التحويلات القادمة`,
            tone: stats.remainingAfterProfitPiasters < 0 ? 'rose' : 'indigo',
          },
          {
            label: 'تنبيه',
            subtext: `عمولات البنك وقدرها ${formatPiasters(stats.totalBankFeesPiasters)} تم خصمها من مبلغ الوارد الأساسي`,
            value: `عمولات البنك حتى الآن: ${formatPiasters(stats.totalBankFeesPiasters)}`,
            tone: 'amber',
            isNotice: true,
          },
        ],
      });
    }

    onPrintReport({
      title: 'بيان مجدي',
      subtitle: periodSubtitle,
      generatedAt,
      summaryPairs: [],
      headers: [],
      rows: [],
      pages,
    });
  };

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const summaryAoA: (string | number)[][] = [
      ['بيان مجدي'],
      [periodSubtitle],
      [`تاريخ التصدير: ${getCairoNow().cairoDisplay}`],
      [],
      ['البند', 'عدد العمليات', 'الإجمالي (ج.م)'],
      ...(canViewIncoming
        ? [
            ['الوارد', stats.incomingCount, Number((stats.totalIncomingPiasters / 100).toFixed(2))],
            ['الربح من الوارد (3%)', '', Number((stats.profit3PercentPiasters / 100).toFixed(2))],
          ]
        : []),
      ...(canViewOutgoing ? [['الصادر', stats.outgoingCount, Number((stats.totalOutgoingPiasters / 100).toFixed(2))]] : []),
      ...(canViewIncoming && canViewOutgoing
        ? [
            ['المبلغ المتبقي (الفرق)', '', Number((stats.differencePiasters / 100).toFixed(2))],
            ['المتوفر الحالي — محافظ فودافون كاش', '', Number((stats.vodafoneCash.availablePiasters / 100).toFixed(2))],
            ['المتوفر الحالي — محافظ إنستاباي', '', Number((stats.instapay.availablePiasters / 100).toFixed(2))],
            ...(stats.otherChannelsAvailablePiasters !== 0
              ? [['قنوات أخرى', '', Number((stats.otherChannelsAvailablePiasters / 100).toFixed(2))]]
              : []),
            ['الحصيلة النهائية بعد خصم الربح (3%) وعمولات البنك (متاح للإرسال — قبل عمولات التحويلات القادمة)', '', Number((stats.remainingAfterProfitPiasters / 100).toFixed(2))],
            [`تنبيه: عمولات البنك وقدرها ${formatPiasters(stats.totalBankFeesPiasters)} تم خصمها من مبلغ الوارد الأساسي`, '', ''],
            ['عمولات البنك حتى الآن', '', Number((stats.totalBankFeesPiasters / 100).toFixed(2))],
          ]
        : []),
    ];
    const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoA);
    wsSummary['!cols'] = [{ wch: 46 }, { wch: 14 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'الملخص');

    if (canViewIncoming) {
      const incAoA: (string | number)[][] = [
        ['رقم العملية', 'التاريخ', 'المرسل', 'الهاتف', 'المحفظة', 'رقم المحفظة', 'القناة', 'المبلغ (ج.م)', 'ملاحظات'],
        ...filteredIncoming.map((t) => [
          t.txCode,
          t.txDateCairo,
          t.senderName || '',
          t.senderPhone || '',
          t.walletName,
          t.limitWalletNumber || '',
          CHANNEL_LABELS[t.channel],
          Number((t.amountPiasters / 100).toFixed(2)),
          t.notes || '',
        ]),
      ];
      const wsInc = XLSX.utils.aoa_to_sheet(incAoA);
      XLSX.utils.book_append_sheet(wb, wsInc, 'الوارد');
    }

    if (canViewOutgoing) {
      const outAoA: (string | number)[][] = [
        ['رقم العملية', 'التاريخ', 'المستلم', 'الهاتف', 'المحفظة', 'رقم المحفظة', 'القناة', 'المبلغ (ج.م)', 'ملاحظات'],
        ...filteredOutgoing.map((t) => [
          t.txCode,
          t.txDateCairo,
          t.recipientName || '',
          t.recipientPhone || '',
          t.walletName,
          t.limitWalletNumber || '',
          CHANNEL_LABELS[t.channel],
          Number((t.amountPiasters / 100).toFixed(2)),
          t.notes || '',
        ]),
      ];
      const wsOut = XLSX.utils.aoa_to_sheet(outAoA);
      XLSX.utils.book_append_sheet(wb, wsOut, 'الصادر');
    }

    XLSX.writeFile(wb, `بيان_مجدي_${getCairoNow().cairoDate}.xlsx`);
  };

  return (
    <div className="space-y-4">
      {/* Header & Quick Actions */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">بيان مجدي</h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">{periodSubtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl flex items-center gap-1.5 cursor-pointer"
            >
              {copiedSummary ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedSummary ? 'تم النسخ' : 'نسخ الملخص'}</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-xl flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>
            {onPrintReport && (
              <button
                type="button"
                onClick={handleExportPdfThreePages}
                className="px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl flex items-center gap-1.5 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>{canViewIncoming && canViewOutgoing ? 'تصدير PDF (3 صفحات)' : 'تصدير PDF / طباعة'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Year Quick Selector: 2026 / 2027 / جميع الأشهر والأرصدة */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              setYearFilter('all');
              setMonthFilter('all');
            }}
            className={`px-3.5 py-2 text-xs font-bold rounded-xl border transition-colors cursor-pointer ${
              yearFilter === 'all' && monthFilter === 'all'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            جميع الأشهر والأرصدة
          </button>
          {availableYears.map((yr) => {
            const active = yearFilter === yr;
            return (
              <button
                key={yr}
                type="button"
                onClick={() => {
                  setYearFilter(yr);
                  if (monthFilter !== 'all' && !monthFilter.startsWith(`${yr}-`)) {
                    setMonthFilter('all');
                  }
                }}
                className={`px-4 py-2 text-xs font-bold font-mono-num rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50 hover:border-indigo-200 hover:text-indigo-800'
                }`}
              >
                {yr}
              </button>
            );
          })}
        </div>

        {/* Quick Date Filters */}
        <QuickDateFilterBar
          dateFrom={dateFrom}
          dateTo={dateTo}
          onSelectRange={(from, to) => {
            setDateFrom(from);
            setDateTo(to);
          }}
        />

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="بحث بالاسم، الرقم، المرجع، رقم المحفظة..."
              className="w-full pr-9 pl-3 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-400/40"
            />
          </div>
          <select
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="px-3 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl"
          >
            <option value="all">{yearFilter === 'all' ? 'جميع الشهور' : `جميع شهور ${yearFilter}`}</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
          </select>
          <select
            value={walletFilter}
            onChange={(e) => setWalletFilter(e.target.value)}
            className="px-3 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl"
          >
            <option value="all">جميع الحسابات</option>
            {wallets.map((w) => (
              <option key={w.id} value={String(w.id)}>
                {w.name}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label="من تاريخ"
              className="w-full px-2 py-2 text-[11px] font-mono-num bg-slate-50 border border-slate-200 rounded-xl"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label="إلى تاريخ"
              className="w-full px-2 py-2 text-[11px] font-mono-num bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
        </div>

        {hasActiveFilter && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setYearFilter('all');
                setMonthFilter('all');
                setWalletFilter('all');
                setDateFrom('');
                setDateTo('');
              }}
              className="text-xs font-semibold text-indigo-700 hover:text-indigo-900 cursor-pointer"
            >
              مسح الفلاتر وإظهار الكل
            </button>
          </div>
        )}
      </div>

      {/* Main Two Boxes: مربع الوارد & مربع الصادر */}
      <div className={`grid grid-cols-1 ${canViewIncoming && canViewOutgoing ? 'lg:grid-cols-2' : ''} gap-4 items-start`}>
        {/* مربع الوارد */}
        {canViewIncoming && (
          <div className="border-2 border-emerald-300 bg-emerald-50/70 rounded-2xl overflow-hidden shadow-xs">
            <div className="p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <ArrowDownLeft className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold text-emerald-950">الوارد</h3>
                    <div className="text-xs text-emerald-800">
                      <span className="font-mono-num font-bold">{stats.incomingCount}</span> عملية معتمدة
                    </div>
                  </div>
                </div>
                <div className="text-left">
                  <div className="text-[11px] font-medium text-emerald-800">إجمالي الوارد</div>
                  <div className="text-2xl sm:text-3xl font-extrabold font-mono-num text-emerald-900 privacy-mask">
                    {formatPiasters(stats.totalIncomingPiasters)}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-300 bg-white/85 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-emerald-950">
                  الربح من الوارد (3%)
                </div>
                <div
                  className={`text-lg sm:text-xl font-extrabold font-mono-num privacy-mask ${
                    stats.profit3PercentPiasters < 0 ? 'text-amber-700' : 'text-emerald-900'
                  }`}
                >
                  {formatPiasters(stats.profit3PercentPiasters)}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyIncoming()}
                  className="flex-1 min-w-[82px] px-2.5 py-1.5 rounded-lg bg-white/90 hover:bg-white border border-emerald-200 text-[11px] font-semibold text-emerald-900 flex items-center justify-center gap-1 cursor-pointer transition-colors"
                >
                  {copiedIncoming ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedIncoming ? 'تم النسخ' : 'نسخ الوارد'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportIncomingExcel}
                  className="flex-1 min-w-[82px] px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-[11px] font-semibold text-white flex items-center justify-center gap-1 cursor-pointer transition-colors"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>تصدير Excel</span>
                </button>
                {onPrintReport && (
                  <button
                    type="button"
                    onClick={handlePrintIncoming}
                    className="flex-1 min-w-[82px] px-2.5 py-1.5 rounded-lg bg-emerald-950 hover:bg-emerald-900 text-[11px] font-semibold text-white flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setIncomingExpanded((v) => !v)}
                className="w-full py-2 px-3 rounded-xl bg-white/80 hover:bg-white border border-emerald-200 text-xs font-bold text-emerald-900 flex items-center justify-between cursor-pointer transition-colors"
              >
                <span>{incomingExpanded ? 'إخفاء تفاصيل عمليات الوارد' : `عرض تفاصيل عمليات الوارد (${filteredIncoming.length})`}</span>
                {incomingExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
            </div>

            {incomingExpanded && (
              <div className="bg-white border-t border-emerald-200 divide-y divide-slate-100">
                {filteredIncoming.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">لا توجد عمليات وارد مطابقة حالياً</div>
                ) : (
                  magdyInPaging.pagedItems.map((tx) => {
                    const isRev = tx.entryKind === 'reversal';
                    const isXfer = isInternalTransfer(tx);
                    return (
                      <div
                        key={tx.id}
                        className={`px-4 py-3 flex items-center justify-between gap-3 text-xs ${
                          isRev ? 'bg-amber-50/70' : isXfer ? 'bg-indigo-50/40' : tx.hasReversal ? 'opacity-60' : ''
                        }`}
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono-num font-bold text-slate-900">{tx.txCode}</span>
                            {isXfer && <span className="text-[10px] font-bold text-indigo-800 bg-indigo-100 px-1.5 py-0.5 rounded">تحويل داخلي</span>}
                            {isRev && <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">عكسي</span>}
                            {tx.hasReversal && <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">معكوسة</span>}
                          </div>
                          <div className="text-slate-700 font-medium truncate">
                            {tx.senderName || tx.senderPhone || '—'}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono-num flex items-center gap-2 flex-wrap">
                            <span>{tx.txDateCairo}</span>
                            {(tx.limitWalletNumber || tx.walletName) && (
                              <span className="inline-flex items-center gap-1 text-slate-600">
                                {(tx.channel === 'vodafone_cash' || tx.channel === 'instapay') ? (
                                  <ChannelBrandIcon channel={tx.channel} size="xs" />
                                ) : (
                                  <Wallet className="w-3 h-3" />
                                )}
                                <span dir="ltr">{tx.limitWalletNumber || tx.walletName}</span>
                              </span>
                            )}
                          </div>
                        </div>
                        <div
                          className={`font-mono-num font-extrabold text-sm shrink-0 privacy-mask ${
                            tx.amountPiasters < 0 ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {formatPiasters(tx.amountPiasters)}
                        </div>
                      </div>
                    );
                  })
                )}
                <PaginationBar
                  currentPage={magdyInPaging.page}
                  totalItems={magdyInPaging.totalItems}
                  pageSize={magdyInPaging.pageSize}
                  onPageChange={magdyInPaging.setPage}
                  onPageSizeChange={magdyInPaging.setPageSize}
                  itemLabel="عملية وارد"
                  compact
                />
              </div>
            )}
          </div>
        )}

        {/* مربع الصادر */}
        {canViewOutgoing && (
          <div className="border-2 border-rose-300 bg-rose-50/70 rounded-2xl overflow-hidden shadow-xs">
            <div className="p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0">
                    <ArrowUpRight className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold text-rose-950">الصادر</h3>
                    <div className="text-xs text-rose-800">
                      <span className="font-mono-num font-bold">{stats.outgoingCount}</span> تحويل معتمد
                    </div>
                  </div>
                </div>
                <div className="text-left">
                  <div className="text-[11px] font-medium text-rose-800">إجمالي الصادر</div>
                  <div className="text-2xl sm:text-3xl font-extrabold font-mono-num text-rose-900 privacy-mask">
                    {formatPiasters(stats.totalOutgoingPiasters)}
                  </div>
                  {stats.totalOutgoingBankFeesPiasters !== 0 && (
                    <div className="text-[11px] font-mono-num font-bold text-amber-800 mt-0.5 privacy-mask">
                      عمولات البنك: {formatPiasters(stats.totalOutgoingBankFeesPiasters)}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs font-semibold text-amber-950 leading-relaxed text-center">
                سيتم خصم العمولات البنكية مع كل عملية صادر حسب تعرفة البنك، وتُخصم من قيمة الوارد (المبلغ الأساسي).
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyOutgoing()}
                  className="flex-1 min-w-[82px] px-2.5 py-1.5 rounded-lg bg-white/90 hover:bg-white border border-rose-200 text-[11px] font-semibold text-rose-900 flex items-center justify-center gap-1 cursor-pointer transition-colors"
                >
                  {copiedOutgoing ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedOutgoing ? 'تم النسخ' : 'نسخ الصادر'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportOutgoingExcel}
                  className="flex-1 min-w-[82px] px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-[11px] font-semibold text-white flex items-center justify-center gap-1 cursor-pointer transition-colors"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>تصدير Excel</span>
                </button>
                {onPrintReport && (
                  <button
                    type="button"
                    onClick={handlePrintOutgoing}
                    className="flex-1 min-w-[82px] px-2.5 py-1.5 rounded-lg bg-rose-950 hover:bg-rose-900 text-[11px] font-semibold text-white flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setOutgoingExpanded((v) => !v)}
                className="w-full py-2 px-3 rounded-xl bg-white/80 hover:bg-white border border-rose-200 text-xs font-bold text-rose-900 flex items-center justify-between cursor-pointer transition-colors"
              >
                <span>{outgoingExpanded ? 'إخفاء تفاصيل عمليات الصادر' : `عرض تفاصيل عمليات الصادر (${filteredOutgoing.length})`}</span>
                {outgoingExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
            </div>

            {outgoingExpanded && (
              <div className="bg-white border-t border-rose-200 divide-y divide-slate-100">
                {outgoingDropdownItems.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">لا توجد عمليات صادر مطابقة حالياً</div>
                ) : (
                  magdyOutPaging.pagedItems.map((item) => {
                    if (item.kind === 'group') {
                      const g = item.group;
                      const groupFee = g.txs.reduce((sum, t) => sum + Number(t.bankFeePiasters || 0), 0);
                      return (
                        <div key={item.key} className="p-2.5 bg-indigo-50/40">
                          <div className="rounded-xl border border-indigo-200 bg-white p-3 space-y-2 shadow-2xs">
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0 flex items-center gap-1.5">
                                <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white flex items-center justify-center shrink-0">
                                  <Link2 className="w-3.5 h-3.5" />
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-indigo-950 truncate">{g.label}</div>
                                  <div className="text-[10px] font-medium text-indigo-700">
                                    {g.txs.length} عمليات مدمجة
                                  </div>
                                </div>
                              </div>
                              <div className="text-left shrink-0">
                                <div className="text-[10px] text-slate-500">الإجمالي المرسل</div>
                                <div className="font-mono-num font-extrabold text-sm text-rose-700">
                                  {formatPiasters(g.totalAmountPiasters)}
                                </div>
                                {groupFee !== 0 && (
                                  <div className="text-[10px] font-mono-num font-bold text-amber-700 privacy-mask">
                                    عمولة البنك: {formatPiasters(groupFee)}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-indigo-100">
                              {g.txs.map((t) => {
                                const txFee = Number(t.bankFeePiasters || 0);
                                return (
                                  <span
                                    key={t.id}
                                    className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-[10px] font-mono-num text-slate-700 inline-flex items-center gap-1"
                                  >
                                    <span className="font-bold text-slate-900">{t.txCode}</span>
                                    <span className="text-rose-700 font-semibold">{formatPiasters(t.amountPiasters)}</span>
                                    {txFee !== 0 && (
                                      <span className="text-amber-700 font-semibold">
                                        (بنك: {formatPiasters(txFee)})
                                      </span>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    }
                    const tx = item.tx;
                    const isRev = tx.entryKind === 'reversal';
                    const isXfer = isInternalTransfer(tx);
                    return (
                      <div
                        key={item.key}
                        className={`px-4 py-3 text-xs ${
                          isRev ? 'bg-amber-50/70' : isXfer ? 'bg-indigo-50/40' : tx.hasReversal ? 'opacity-60' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono-num font-bold text-slate-900">{tx.txCode}</span>
                              {isXfer && <span className="text-[10px] font-bold text-indigo-800 bg-indigo-100 px-1.5 py-0.5 rounded">تحويل داخلي</span>}
                              {isRev && <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">عكسي</span>}
                              {tx.hasReversal && <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">معكوسة</span>}
                            </div>
                            <div className="text-slate-700 font-medium truncate">
                              {tx.recipientName || tx.recipientPhone || '—'}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono-num flex items-center gap-2 flex-wrap">
                              <span>{tx.txDateCairo}</span>
                              {(tx.limitWalletNumber || tx.walletName) && (
                                <span className="inline-flex items-center gap-1 text-slate-600">
                                  {(tx.channel === 'vodafone_cash' || tx.channel === 'instapay') ? (
                                    <ChannelBrandIcon channel={tx.channel} size="xs" />
                                  ) : (
                                    <Wallet className="w-3 h-3" />
                                  )}
                                  <span dir="ltr">{tx.limitWalletNumber || tx.walletName}</span>
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-left shrink-0">
                            <div
                              className={`font-mono-num font-extrabold text-sm privacy-mask ${
                                tx.amountPiasters < 0 ? 'text-amber-700' : 'text-rose-700'
                              }`}
                            >
                              {formatPiasters(tx.amountPiasters)}
                            </div>
                            {Number(tx.bankFeePiasters || 0) !== 0 && (
                              <div className="text-[10px] font-mono-num font-bold text-amber-700 mt-0.5 privacy-mask">
                                عمولة البنك: {formatPiasters(Number(tx.bankFeePiasters || 0))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <PaginationBar
                  currentPage={magdyOutPaging.page}
                  totalItems={magdyOutPaging.totalItems}
                  pageSize={magdyOutPaging.pageSize}
                  onPageChange={magdyOutPaging.setPage}
                  onPageSizeChange={magdyOutPaging.setPageSize}
                  itemLabel="بند صادر"
                  compact
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Net Remaining & Profit-Deducted Boxes + Notice */}
      {canViewIncoming && canViewOutgoing && (
        <div className="space-y-3">
          <div className="bg-slate-900 text-white rounded-2xl px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs text-slate-300">المبلغ المتبقي (الفرق)</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                بدون أي خصومات
              </div>
            </div>
            <div
              className={`text-2xl sm:text-3xl font-extrabold font-mono-num privacy-mask ${
                stats.differencePiasters < 0 ? 'text-rose-300' : 'text-emerald-300'
              }`}
            >
              {formatPiasters(stats.differencePiasters)}
            </div>
          </div>

          {/* Two Channel Available Balance Boxes: Vodafone Cash & InstaPay */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border-2 border-red-200 bg-red-50/55 px-3.5 sm:px-5 py-3.5 space-y-2">
              <div className="flex items-center gap-2 min-w-0">
                <ChannelBrandIcon channel="vodafone_cash" size="sm" framed />
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-slate-900 leading-tight truncate">
                    فودافون كاش
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-slate-600 leading-tight">
                    المتوفر الحالي بالمحافظ
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-center gap-1.5 pt-1">
                <div
                  className={`text-lg sm:text-2xl font-extrabold font-mono-num text-center privacy-mask ${
                    stats.vodafoneCash.availablePiasters < 0 ? 'text-rose-700' : 'text-red-800'
                  }`}
                >
                  {formatPiasters(stats.vodafoneCash.availablePiasters)}
                </div>
                <CopyButton
                  value={formatPiasters(stats.vodafoneCash.availablePiasters)}
                  title="نسخ المتوفر فودافون كاش"
                />
              </div>
              <div className="pt-1.5 border-t border-red-200/70 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[10px] font-mono-num text-slate-600 privacy-mask">
                <span>وارد: {formatPiasters(stats.vodafoneCash.incomingPiasters)}</span>
                <span>·</span>
                <span>صادر: {formatPiasters(stats.vodafoneCash.outgoingPiasters)}</span>
                {stats.vodafoneCash.internalNetPiasters !== 0 && (
                  <>
                    <span>·</span>
                    <span className="text-indigo-700 font-bold">
                      داخلي: {stats.vodafoneCash.internalNetPiasters > 0 ? '+' : ''}
                      {formatPiasters(stats.vodafoneCash.internalNetPiasters)}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="rounded-2xl border-2 border-purple-200 bg-purple-50/55 px-3.5 sm:px-5 py-3.5 space-y-2">
              <div className="flex items-center gap-2 min-w-0">
                <ChannelBrandIcon channel="instapay" size="sm" framed />
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-bold text-slate-900 leading-tight truncate">
                    إنستاباي
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-slate-600 leading-tight">
                    المتوفر الحالي بالحسابات
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-center gap-1.5 pt-1">
                <div
                  className={`text-lg sm:text-2xl font-extrabold font-mono-num text-center privacy-mask ${
                    stats.instapay.availablePiasters < 0 ? 'text-rose-700' : 'text-purple-900'
                  }`}
                >
                  {formatPiasters(stats.instapay.availablePiasters)}
                </div>
                <CopyButton
                  value={formatPiasters(stats.instapay.availablePiasters)}
                  title="نسخ المتوفر إنستاباي"
                />
              </div>
              <div className="pt-1.5 border-t border-purple-200/70 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-[10px] font-mono-num text-slate-600">
                <span>وارد: {formatPiasters(stats.instapay.incomingPiasters)}</span>
                <span>·</span>
                <span>صادر: {formatPiasters(stats.instapay.outgoingPiasters)}</span>
                {stats.instapay.internalNetPiasters !== 0 && (
                  <>
                    <span>·</span>
                    <span className="text-indigo-700 font-bold">
                      داخلي: {stats.instapay.internalNetPiasters > 0 ? '+' : ''}
                      {formatPiasters(stats.instapay.internalNetPiasters)}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          {stats.hasOtherChannels && stats.otherChannelsAvailablePiasters !== 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 flex items-center justify-between text-xs text-slate-700">
              <span className="font-medium">قنوات أخرى</span>
              <span className="font-mono-num font-bold">{formatPiasters(stats.otherChannelsAvailablePiasters)}</span>
            </div>
          )}

          {/* Final Combined Result Below the Two Boxes */}
          <div className="border-2 border-indigo-300 bg-indigo-50/80 text-indigo-950 rounded-2xl px-4 sm:px-6 py-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs sm:text-sm font-bold text-indigo-950">
                  الحصيلة النهائية (مجموع فودافون كاش + إنستاباي)
                </div>
                <div className="text-[11px] text-indigo-800 mt-0.5 font-mono-num">
                  بعد خصم الربح الفعلي المسجل: {formatPiasters(stats.profit3PercentPiasters)} · وعمولات البنك: {formatPiasters(stats.totalBankFeesPiasters)}
                  {stats.profitRoundingDiffPiasters !== 0 && (
                    <span className="block text-[10px] text-indigo-700/90 mt-0.5">
                      مطابق للخزائن (فرق تقريب النسبة لكل عملية: {formatPiasters(Math.abs(stats.profitRoundingDiffPiasters))})
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <div
                  className={`text-2xl sm:text-3xl font-extrabold font-mono-num privacy-mask ${
                    stats.remainingAfterProfitPiasters < 0 ? 'text-rose-700' : 'text-indigo-900'
                  }`}
                >
                  {formatPiasters(stats.remainingAfterProfitPiasters)}
                </div>
                <CopyButton
                  value={formatPiasters(stats.remainingAfterProfitPiasters)}
                  title="نسخ المتبقي النهائي"
                  size="sm"
                />
              </div>
            </div>
            <div className="pt-2 border-t border-indigo-200/80 text-center space-y-1">
              <div className="text-base sm:text-lg font-extrabold text-indigo-950">
                متاح للإرسال
              </div>
              <div className="text-[11px] font-medium text-indigo-800 leading-relaxed">
                لا يشمل عمولات البنك الخاصة بالتحويلات الجديدة — تُخصم تعرفة البنك تلقائياً عند تنفيذ كل صادر جديد
              </div>
            </div>
          </div>

          {/* Explicit Arithmetic Breakdown Box */}
          <div className="border-2 border-slate-300 bg-white rounded-2xl px-4 sm:px-6 py-4 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <h4 className="text-xs sm:text-sm font-extrabold text-slate-900">
                العملية الحسابية النهائية
              </h4>
              <span className="text-[11px] text-slate-500 font-medium">
                الوارد − الصادر − 3% − عمولات البنك = المتبقي
              </span>
            </div>

            <div className="space-y-2 text-xs sm:text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-700">الوارد</span>
                <span className="font-mono-num font-bold text-emerald-700">
                  {formatPiasters(stats.totalIncomingPiasters)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-700">− الصادر</span>
                <span className="font-mono-num font-bold text-rose-700">
                  − {formatPiasters(stats.totalOutgoingPiasters)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-700">− العمولة (3%)</span>
                <span className="font-mono-num font-bold text-indigo-700">
                  − {formatPiasters(stats.profit3PercentPiasters)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold text-slate-700">− عمولات البنك</span>
                <span className="font-mono-num font-bold text-amber-700">
                  − {formatPiasters(stats.totalBankFeesPiasters)}
                </span>
              </div>
              {stats.internalNetPiasters !== 0 && (
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-slate-700">
                    {stats.internalNetPiasters > 0 ? '+ صافي تحويلات داخلية' : '− صافي تحويلات داخلية'}
                  </span>
                  <span className="font-mono-num font-bold text-indigo-700">
                    {stats.internalNetPiasters > 0 ? '+' : '−'}{' '}
                    {formatPiasters(Math.abs(stats.internalNetPiasters))}
                  </span>
                </div>
              )}
              <div className="pt-2.5 mt-1 border-t-2 border-slate-900 flex items-center justify-between gap-3">
                <span className="text-sm sm:text-base font-extrabold text-slate-900">
                  = المتبقي
                </span>
                <span
                  className={`text-lg sm:text-2xl font-extrabold font-mono-num ${
                    stats.remainingAfterProfitPiasters < 0 ? 'text-rose-700' : 'text-slate-900'
                  }`}
                >
                  {formatPiasters(stats.remainingAfterProfitPiasters)}
                </span>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-center space-y-1">
              <div className="text-xs font-mono-num text-slate-700 leading-relaxed flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5">
                <span className="text-emerald-700 font-bold">{formatPiasters(stats.totalIncomingPiasters)}</span>
                <span>−</span>
                <span className="text-rose-700 font-bold">{formatPiasters(stats.totalOutgoingPiasters)}</span>
                <span>−</span>
                <span className="text-indigo-700 font-bold">{formatPiasters(stats.profit3PercentPiasters)}</span>
                <span>−</span>
                <span className="text-amber-700 font-bold">{formatPiasters(stats.totalBankFeesPiasters)}</span>
                {stats.internalNetPiasters !== 0 && (
                  <>
                    <span>{stats.internalNetPiasters > 0 ? '+' : '−'}</span>
                    <span className="text-indigo-700 font-bold">
                      {formatPiasters(Math.abs(stats.internalNetPiasters))}
                    </span>
                  </>
                )}
                <span>=</span>
                <span className="text-slate-900 font-extrabold">
                  {formatPiasters(stats.remainingAfterProfitPiasters)}
                </span>
              </div>
              <p className="text-[11px] sm:text-xs font-semibold text-slate-700 leading-relaxed pt-1 border-t border-slate-200/80">
                المتاح للإرسال من جميع المحافظ، ويتم خصم عمولات البنك تلقائياً وقت إرسال الصادر.
              </p>
            </div>
          </div>

          <div className="border border-amber-300 bg-amber-50 rounded-2xl px-4 py-3.5 text-center space-y-2.5">
            <div>
              <span className="text-xs font-bold text-amber-800">تنبيه: </span>
              <span className="text-xs sm:text-sm font-bold text-amber-950">
                عمولات البنك وقدرها <span className="font-mono-num">{formatPiasters(stats.totalBankFeesPiasters)}</span> تم خصمها من مبلغ الوارد الأساسي
              </span>
            </div>
            <div className="pt-2 border-t border-amber-200/80 text-center">
              <div className="text-xs font-semibold text-amber-900">عمولات البنك حتى الآن</div>
              <div className="text-lg sm:text-xl font-extrabold font-mono-num text-amber-950 mt-0.5">
                {formatPiasters(stats.totalBankFeesPiasters)}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
