import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Coins,
  CreditCard,
  Download,
  Landmark,
  Layers,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  Snowflake,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { PrintableReportData } from '../lib/exportUtils.ts';
import {
  FROZEN_CHANNELS,
  FROZEN_CURRENCIES,
  calculateFrozenFeeCents,
  centsToEditableInput,
  computeFrozenStats,
  computeImpliedRateText,
  formatFrozenAmount,
  parseFrozenAmountToCents,
} from '../shared/frozenFunds.ts';
import { isLimitChannel } from '../shared/limits.ts';
import { formatPercentFromThousandths, getCairoNow, parsePercentToThousandths } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import { PaginationBar, usePagination } from './Pagination.tsx';
import {
  FROZEN_CHANNEL_DEFAULT_CURRENCY,
  FROZEN_CHANNEL_LABELS,
  FROZEN_CURRENCY_LABELS,
  FROZEN_CURRENCY_SHORT,
  FROZEN_DEFAULT_FEE_PERCENT_THOUSANDTHS,
  type AuthUser,
  type FrozenChannel,
  type FrozenCurrency,
  type FrozenTransaction,
  type FrozenTxKind,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';
import { CopyButton } from './CopyButton.tsx';
import { QuickDateFilterBar } from './QuickDateFilterBar.tsx';

interface FrozenFundsViewProps {
  user: AuthUser;
  previewMode?: boolean;
  onPrintReport?: (report: PrintableReportData) => void;
}

type FrozenTab = 'all' | 'incoming' | 'outgoing' | 'transfer' | 'paypal' | 'balances';

const CHANNEL_BADGE_STYLE: Record<FrozenChannel, string> = {
  vodafone_cash: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800/60',
  orange_cash: 'bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/50 dark:text-orange-200 dark:border-orange-800/60',
  etisalat_cash: 'bg-lime-50 text-lime-800 border-lime-200 dark:bg-lime-950/50 dark:text-lime-200 dark:border-lime-800/60',
  instapay: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-200 dark:border-violet-800/60',
  usdt: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/50 dark:text-teal-200 dark:border-teal-800/60',
  paypal: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800/60',
  bank_account: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-200 dark:border-sky-800/60',
  other: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700',
};

const ACCOUNT_PLACEHOLDER: Record<FrozenChannel, string> = {
  vodafone_cash: 'مثال: 010...',
  orange_cash: 'مثال: 012...',
  etisalat_cash: 'مثال: 011...',
  instapay: 'مثال: name@instapay أو 010...',
  usdt: 'مثال: عنوان TRC20 أو اسم المحفظة (Binance)',
  paypal: 'مثال: name@example.com (بريد PayPal)',
  bank_account: 'مثال: اسم البنك / رقم الحساب',
  other: 'مثال: رقم أو وصف الحساب',
};

const FrozenChannelIcon: React.FC<{ channel: FrozenChannel; size?: 'sm' | 'md' }> = ({
  channel,
  size = 'sm',
}) => {
  if (isLimitChannel(channel)) {
    return <ChannelBrandIcon channel={channel} size={size === 'md' ? 'md' : 'xs'} framed />;
  }
  const box = size === 'md' ? 'w-10 h-10 rounded-xl' : 'w-6 h-6 rounded-md';
  const icon = size === 'md' ? 'w-5 h-5' : 'w-3.5 h-3.5';
  if (channel === 'paypal') {
    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 bg-blue-600 text-white font-black shadow-xs ${box}`}
        title="PayPal"
      >
        <span className={size === 'md' ? 'text-base leading-none' : 'text-[11px] leading-none'}>P</span>
      </span>
    );
  }
  if (channel === 'usdt') {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 bg-teal-50 border border-teal-200 text-teal-700 ${box}`}>
        <Coins className={icon} />
      </span>
    );
  }
  if (channel === 'orange_cash') {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 bg-orange-50 border border-orange-200 text-orange-600 ${box}`}>
        <Smartphone className={icon} />
      </span>
    );
  }
  if (channel === 'etisalat_cash') {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 bg-lime-50 border border-lime-200 text-lime-700 ${box}`}>
        <Smartphone className={icon} />
      </span>
    );
  }
  if (channel === 'bank_account') {
    return (
      <span className={`inline-flex items-center justify-center shrink-0 bg-sky-50 border border-sky-200 text-sky-700 ${box}`}>
        <Landmark className={icon} />
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center justify-center shrink-0 bg-slate-100 border border-slate-200 text-slate-600 ${box}`}>
      <Wallet className={icon} />
    </span>
  );
};

interface ModalState {
  open: boolean;
  kind: FrozenTxKind;
  editing: FrozenTransaction | null;
  presetChannel?: FrozenChannel;
}

interface FormState {
  channel: FrozenChannel;
  currency: FrozenCurrency;
  accountLabel: string;
  partyName: string;
  amount: string;
  feePercent: string;
  fixedFee: string;
  toChannel: FrozenChannel;
  toCurrency: FrozenCurrency;
  toAccountLabel: string;
  toAmount: string;
  txDateCairo: string;
  referenceNumber: string;
  notes: string;
}

function makeDefaultForm(kind: FrozenTxKind, presetChannel?: FrozenChannel): FormState {
  const ch: FrozenChannel = presetChannel ?? (kind === 'transfer' ? 'instapay' : 'instapay');
  const cur: FrozenCurrency = FROZEN_CHANNEL_DEFAULT_CURRENCY[ch] ?? 'EGP';
  return {
    channel: ch,
    currency: cur,
    accountLabel: '',
    partyName: '',
    amount: '',
    feePercent: kind === 'incoming' ? '2' : '0',
    fixedFee: '0',
    toChannel: ch === 'usdt' ? 'instapay' : 'usdt',
    toCurrency: ch === 'usdt' ? 'EGP' : 'USDT',
    toAccountLabel: '',
    toAmount: '',
    txDateCairo: getCairoNow().cairoDisplay,
    referenceNumber: '',
    notes: '',
  };
}

function csvCell(val: unknown): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  return `"${s.replace(/"/g, '""')}"`;
}

export const FrozenFundsView: React.FC<FrozenFundsViewProps> = ({
  user,
  previewMode = false,
  onPrintReport,
}) => {
  const canManage = !previewMode && userHasPermission(user, 'fin.frozen_funds.manage');

  const [transactions, setTransactions] = useState<FrozenTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<FrozenTab>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [channelFilter, setChannelFilter] = useState<'all' | FrozenChannel>('all');
  const [currencyFilter, setCurrencyFilter] = useState<'all' | FrozenCurrency>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [modal, setModal] = useState<ModalState>({ open: false, kind: 'incoming', editing: null });
  const [form, setForm] = useState<FormState>(() => makeDefaultForm('incoming'));
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FrozenTransaction | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listFrozenTransactions();
      setTransactions(res.transactions);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بيانات قسم الأموال المجمدة');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, user.workspaceId]);

  const todayCairo = getCairoNow().cairoDate;

  const fullStats = useMemo(
    () => computeFrozenStats(transactions, todayCairo),
    [transactions, todayCairo]
  );

  const channelBalanceLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of fullStats.byChannelCurrency) {
      map.set(`${row.channel}__${row.currency}`, row.balanceCents);
    }
    return map;
  }, [fullStats.byChannelCurrency]);

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (activeTab === 'incoming' && tx.kind !== 'incoming') return false;
      if (activeTab === 'outgoing' && tx.kind !== 'outgoing') return false;
      if (activeTab === 'transfer' && tx.kind !== 'transfer') return false;
      if (
        activeTab === 'paypal' &&
        tx.channel !== 'paypal' &&
        !(tx.kind === 'transfer' && tx.toChannel === 'paypal')
      ) {
        return false;
      }
      if (channelFilter !== 'all') {
        const matches =
          tx.channel === channelFilter || (tx.kind === 'transfer' && tx.toChannel === channelFilter);
        if (!matches) return false;
      }
      if (currencyFilter !== 'all') {
        const matches =
          tx.currency === currencyFilter || (tx.kind === 'transfer' && tx.toCurrency === currencyFilter);
        if (!matches) return false;
      }
      const txDate = (tx.txDateCairo || '').slice(0, 10);
      if (dateFrom && txDate < dateFrom) return false;
      if (dateTo && txDate > dateTo) return false;
      if (q) {
        const hay = [
          tx.txCode,
          tx.partyName,
          tx.accountLabel,
          tx.toAccountLabel,
          tx.referenceNumber,
          tx.notes,
          FROZEN_CHANNEL_LABELS[tx.channel],
          tx.toChannel ? FROZEN_CHANNEL_LABELS[tx.toChannel] : '',
          tx.currency,
          tx.toCurrency || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, activeTab, channelFilter, currencyFilter, dateFrom, dateTo, searchQuery]);

  const txPaging = usePagination(filteredTransactions, 25);

  const openCreate = (kind: FrozenTxKind, presetChannel?: FrozenChannel) => {
    setFormError(null);
    setNotice(null);
    setForm(makeDefaultForm(kind, presetChannel));
    setModal({ open: true, kind, editing: null, presetChannel });
  };

  const openEdit = (tx: FrozenTransaction) => {
    setFormError(null);
    setNotice(null);
    setForm({
      channel: tx.channel,
      currency: tx.currency,
      accountLabel: tx.accountLabel || '',
      partyName: tx.partyName || '',
      amount: centsToEditableInput(tx.amountCents),
      feePercent:
        tx.kind === 'incoming'
          ? String(tx.feePercentThousandths / 1000)
          : '0',
      fixedFee: tx.kind !== 'incoming' ? centsToEditableInput(tx.feeCents) || '0' : '0',
      toChannel: tx.toChannel ?? 'usdt',
      toCurrency: tx.toCurrency ?? 'USDT',
      toAccountLabel: tx.toAccountLabel || '',
      toAmount: tx.toAmountCents ? centsToEditableInput(tx.toAmountCents) : '',
      txDateCairo: tx.txDateCairo || getCairoNow().cairoDisplay,
      referenceNumber: tx.referenceNumber || '',
      notes: tx.notes || '',
    });
    setModal({ open: true, kind: tx.kind, editing: tx });
  };

  // Live preview inside modal
  const liveCalc = useMemo(() => {
    const amountCents = parseFrozenAmountToCents(form.amount);
    const validAmount = Number.isFinite(amountCents) && amountCents > 0 ? amountCents : 0;

    if (modal.kind === 'incoming') {
      const pct = parsePercentToThousandths(form.feePercent);
      const validPct = Number.isFinite(pct) && pct >= 0 ? pct : FROZEN_DEFAULT_FEE_PERCENT_THOUSANDTHS;
      const feeCents = calculateFrozenFeeCents(validAmount, validPct);
      const netCents = Math.max(0, validAmount - feeCents);
      return { validAmount, validPct, feeCents, netCents, toAmountCents: 0, rateText: '' };
    }
    const feeRaw = form.fixedFee.trim() ? parseFrozenAmountToCents(form.fixedFee) : 0;
    const feeCents = Number.isFinite(feeRaw) && feeRaw >= 0 ? feeRaw : 0;
    if (modal.kind === 'outgoing') {
      return {
        validAmount,
        validPct: 0,
        feeCents,
        netCents: validAmount + feeCents,
        toAmountCents: 0,
        rateText: '',
      };
    }
    const toRaw = parseFrozenAmountToCents(form.toAmount);
    const toAmountCents = Number.isFinite(toRaw) && toRaw > 0 ? toRaw : 0;
    const rateText = computeImpliedRateText(
      validAmount,
      form.currency,
      toAmountCents,
      form.toCurrency
    );
    return {
      validAmount,
      validPct: 0,
      feeCents,
      netCents: validAmount + feeCents,
      toAmountCents,
      rateText,
    };
  }, [form.amount, form.feePercent, form.fixedFee, form.toAmount, form.currency, form.toCurrency, modal.kind]);

  const currentSourceBalanceCents = channelBalanceLookup.get(`${form.channel}__${form.currency}`) ?? 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    const amountCents = parseFrozenAmountToCents(form.amount);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      setFormError('يرجى إدخال مبلغ صحيح أكبر من صفر');
      return;
    }

    let feePercentThousandths = 0;
    let feeCents = 0;
    let toAmountCents: number | null = null;

    if (modal.kind === 'incoming') {
      const parsedPct = parsePercentToThousandths(form.feePercent);
      if (!Number.isFinite(parsedPct) || parsedPct < 0 || parsedPct > 100000) {
        setFormError('نسبة الاقتطاع يجب أن تكون بين 0% و 100%');
        return;
      }
      feePercentThousandths = parsedPct;
      feeCents = calculateFrozenFeeCents(amountCents, parsedPct);
    } else if (modal.kind === 'outgoing') {
      const parsedFee = form.fixedFee.trim() ? parseFrozenAmountToCents(form.fixedFee) : 0;
      if (!Number.isFinite(parsedFee) || parsedFee < 0) {
        setFormError('يرجى إدخال رسوم صحيحة أو تركها 0');
        return;
      }
      feeCents = parsedFee;
    } else {
      const parsedFee = form.fixedFee.trim() ? parseFrozenAmountToCents(form.fixedFee) : 0;
      if (!Number.isFinite(parsedFee) || parsedFee < 0) {
        setFormError('يرجى إدخال رسوم تحويل صحيحة أو تركها 0');
        return;
      }
      const parsedTo = parseFrozenAmountToCents(form.toAmount);
      if (!Number.isFinite(parsedTo) || parsedTo <= 0) {
        setFormError('يرجى إدخال المبلغ المستلم في الوجهة أكبر من صفر');
        return;
      }
      if (form.channel === form.toChannel && form.currency === form.toCurrency && form.accountLabel.trim() === form.toAccountLabel.trim()) {
        setFormError('لا يمكن التحويل إلى نفس الوسيلة والعملة ونفس الحساب');
        return;
      }
      feeCents = parsedFee;
      toAmountCents = parsedTo;
    }

    setBusy(true);
    try {
      const payload = {
        kind: modal.kind,
        channel: form.channel,
        currency: form.currency,
        accountLabel: form.accountLabel.trim(),
        partyName: form.partyName.trim(),
        amountCents,
        feePercentThousandths,
        feeCents,
        toChannel: modal.kind === 'transfer' ? form.toChannel : null,
        toCurrency: modal.kind === 'transfer' ? form.toCurrency : null,
        toAccountLabel: modal.kind === 'transfer' ? form.toAccountLabel.trim() : '',
        toAmountCents: modal.kind === 'transfer' ? toAmountCents : null,
        exchangeRateText: modal.kind === 'transfer' ? liveCalc.rateText : '',
        txDateCairo: form.txDateCairo.trim() || getCairoNow().cairoDisplay,
        referenceNumber: form.referenceNumber.trim(),
        notes: form.notes.trim(),
      };

      if (modal.editing) {
        await api.updateFrozenTransaction(modal.editing.id, payload);
        setNotice(`تم تحديث العملية ${modal.editing.txCode} بنجاح`);
      } else {
        const res = await api.createFrozenTransaction(payload);
        setNotice(
          modal.kind === 'incoming'
            ? `تم تسجيل الوارد المجمد ${res.transaction.txCode} واقتطاع ${formatFrozenAmount(res.transaction.feeCents, res.transaction.currency)} (${formatPercentFromThousandths(res.transaction.feePercentThousandths)}) فوراً`
            : modal.kind === 'outgoing'
            ? `تم تسجيل الصادر المجمد ${res.transaction.txCode} بنجاح`
            : `تم تنفيذ التحويل الداخلي ${res.transaction.txCode} بنجاح`
        );
      }
      setModal({ open: false, kind: 'incoming', editing: null });
      await loadData();
    } catch (err: any) {
      setFormError(err?.message || 'تعذر حفظ العملية');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.deleteFrozenTransaction(deleteTarget.id);
      const code = deleteTarget.txCode;
      setDeleteTarget(null);
      setNotice(`تم حذف العملية ${code} من قسم الأموال المجمدة`);
      await loadData();
    } catch (err: any) {
      setError(err?.message || 'تعذر حذف العملية');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'الكود',
      'النوع',
      'التاريخ',
      'الوسيلة',
      'الحساب/الرقم/البريد',
      'الطرف',
      'المبلغ الإجمالي',
      'العملة',
      'الاقتطاع / الرسوم',
      'الصافي',
      'إلى وسيلة (للتحويل)',
      'إلى حساب',
      'المبلغ المستلم',
      'عملة الوجهة',
      'سعر الصرف',
      'المرجع',
      'ملاحظات',
    ];
    const rows = filteredTransactions.map((tx) => [
      tx.txCode,
      tx.kind === 'incoming' ? 'وارد مجمد' : tx.kind === 'outgoing' ? 'صادر مجمد' : 'تحويل داخلي',
      tx.txDateCairo,
      FROZEN_CHANNEL_LABELS[tx.channel],
      tx.accountLabel,
      tx.partyName,
      formatFrozenAmount(tx.amountCents, tx.currency, false),
      tx.currency,
      formatFrozenAmount(tx.feeCents, tx.currency, false),
      formatFrozenAmount(tx.netAmountCents, tx.currency, false),
      tx.toChannel ? FROZEN_CHANNEL_LABELS[tx.toChannel] : '',
      tx.toAccountLabel,
      tx.toAmountCents !== null && tx.toCurrency ? formatFrozenAmount(tx.toAmountCents, tx.toCurrency, false) : '',
      tx.toCurrency || '',
      tx.exchangeRateText,
      tx.referenceNumber,
      tx.notes,
    ]);
    const csv = '\uFEFF' + [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `frozen_funds_${getCairoNow().cairoDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    if (!onPrintReport) return;
    const summaryPairs = fullStats.byCurrency.map((s) => ({
      label: `الرصيد المتاح (${FROZEN_CURRENCY_SHORT[s.currency]})`,
      value: `${formatFrozenAmount(s.balanceCents, s.currency)} | اقتطاع 2%: ${formatFrozenAmount(s.incomingFeesCents, s.currency)}`,
    }));
    onPrintReport({
      title: 'تقرير الأموال المجمدة (مستقل تماماً)',
      subtitle: `عدد الحركات المعروضة: ${filteredTransactions.length} — منفصل تماماً عن جميع حسابات البرنامج الرئيسية`,
      generatedAt: getCairoNow().cairoDisplay,
      summaryPairs: summaryPairs.slice(0, 6),
      headers: ['الكود', 'النوع', 'التاريخ', 'الوسيلة', 'المبلغ', 'الرسوم/2%', 'الصافي / التحويل', 'الطرف / الحساب'],
      rows: filteredTransactions.map((tx) => [
        tx.txCode,
        tx.kind === 'incoming' ? 'وارد' : tx.kind === 'outgoing' ? 'صادر' : 'تحويل داخلي',
        tx.txDateCairo,
        FROZEN_CHANNEL_LABELS[tx.channel] + (tx.kind === 'transfer' && tx.toChannel ? ` ← ${FROZEN_CHANNEL_LABELS[tx.toChannel]}` : ''),
        formatFrozenAmount(tx.amountCents, tx.currency),
        tx.feeCents > 0 ? formatFrozenAmount(tx.feeCents, tx.currency) : '—',
        tx.kind === 'transfer' && tx.toCurrency && tx.toAmountCents !== null
          ? formatFrozenAmount(tx.toAmountCents, tx.toCurrency)
          : formatFrozenAmount(tx.netAmountCents, tx.currency),
        [tx.partyName, tx.accountLabel].filter(Boolean).join(' · ') || '—',
      ]),
    });
  };

  const tabs: { id: FrozenTab; label: string; count?: number }[] = [
    { id: 'all', label: 'كل الحركات', count: fullStats.totalCount },
    { id: 'incoming', label: 'الوارد (خصم 2%)', count: fullStats.incomingCount },
    { id: 'outgoing', label: 'الصادر', count: fullStats.outgoingCount },
    { id: 'transfer', label: 'تحويل داخلي / تبديل عملة', count: fullStats.transferCount },
    { id: 'paypal', label: 'PayPal (إرسال واستقبال)', count: fullStats.paypalCount },
    { id: 'balances', label: 'الأرصدة حسب الوسيلة', count: fullStats.byChannelCurrency.length },
  ];

  const isPaypalTab = activeTab === 'paypal';
  const showEmptyPlaceholder = fullStats.byCurrency.length === 0;

  return (
    <div className="space-y-5">
      {/* Header & Strict Isolation Notice */}
      <div className="rounded-2xl border border-cyan-200 dark:border-cyan-900/60 bg-gradient-to-l from-cyan-50/90 via-white to-blue-50/80 dark:from-slate-900 dark:via-slate-900 dark:to-cyan-950/30 p-4 sm:p-5 space-y-3 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-cyan-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Snowflake className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white leading-tight">
                أموال مجمدة
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                قسم مستقل تماماً لإدارة الأموال المجمدة و<strong>PayPal</strong> والتحويلات الداخلية بين العملات — يتم اقتطاع <strong>2% فوراً</strong> عند وصول أي وارد مجمد.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>تحديث</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredTransactions.length === 0}
              className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير CSV</span>
            </button>
            {onPrintReport && (
              <button
                type="button"
                onClick={handlePrint}
                disabled={filteredTransactions.length === 0}
                className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة</span>
              </button>
            )}
          </div>
        </div>

        {/* Strict Isolation Guarantee Strip */}
        <div className="flex items-start gap-2 rounded-xl bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 px-3 py-2 text-[11px] sm:text-xs text-amber-900 dark:text-amber-200">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>
            <strong>معزول 100% عن البرنامج الرئيسي:</strong> لا تدخل هذه الحركات في أرصدة المحافظ الرئيسية ولا في الوارد/الصادر العام ولا في الأرباح ولا في الحدود اليومية أو الشهرية، حتى عند استخدام نفس رقم المحفظة أو إنستاباي. جميع إحصائياتها تظهر في هذه الصفحة فقط.
          </span>
        </div>

        {/* Primary Action Buttons */}
        {canManage && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => openCreate('incoming')}
              className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>وارد مجمد (خصم 2%)</span>
            </button>
            <button
              type="button"
              onClick={() => openCreate('outgoing')}
              className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <ArrowUpRight className="w-4 h-4" />
              <span>صادر مجمد</span>
            </button>
            <button
              type="button"
              onClick={() => openCreate('transfer')}
              className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4" />
              <span>تحويل داخلي / تبديل عملة</span>
            </button>
            <button
              type="button"
              onClick={() => openCreate('incoming', 'paypal')}
              className="px-3.5 py-2 text-xs font-bold text-blue-700 dark:text-blue-200 bg-blue-50 dark:bg-blue-950/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 border border-blue-200 dark:border-blue-800 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>استقبال PayPal</span>
            </button>
            <button
              type="button"
              onClick={() => openCreate('outgoing', 'paypal')}
              className="px-3.5 py-2 text-xs font-bold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-blue-300 dark:border-blue-700/70 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowUpRight className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>إرسال PayPal</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs sm:text-sm">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm">
          {notice}
        </div>
      )}

      {/* Multi-Currency Isolated KPI Cards (never sums EGP + USD + USDT together) */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Layers className="w-4 h-4 text-cyan-600" />
            <span>ملخص الأرصدة المجمدة حسب العملة</span>
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            كل عملة منفصلة بدقة دون خلط
          </span>
        </div>

        {showEmptyPlaceholder ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(['EGP', 'USD', 'USDT'] as FrozenCurrency[]).map((cur) => (
              <div
                key={cur}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5 flex-wrap">
                    <span>{FROZEN_CURRENCY_LABELS[cur]}</span>
                    {cur === 'USD' && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800">
                        PayPal
                      </span>
                    )}
                  </span>
                  <span className="text-[11px] font-mono-num px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                    {cur}
                  </span>
                </div>
                <div className="text-xl font-extrabold font-mono-num text-slate-900 dark:text-white privacy-mask">
                  {formatFrozenAmount(0, cur)}
                </div>
                <div className="text-[11px] text-slate-400">
                  {cur === 'USD' ? 'يشمل رصيد PayPal · لا توجد حركات مسجلة بعد' : 'لا توجد حركات مسجلة بعد'}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {fullStats.byCurrency.map((st) => {
              const paypalUsdBalance =
                st.currency === 'USD'
                  ? fullStats.paypalByCurrency.find((p) => p.currency === 'USD')
                  : undefined;
              return (
                <div
                  key={st.currency}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                        <span>{FROZEN_CURRENCY_LABELS[st.currency]}</span>
                        {st.currency === 'USD' && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800">
                            PayPal
                          </span>
                        )}
                      </div>
                      <div
                        className={`text-xl font-extrabold font-mono-num mt-0.5 privacy-mask ${
                          st.balanceCents < 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {formatFrozenAmount(st.balanceCents, st.currency)}
                      </div>
                      {paypalUsdBalance && (
                        <div className="text-[11px] font-semibold text-blue-700 dark:text-blue-300 mt-0.5 privacy-mask">
                          PayPal: <span className="font-mono-num">{formatFrozenAmount(paypalUsdBalance.balanceCents, 'USD')}</span>
                        </div>
                      )}
                    </div>
                    <CopyButton
                      value={formatFrozenAmount(st.balanceCents, st.currency, false)}
                      title={`نسخ رصيد ${st.currency}`}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">وارد (إجمالي)</div>
                      <div className="font-bold font-mono-num text-emerald-700 dark:text-emerald-400 privacy-mask">
                        {formatFrozenAmount(st.incomingGrossCents, st.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">اقتطاع 2%</div>
                      <div className="font-bold font-mono-num text-amber-700 dark:text-amber-400 privacy-mask">
                        {formatFrozenAmount(st.incomingFeesCents, st.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">صادر</div>
                      <div className="font-bold font-mono-num text-rose-700 dark:text-rose-400 privacy-mask">
                        {formatFrozenAmount(st.outgoingCents + st.outgoingFeesCents, st.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">تحويلات (صافي)</div>
                      <div className="font-bold font-mono-num text-indigo-700 dark:text-indigo-300 privacy-mask">
                        {formatFrozenAmount(
                          st.transferInCents - (st.transferOutCents + st.transferOutFeesCents),
                          st.currency
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 text-xs font-bold rounded-xl border whitespace-nowrap inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                active
                  ? tab.id === 'paypal'
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-slate-900 text-white border-slate-900 dark:bg-cyan-600 dark:border-cyan-600'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tab.id === 'paypal' && <CreditCard className="w-3.5 h-3.5" />}
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-mono-num rounded-md leading-none ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Dedicated PayPal Overview Panel when PayPal Tab is selected */}
      {isPaypalTab && (
        <div className="rounded-2xl border border-blue-200 dark:border-blue-800/70 bg-gradient-to-l from-blue-50/80 via-white to-indigo-50/70 dark:from-blue-950/35 dark:via-slate-900 dark:to-slate-900 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <FrozenChannelIcon channel="paypal" size="md" />
              <div>
                <h3 className="text-base font-extrabold text-blue-950 dark:text-blue-100">
                  مدفوعات PayPal (إرسال واستقبال)
                </h3>
                <p className="text-xs text-blue-800/80 dark:text-blue-300/80">
                  ضمن قسم الأموال المجمدة — استقبال بخصم فوري 2% أو إرسال أو تحويل داخلي إلى USDT / إنستاباي
                </p>
              </div>
            </div>
            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openCreate('incoming', 'paypal')}
                  className="px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowDownLeft className="w-3.5 h-3.5" />
                  <span>استقبال PayPal</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreate('outgoing', 'paypal')}
                  className="px-3.5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>إرسال PayPal</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreate('transfer', 'paypal')}
                  className="px-3.5 py-2 text-xs font-bold text-blue-900 dark:text-blue-100 bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-700 hover:bg-blue-50 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>تحويل من PayPal</span>
                </button>
              </div>
            )}
          </div>

          {fullStats.paypalByCurrency.length === 0 ? (
            <div className="rounded-xl border border-dashed border-blue-200 dark:border-blue-800 p-4 text-center text-xs text-blue-800/70 dark:text-blue-300/70">
              لا توجد مدفوعات PayPal مسجلة بعد. استخدم زري «استقبال PayPal» أو «إرسال PayPal» أعلاه للبدء.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {fullStats.paypalByCurrency.map((pp) => (
                <div
                  key={pp.currency}
                  className="bg-white dark:bg-slate-900 rounded-xl border border-blue-200/80 dark:border-blue-800/60 p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-blue-800 dark:text-blue-200">
                      رصيد PayPal ({FROZEN_CURRENCY_SHORT[pp.currency]})
                    </span>
                    <span className="text-[11px] font-mono-num text-slate-500">{pp.txCount} حركة</span>
                  </div>
                  <div className="text-lg font-extrabold font-mono-num text-slate-900 dark:text-white privacy-mask">
                    {formatFrozenAmount(pp.balanceCents, pp.currency)}
                  </div>
                  <div className="flex items-center justify-between text-[11px] pt-1.5 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-emerald-700 dark:text-emerald-400 font-mono-num privacy-mask">
                      استقبال: {formatFrozenAmount(pp.incomingNetCents, pp.currency)}
                    </span>
                    <span className="text-rose-700 dark:text-rose-400 font-mono-num privacy-mask">
                      إرسال: {formatFrozenAmount(pp.outgoingCents + pp.outgoingFeesCents, pp.currency)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Channel Balances Breakdown Tab */}
      {activeTab === 'balances' ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              أرصدة الأموال المجمدة حسب الوسيلة والعملة
            </h3>
            <span className="text-[11px] text-slate-500">منفصلة تماماً عن المحافظ الرئيسية</span>
          </div>
          {fullStats.byChannelCurrency.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              لا توجد أرصدة مسجلة في قسم الأموال المجمدة بعد
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="px-4 py-3 font-bold">الوسيلة</th>
                    <th className="px-3 py-3 font-bold">العملة</th>
                    <th className="px-3 py-3 font-bold">وارد (إجمالي)</th>
                    <th className="px-3 py-3 font-bold">اقتطاع 2%</th>
                    <th className="px-3 py-3 font-bold">وارد (صافي)</th>
                    <th className="px-3 py-3 font-bold">صادر</th>
                    <th className="px-3 py-3 font-bold">تحويل صادر</th>
                    <th className="px-3 py-3 font-bold">تحويل وارد</th>
                    <th className="px-4 py-3 font-bold">الرصيد المتاح</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {fullStats.byChannelCurrency.map((row) => (
                    <tr key={row.key} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <FrozenChannelIcon channel={row.channel} />
                          <span className="font-bold text-slate-900 dark:text-white">
                            {FROZEN_CHANNEL_LABELS[row.channel]}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono-num font-semibold text-slate-700 dark:text-slate-300">
                        {row.currency}
                      </td>
                      <td className="px-3 py-3 font-mono-num text-emerald-700 dark:text-emerald-400 privacy-mask">
                        {formatFrozenAmount(row.incomingGrossCents, row.currency)}
                      </td>
                      <td className="px-3 py-3 font-mono-num text-amber-700 dark:text-amber-400 privacy-mask">
                        {formatFrozenAmount(row.incomingFeesCents, row.currency)}
                      </td>
                      <td className="px-3 py-3 font-mono-num text-emerald-800 dark:text-emerald-300 font-semibold privacy-mask">
                        {formatFrozenAmount(row.incomingNetCents, row.currency)}
                      </td>
                      <td className="px-3 py-3 font-mono-num text-rose-700 dark:text-rose-400 privacy-mask">
                        {formatFrozenAmount(row.outgoingCents + row.outgoingFeesCents, row.currency)}
                      </td>
                      <td className="px-3 py-3 font-mono-num text-indigo-600 dark:text-indigo-300 privacy-mask">
                        {formatFrozenAmount(row.transferOutCents + row.transferOutFeesCents, row.currency)}
                      </td>
                      <td className="px-3 py-3 font-mono-num text-cyan-700 dark:text-cyan-300 privacy-mask">
                        {formatFrozenAmount(row.transferInCents, row.currency)}
                      </td>
                      <td className="px-4 py-3 font-mono-num font-extrabold whitespace-nowrap">
                        <span
                          className={`privacy-mask ${
                            row.balanceCents < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-900 dark:text-white'
                          }`}
                        >
                          {formatFrozenAmount(row.balanceCents, row.currency)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Filter Bar */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <QuickDateFilterBar
              dateFrom={dateFrom}
              dateTo={dateTo}
              onSelectRange={(from, to) => {
                setDateFrom(from);
                setDateTo(to);
              }}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث بالكود أو الرقم أو البريد أو الاسم..."
                  className="w-full pr-9 pl-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                />
              </div>

              {!isPaypalTab && (
                <select
                  value={channelFilter}
                  onChange={(e) => setChannelFilter(e.target.value as 'all' | FrozenChannel)}
                  className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                >
                  <option value="all">كل الوسائل</option>
                  {FROZEN_CHANNELS.map((ch) => (
                    <option key={ch} value={ch}>
                      {FROZEN_CHANNEL_LABELS[ch]}
                    </option>
                  ))}
                </select>
              )}

              <select
                value={currencyFilter}
                onChange={(e) => setCurrencyFilter(e.target.value as 'all' | FrozenCurrency)}
                className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
              >
                <option value="all">كل العملات</option>
                {FROZEN_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {FROZEN_CURRENCY_LABELS[c]}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-2 text-[11px] border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  title="من تاريخ"
                />
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-2 text-[11px] border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                  title="إلى تاريخ"
                />
              </div>
            </div>
          </div>

          {/* Transactions Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
            {loading ? (
              <div className="p-10 text-center text-sm text-slate-500">
                جارٍ تحميل حركات الأموال المجمدة...
              </div>
            ) : filteredTransactions.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-cyan-50 dark:bg-cyan-950/50 text-cyan-600 dark:text-cyan-300 flex items-center justify-center mx-auto">
                  <Snowflake className="w-6 h-6" />
                </div>
                <div className="text-sm font-bold text-slate-800 dark:text-slate-100">
                  {transactions.length === 0
                    ? 'لا توجد عمليات في قسم الأموال المجمدة بعد'
                    : 'لا توجد نتائج مطابقة للبحث أو الفلتر'}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
                  يمكنك تسجيل وارد مجمد (مع اقتطاع 2% تلقائياً فوراً)، أو صادر، أو تحويل داخلي مع تبديل العملة (مثل 50,000 ج.م إنستاباي ← 1,000 USDT)، أو مدفوعات PayPal.
                </p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="px-3.5 py-3 font-bold">الكود والنوع</th>
                      <th className="px-3 py-3 font-bold">التاريخ</th>
                      <th className="px-3 py-3 font-bold">الوسيلة / المسار</th>
                      <th className="px-3 py-3 font-bold">الطرف والحساب</th>
                      <th className="px-3 py-3 font-bold">المبلغ</th>
                      <th className="px-3 py-3 font-bold">الاقتطاع / الرسوم</th>
                      <th className="px-3 py-3 font-bold">الصافي / المستلم</th>
                      <th className="px-3 py-3 font-bold">المرجع / ملاحظات</th>
                      {canManage && <th className="px-3 py-3 font-bold text-center">إجراءات</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {txPaging.pagedItems.map((tx) => (
                      <tr
                        key={tx.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 align-top"
                      >
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <div className="font-mono-num font-bold text-slate-900 dark:text-white">
                            {tx.txCode}
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                              tx.kind === 'incoming'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                : tx.kind === 'outgoing'
                                ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800'
                                : 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800'
                            }`}
                          >
                            {tx.kind === 'incoming' ? (
                              <>
                                <ArrowDownLeft className="w-3 h-3" />
                                وارد مجمد
                              </>
                            ) : tx.kind === 'outgoing' ? (
                              <>
                                <ArrowUpRight className="w-3 h-3" />
                                صادر مجمد
                              </>
                            ) : (
                              <>
                                <ArrowLeftRight className="w-3 h-3" />
                                تحويل داخلي
                              </>
                            )}
                          </span>
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap font-mono-num text-[11px] text-slate-600 dark:text-slate-300">
                          {tx.txDateCairo}
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <FrozenChannelIcon channel={tx.channel} />
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${CHANNEL_BADGE_STYLE[tx.channel]}`}
                            >
                              {FROZEN_CHANNEL_LABELS[tx.channel]}
                            </span>
                          </div>
                          {tx.kind === 'transfer' && tx.toChannel && (
                            <div className="flex items-center gap-1.5 mt-1.5">
                              <span className="text-[10px] text-indigo-600 font-bold">← إلى:</span>
                              <FrozenChannelIcon channel={tx.toChannel} />
                              <span
                                className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${CHANNEL_BADGE_STYLE[tx.toChannel]}`}
                              >
                                {FROZEN_CHANNEL_LABELS[tx.toChannel]}
                              </span>
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-3 max-w-[200px]">
                          {tx.partyName && (
                            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {tx.partyName}
                            </div>
                          )}
                          {tx.accountLabel && (
                            <div className="flex items-center gap-1 mt-0.5 text-[11px] font-mono-num text-slate-600 dark:text-slate-300">
                              <span className="truncate" dir="ltr" title={tx.accountLabel}>
                                {tx.accountLabel}
                              </span>
                              <CopyButton value={tx.accountLabel} title="نسخ الرقم/البريد" />
                            </div>
                          )}
                          {tx.kind === 'transfer' && tx.toAccountLabel && (
                            <div className="flex items-center gap-1 mt-1 text-[10px] font-mono-num text-indigo-600 dark:text-indigo-300">
                              <span className="truncate" dir="ltr" title={tx.toAccountLabel}>
                                ← {tx.toAccountLabel}
                              </span>
                              <CopyButton value={tx.toAccountLabel} title="نسخ حساب الوجهة" />
                            </div>
                          )}
                          {!tx.partyName && !tx.accountLabel && !tx.toAccountLabel && (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap font-mono-num font-bold">
                          <span
                            className={`privacy-mask ${
                              tx.kind === 'incoming'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : tx.kind === 'outgoing'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {formatFrozenAmount(tx.amountCents, tx.currency)}
                          </span>
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap font-mono-num">
                          {tx.feeCents > 0 ? (
                            <div>
                              <span className="font-bold text-amber-700 dark:text-amber-400 privacy-mask">
                                {formatFrozenAmount(tx.feeCents, tx.currency)}
                              </span>
                              {tx.kind === 'incoming' && tx.feePercentThousandths > 0 && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-300">
                                  ({formatPercentFromThousandths(tx.feePercentThousandths)})
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap font-mono-num">
                          {tx.kind === 'transfer' && tx.toCurrency && tx.toAmountCents !== null ? (
                            <div>
                              <span className="font-extrabold text-indigo-700 dark:text-indigo-300 privacy-mask">
                                {formatFrozenAmount(tx.toAmountCents, tx.toCurrency)}
                              </span>
                              {tx.exchangeRateText && (
                                <div className="text-[10px] text-slate-500 mt-0.5" dir="ltr">
                                  {tx.exchangeRateText}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="font-extrabold text-slate-900 dark:text-white privacy-mask">
                              {formatFrozenAmount(tx.netAmountCents, tx.currency)}
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-3 max-w-[200px] text-[11px] text-slate-600 dark:text-slate-300">
                          {tx.referenceNumber && (
                            <div className="font-mono-num text-slate-700 dark:text-slate-200 truncate">
                              مرجع: {tx.referenceNumber}
                            </div>
                          )}
                          {tx.notes && (
                            <div className="text-slate-500 dark:text-slate-400 line-clamp-2 mt-0.5">
                              {tx.notes}
                            </div>
                          )}
                          {!tx.referenceNumber && !tx.notes && <span className="text-slate-400">—</span>}
                        </td>

                        {canManage && (
                          <td className="px-3 py-3 whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEdit(tx)}
                                title="تعديل"
                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(tx)}
                                title="حذف"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                currentPage={txPaging.page}
                totalItems={txPaging.totalItems}
                pageSize={txPaging.pageSize}
                onPageChange={txPaging.setPage}
                onPageSizeChange={txPaging.setPageSize}
                itemLabel="عملية مجمدة"
              />
            </>
          )}
        </div>
      </>
    )}

      {/* Add / Edit Modal (Incoming 2%, Outgoing, Internal Transfer / Currency Conversion) */}
      {modal.open && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSubmit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {modal.editing
                    ? `تعديل عملية ${modal.editing.txCode}`
                    : modal.kind === 'incoming'
                    ? form.channel === 'paypal'
                      ? 'تسجيل استقبال PayPal (أموال مجمدة)'
                      : 'تسجيل وارد أموال مجمدة (اقتطاع 2%)'
                    : modal.kind === 'outgoing'
                    ? form.channel === 'paypal'
                      ? 'تسجيل إرسال PayPal (أموال مجمدة)'
                      : 'تسجيل صادر أموال مجمدة'
                    : 'تحويل داخلي / تبديل عملة داخل الأموال المجمدة'}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  لا يؤثر على أي حساب أو محفظة أو حد أو ربح في البرنامج الرئيسي.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModal({ open: false, kind: 'incoming', editing: null })}
                className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs">
                {formError}
              </div>
            )}

            {/* Source / Main Section */}
            <div
              className={`rounded-xl border p-3.5 space-y-3 ${
                modal.kind === 'transfer'
                  ? 'border-indigo-200 bg-indigo-50/40 dark:border-indigo-800/60 dark:bg-indigo-950/20'
                  : 'border-slate-200 bg-slate-50/50 dark:border-slate-700 dark:bg-slate-800/40'
              }`}
            >
              {modal.kind === 'transfer' && (
                <div className="text-xs font-extrabold text-indigo-800 dark:text-indigo-200">
                  1. من (المصدر المخصوم منه)
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    الوسيلة *
                  </label>
                  <select
                    value={form.channel}
                    onChange={(e) => {
                      const nextCh = e.target.value as FrozenChannel;
                      setForm((prev) => ({
                        ...prev,
                        channel: nextCh,
                        currency: modal.editing ? prev.currency : FROZEN_CHANNEL_DEFAULT_CURRENCY[nextCh],
                      }));
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900"
                  >
                    {FROZEN_CHANNELS.map((ch) => (
                      <option key={ch} value={ch}>
                        {FROZEN_CHANNEL_LABELS[ch]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    العملة *
                  </label>
                  <select
                    value={form.currency}
                    onChange={(e) => setForm((p) => ({ ...p, currency: e.target.value as FrozenCurrency }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900"
                  >
                    {FROZEN_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {FROZEN_CURRENCY_LABELS[c]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    {form.channel === 'paypal'
                      ? 'بريد PayPal أو وصف الحساب (اختياري)'
                      : 'رقم المحفظة / المعرف / عنوان USDT (اختياري)'}
                  </label>
                  <input
                    type="text"
                    maxLength={160}
                    dir="ltr"
                    value={form.accountLabel}
                    onChange={(e) => setForm((p) => ({ ...p, accountLabel: e.target.value }))}
                    placeholder={ACCOUNT_PLACEHOLDER[form.channel]}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 font-mono-num"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    {modal.kind === 'transfer'
                      ? `المبلغ المحوَّل (${FROZEN_CURRENCY_SHORT[form.currency]}) *`
                      : `المبلغ (${FROZEN_CURRENCY_SHORT[form.currency]}) *`}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    dir="ltr"
                    value={form.amount}
                    onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))}
                    placeholder={modal.kind === 'transfer' ? '50000' : '1000'}
                    className="w-full px-3 py-2 text-sm font-bold border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 font-mono-num"
                  />
                </div>

                {modal.kind === 'incoming' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      نسبة الاقتطاع الفوري (%) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      dir="ltr"
                      value={form.feePercent}
                      onChange={(e) => setForm((p) => ({ ...p, feePercent: e.target.value }))}
                      className="w-full px-3 py-2 text-sm font-bold border border-amber-300 dark:border-amber-700 rounded-lg bg-amber-50/60 dark:bg-amber-950/30 font-mono-num"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      رسوم تحويل / عمولة اختيارية ({FROZEN_CURRENCY_SHORT[form.currency]})
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      dir="ltr"
                      value={form.fixedFee}
                      onChange={(e) => setForm((p) => ({ ...p, fixedFee: e.target.value }))}
                      className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 font-mono-num"
                    />
                  </div>
                )}
              </div>

              {(modal.kind === 'outgoing' || modal.kind === 'transfer') && (
                <div className="flex items-center justify-between text-[11px] pt-1 text-slate-600 dark:text-slate-300">
                  <span>
                    الرصيد المتاح حالياً في ({FROZEN_CHANNEL_LABELS[form.channel]} · {form.currency}):
                  </span>
                  <strong
                    className={`font-mono-num ${
                      currentSourceBalanceCents < liveCalc.netCents && !modal.editing
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {formatFrozenAmount(currentSourceBalanceCents, form.currency)}
                  </strong>
                </div>
              )}

              {modal.kind === 'incoming' && liveCalc.validAmount > 0 && (
                <div className="rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 p-3 grid grid-cols-3 gap-2 text-center text-xs">
                  <div>
                    <div className="text-[10px] text-slate-600 dark:text-slate-400">الإجمالي</div>
                    <div className="font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
                      {formatFrozenAmount(liveCalc.validAmount, form.currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-amber-700 dark:text-amber-300">
                      اقتطاع فوري ({formatPercentFromThousandths(liveCalc.validPct)})
                    </div>
                    <div className="font-bold font-mono-num text-amber-700 dark:text-amber-400 mt-0.5">
                      -{formatFrozenAmount(liveCalc.feeCents, form.currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-700 dark:text-emerald-300">الصافي المضاف</div>
                    <div className="font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {formatFrozenAmount(liveCalc.netCents, form.currency)}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Destination Section for Internal Transfer / Cross-Currency Conversion */}
            {modal.kind === 'transfer' && (
              <div className="rounded-xl border border-cyan-200 bg-cyan-50/40 dark:border-cyan-800/60 dark:bg-cyan-950/20 p-3.5 space-y-3">
                <div className="text-xs font-extrabold text-cyan-900 dark:text-cyan-200">
                  2. إلى (الوجهة المُضاف إليها — يمكن اختيار عملة مختلفة مثل USD أو USDT)
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      وسيلة الوجهة *
                    </label>
                    <select
                      value={form.toChannel}
                      onChange={(e) => {
                        const nextCh = e.target.value as FrozenChannel;
                        setForm((prev) => ({
                          ...prev,
                          toChannel: nextCh,
                          toCurrency: FROZEN_CHANNEL_DEFAULT_CURRENCY[nextCh],
                        }));
                      }}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900"
                    >
                      {FROZEN_CHANNELS.map((ch) => (
                        <option key={ch} value={ch}>
                          {FROZEN_CHANNEL_LABELS[ch]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      عملة الوجهة *
                    </label>
                    <select
                      value={form.toCurrency}
                      onChange={(e) => setForm((p) => ({ ...p, toCurrency: e.target.value as FrozenCurrency }))}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900"
                    >
                      {FROZEN_CURRENCIES.map((c) => (
                        <option key={c} value={c}>
                          {FROZEN_CURRENCY_LABELS[c]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      المبلغ المستلم ({FROZEN_CURRENCY_SHORT[form.toCurrency]}) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      dir="ltr"
                      value={form.toAmount}
                      onChange={(e) => setForm((p) => ({ ...p, toAmount: e.target.value }))}
                      placeholder="1000"
                      className="w-full px-3 py-2 text-sm font-bold border border-cyan-300 dark:border-cyan-700 rounded-lg bg-white dark:bg-slate-900 font-mono-num"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                      حساب الوجهة (اختياري)
                    </label>
                    <input
                      type="text"
                      maxLength={160}
                      dir="ltr"
                      value={form.toAccountLabel}
                      onChange={(e) => setForm((p) => ({ ...p, toAccountLabel: e.target.value }))}
                      placeholder={ACCOUNT_PLACEHOLDER[form.toChannel]}
                      className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 font-mono-num"
                    />
                  </div>
                </div>

                {liveCalc.rateText ? (
                  <div className="rounded-lg bg-white dark:bg-slate-900 border border-cyan-200 dark:border-cyan-800 px-3 py-2 text-xs flex items-center justify-between gap-2">
                    <span className="text-slate-600 dark:text-slate-300">سعر الصرف المحسوب تلقائياً:</span>
                    <strong className="font-mono-num text-cyan-800 dark:text-cyan-300" dir="ltr">
                      {liveCalc.rateText}
                    </strong>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    مثال: حوّل <strong>50,000 ج.م</strong> من إنستاباي إلى ما يعادل <strong>1,000 USDT</strong> في المحفظة المشفرة.
                  </p>
                )}
              </div>
            )}

            {/* Metadata Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {modal.kind !== 'transfer' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    {modal.kind === 'incoming' ? 'اسم المُرسِل (اختياري)' : 'اسم المستلِم (اختياري)'}
                  </label>
                  <input
                    type="text"
                    maxLength={160}
                    value={form.partyName}
                    onChange={(e) => setForm((p) => ({ ...p, partyName: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  التاريخ والوقت (القاهرة)
                </label>
                <input
                  type="text"
                  maxLength={32}
                  dir="ltr"
                  value={form.txDateCairo}
                  onChange={(e) => setForm((p) => ({ ...p, txDateCairo: e.target.value }))}
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 font-mono-num"
                />
              </div>

              <div className={modal.kind === 'transfer' ? '' : 'sm:col-span-2'}>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  رقم مرجعي / TXID (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  dir="ltr"
                  value={form.referenceNumber}
                  onChange={(e) => setForm((p) => ({ ...p, referenceNumber: e.target.value }))}
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 font-mono-num"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  ملاحظات (اختياري)
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={form.notes}
                  onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                  className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-900 resize-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setModal({ open: false, kind: 'incoming', editing: null })}
                className="px-4 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className={`px-5 py-2 text-xs font-bold text-white disabled:opacity-50 rounded-lg cursor-pointer ${
                  modal.kind === 'incoming'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : modal.kind === 'outgoing'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {busy
                  ? 'جارٍ الحفظ...'
                  : modal.editing
                  ? 'حفظ التعديلات'
                  : modal.kind === 'incoming'
                  ? 'تسجيل الوارد (خصم 2%)'
                  : modal.kind === 'outgoing'
                  ? 'تسجيل الصادر'
                  : 'تنفيذ التحويل الداخلي'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl w-full max-w-sm p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-rose-700 dark:text-rose-400">تأكيد الحذف</h3>
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              هل أنت متأكد من حذف العملية <strong className="font-mono-num">{deleteTarget.txCode}</strong> ({formatFrozenAmount(deleteTarget.amountCents, deleteTarget.currency)}) من قسم الأموال المجمدة؟
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-700">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete()}
                className="px-5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {busy ? 'جارٍ الحذف...' : 'تأكيد الحذف'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
