import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowLeftRight, Info, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  makeAccountEndpointKey,
} from '../shared/internalTransfer.ts';
import {
  computeWalletNumberNetBalances,
  isLimitChannel,
  normalizeWalletNumberKey,
} from '../shared/limits.ts';
import { formatPiasters, getCairoNow, parseEgpToPiasters } from '../shared/money.ts';
import {
  CHANNEL_LABELS,
  type IncomingTransaction,
  type OutgoingTransaction,
  type TransferChannel,
  type WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';

interface InternalTransferModalProps {
  wallets: WalletRecord[];
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  canViewProfitTotals?: boolean;
  onClose: () => void;
  onTransferred: () => void;
}

const CHANNEL_ORDER: TransferChannel[] = [
  'instapay',
  'vodafone_cash',
  'orange_cash',
  'etisalat_cash',
  'bank_account',
  'usdt',
  'other',
];

export const InternalTransferModal: React.FC<InternalTransferModalProps> = ({
  wallets,
  incoming,
  outgoing,
  canViewProfitTotals = false,
  onClose,
  onTransferred,
}) => {
  const activeWallets = useMemo(() => wallets.filter((w) => w.isActive), [wallets]);
  const defaultFrom = activeWallets[0] ?? null;
  const defaultTo = activeWallets[1] ?? activeWallets[0] ?? null;

  const [fromWalletId, setFromWalletId] = useState<number>(defaultFrom?.id ?? 0);
  const [fromChannel, setFromChannel] = useState<TransferChannel>(
    defaultFrom?.walletType ?? 'instapay'
  );
  const [fromNumber, setFromNumber] = useState<string>(defaultFrom?.accountIdentifier || '');

  const [toWalletId, setToWalletId] = useState<number>(defaultTo?.id ?? 0);
  const [toChannel, setToChannel] = useState<TransferChannel>(
    defaultTo?.walletType ?? 'vodafone_cash'
  );
  const [toNumber, setToNumber] = useState<string>(defaultTo?.accountIdentifier || '');

  useEffect(() => {
    if (activeWallets.length === 0) return;
    if (!activeWallets.some((w) => w.id === fromWalletId)) {
      const w = activeWallets[0];
      setFromWalletId(w.id);
      setFromChannel(w.walletType);
      setFromNumber(w.accountIdentifier || '');
    }
    if (!activeWallets.some((w) => w.id === toWalletId)) {
      const w = activeWallets[1] ?? activeWallets[0];
      setToWalletId(w.id);
      setToChannel(w.walletType);
      setToNumber(w.accountIdentifier || '');
    }
  }, [activeWallets, fromWalletId, toWalletId]);

  const [amountStr, setAmountStr] = useState('');
  const [bankFeeStr, setBankFeeStr] = useState('0');
  const [txDateCairo, setTxDateCairo] = useState(() => getCairoNow().cairoDisplay);
  const [isRolloverMode, setIsRolloverMode] = useState(false);
  const [toTxDateCairo, setToTxDateCairo] = useState(() => getCairoNow().cairoDisplay);
  const [notes, setNotes] = useState('');
  const [idempotencyKey] = useState(() => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const numberBalances = useMemo(
    () => computeWalletNumberNetBalances({ incoming, outgoing, wallets }),
    [incoming, outgoing, wallets]
  );

  const fromNumbers = useMemo(
    () => (isLimitChannel(fromChannel) ? numberBalances.filter((b) => b.channel === fromChannel) : []),
    [numberBalances, fromChannel]
  );
  const toNumbers = useMemo(
    () => (isLimitChannel(toChannel) ? numberBalances.filter((b) => b.channel === toChannel) : []),
    [numberBalances, toChannel]
  );

  const fromWallet = useMemo(
    () => activeWallets.find((w) => w.id === fromWalletId) ?? null,
    [activeWallets, fromWalletId]
  );
  const toWallet = useMemo(
    () => activeWallets.find((w) => w.id === toWalletId) ?? null,
    [activeWallets, toWalletId]
  );

  const effectiveFromNumber = (fromNumber || fromWallet?.accountIdentifier || '').trim();
  const effectiveToNumber = (toNumber || toWallet?.accountIdentifier || '').trim();

  const findNumberBalance = (channel: TransferChannel, num: string) => {
    if (!isLimitChannel(channel) || !num.trim()) return null;
    const norm = normalizeWalletNumberKey(num);
    return numberBalances.find((b) => b.channel === channel && b.walletNumberNormalized === norm) ?? null;
  };

  const fromNumBal = useMemo(
    () => findNumberBalance(fromChannel, effectiveFromNumber),
    [fromChannel, effectiveFromNumber, numberBalances]
  );
  const toNumBal = useMemo(
    () => findNumberBalance(toChannel, effectiveToNumber),
    [toChannel, effectiveToNumber, numberBalances]
  );

  const displayBal = (bal: typeof fromNumBal) => {
    if (!bal) return 0;
    return canViewProfitTotals
      ? bal.netRemainingPiasters
      : bal.totalIncomingPiasters - bal.totalOutgoingPiasters - bal.totalOutgoingBankFeesFromBalancePiasters;
  };

  const computeVaultChannelBalance = (walletId: number, channel: TransferChannel) => {
    let incomingGross = 0;
    let incomingFees = 0;
    let outgoingGross = 0;
    let outgoingFees = 0;
    let profit = 0;
    for (const tx of incoming) {
      if (tx.status !== 'approved' || tx.walletId !== walletId || tx.channel !== channel) continue;
      incomingGross += Number(tx.amountPiasters || 0);
      incomingFees += Number(tx.bankFeePiasters || 0);
      profit += Number(tx.profitPiasters || 0);
    }
    for (const tx of outgoing) {
      if (tx.status !== 'approved' || tx.walletId !== walletId || tx.channel !== channel) continue;
      outgoingGross += Number(tx.amountPiasters || 0);
      outgoingFees += Number(tx.bankFeePiasters || 0);
    }
    const bookBalance = incomingGross - outgoingGross - incomingFees - outgoingFees;
    const netAfterProfit = canViewProfitTotals ? bookBalance - profit : bookBalance;
    return {
      incomingGross,
      outgoingGross,
      incomingFees,
      outgoingFees,
      profit,
      bookBalance,
      netAfterProfit,
    };
  };

  const fromChannelBal = useMemo(
    () => (fromWallet ? computeVaultChannelBalance(fromWallet.id, fromChannel) : null),
    [fromWallet, fromChannel, incoming, outgoing, canViewProfitTotals]
  );
  const toChannelBal = useMemo(
    () => (toWallet ? computeVaultChannelBalance(toWallet.id, toChannel) : null),
    [toWallet, toChannel, incoming, outgoing, canViewProfitTotals]
  );

  const getWalletDisplayBalance = (w: WalletRecord) =>
    canViewProfitTotals ? w.netBalanceAfterProfitPiasters : w.bookBalancePiasters;

  const amountPiasters = useMemo(() => {
    const parsed = parseEgpToPiasters(amountStr || '0');
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  }, [amountStr]);

  const bankFeePiasters = useMemo(() => {
    const parsed = parseEgpToPiasters(bankFeeStr || '0');
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
  }, [bankFeeStr]);

  const totalDeduction = amountPiasters + bankFeePiasters;
  const totalAllWalletsBefore = useMemo(
    () => wallets.reduce((a, w) => a + getWalletDisplayBalance(w), 0),
    [wallets, canViewProfitTotals]
  );
  const sameEndpoint =
    fromWalletId > 0 &&
    toWalletId > 0 &&
    makeAccountEndpointKey(fromWalletId, fromChannel, effectiveFromNumber) ===
      makeAccountEndpointKey(toWalletId, toChannel, effectiveToNumber);
  const sameWallet = fromWalletId > 0 && fromWalletId === toWalletId;

  const handleSelectFromWallet = (wid: number) => {
    setFromWalletId(wid);
    const w = activeWallets.find((x) => x.id === wid);
    if (w) {
      if (w.walletType !== 'other') {
        setFromChannel(w.walletType);
      }
      if (w.accountIdentifier) {
        setFromNumber(w.accountIdentifier);
      }
    }
  };

  const handleSelectToWallet = (wid: number) => {
    setToWalletId(wid);
    const w = activeWallets.find((x) => x.id === wid);
    if (w) {
      if (w.walletType !== 'other') {
        setToChannel(w.walletType);
      }
      if (w.accountIdentifier) {
        setToNumber(w.accountIdentifier);
      }
    }
  };

  const handlePickFromNumber = (num: string, linkedNames: string[]) => {
    setFromNumber(num);
    if (linkedNames.length > 0) {
      const match = activeWallets.find((w) => linkedNames.includes(w.name));
      if (match) setFromWalletId(match.id);
    }
  };

  const handlePickToNumber = (num: string, linkedNames: string[]) => {
    setToNumber(num);
    if (linkedNames.length > 0) {
      const match = activeWallets.find((w) => linkedNames.includes(w.name));
      if (match) setToWalletId(match.id);
    }
  };

  const handleSwap = () => {
    setFromWalletId(toWalletId);
    setFromChannel(toChannel);
    setFromNumber(toNumber);
    setToWalletId(fromWalletId);
    setToChannel(fromChannel);
    setToNumber(fromNumber);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fromWallet || !toWallet) {
      setError('اختر الحساب المصدر والحساب المستلم');
      return;
    }
    if (sameEndpoint) {
      setError('لا يمكن التحويل من نفس الحساب ونفس الرقم إلى نفسه. اختر حساباً أو رقماً مختلفاً.');
      return;
    }
    if (amountPiasters <= 0) {
      setError('أدخل مبلغاً صحيحاً أكبر من صفر');
      return;
    }
    if (!Number.isInteger(bankFeePiasters) || bankFeePiasters < 0) {
      setError('عمولة البنك غير صالحة');
      return;
    }
    if (totalDeduction > fromWallet.bookBalancePiasters) {
      setError(
        `رصيد الحساب "${fromWallet.name}" (${formatPiasters(fromWallet.bookBalancePiasters)}) غير كافٍ لتغطية ${formatPiasters(totalDeduction)}`
      );
      return;
    }

    setSubmitting(true);
    try {
      await api.createInternalTransfer({
        idempotencyKey,
        amountPiasters,
        bankFeePiasters,
        txDateCairo: txDateCairo.trim() || getCairoNow().cairoDisplay,
        toTxDateCairo: isRolloverMode
          ? (toTxDateCairo.trim() || txDateCairo.trim() || getCairoNow().cairoDisplay)
          : undefined,
        fromWalletId: fromWallet.id,
        fromChannel,
        fromWalletNumber: fromNumber.trim(),
        toWalletId: toWallet.id,
        toChannel,
        toWalletNumber: toNumber.trim(),
        notes: notes.trim() || (isRolloverMode ? 'ترحيل رصيد بين الخزن والشهور' : ''),
      });
      onTransferred();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'تعذر تنفيذ التحويل الداخلي');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="تحويل بين الحسابات"
        className="bg-white w-full sm:max-w-2xl sm:rounded-2xl rounded-t-2xl max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <ArrowLeftRight className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">تحويل بين الحسابات</h2>
              <p className="text-xs text-slate-500 truncate">
                نقل رصيد من رقم أو قناة إلى أخرى دون احتساب وارد/صادر أو ربح جديد
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm font-medium leading-relaxed">
              {error}
            </div>
          )}

          {activeWallets.length === 0 && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">
              لا توجد محافظ أو حسابات نشطة متاحة للتحويل حالياً.
            </div>
          )}

          {/* Source Endpoint */}
          <div className="rounded-xl border-2 border-rose-200 bg-rose-50/40 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-rose-900">من (الحساب / الرقم المُرسِل)</span>
              {fromWallet && fromChannelBal && (
                <span className="text-xs font-mono-num text-slate-700">
                  {canViewProfitTotals ? `صافي ${CHANNEL_LABELS[fromChannel]}:` : `رصيد ${CHANNEL_LABELS[fromChannel]}:`}{' '}
                  <strong className={fromChannelBal.netAfterProfit < 0 ? 'text-rose-700' : 'text-teal-800'}>
                    {formatPiasters(fromChannelBal.netAfterProfit)}
                  </strong>
                </span>
              )}
            </div>

            {fromWallet && fromChannelBal && (
              <div className="rounded-lg bg-white/85 border border-rose-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] font-mono-num">
                <span className="text-slate-700">
                  {canViewProfitTotals ? 'صافي الخزنة بعد خصم الربح:' : 'رصيد الخزنة:'}{' '}
                  <strong className={getWalletDisplayBalance(fromWallet) < 0 ? 'text-rose-700' : 'text-slate-900'}>
                    {formatPiasters(getWalletDisplayBalance(fromWallet))}
                  </strong>
                </span>
                {canViewProfitTotals && fromWallet.totalProfitDuePiasters !== 0 && (
                  <span className="text-slate-500">
                    الدفتري قبل الربح: <strong className="text-slate-700">{formatPiasters(fromWallet.bookBalancePiasters)}</strong>{' '}
                    (الربح: <strong className="text-indigo-700">{formatPiasters(fromWallet.totalProfitDuePiasters)}</strong>)
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">القناة *</label>
                <select
                  value={fromChannel}
                  onChange={(e) => setFromChannel(e.target.value as TransferChannel)}
                  className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {CHANNEL_ORDER.map((ch) => (
                    <option key={ch} value={ch}>
                      {CHANNEL_LABELS[ch]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">الحساب / الخزنة *</label>
                <select
                  value={fromWalletId}
                  onChange={(e) => handleSelectFromWallet(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {activeWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({canViewProfitTotals ? 'صافي: ' : ''}{formatPiasters(getWalletDisplayBalance(w))})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                رقم المحفظة / عنوان إنستاباي المُرسِل (اختياري)
              </label>
              <input
                type="text"
                dir="ltr"
                value={fromNumber}
                onChange={(e) => setFromNumber(e.target.value)}
                placeholder={fromChannel === 'instapay' ? '01xxxxxxxxx أو name@instapay' : '01xxxxxxxxx'}
                className="w-full px-3 py-2 text-xs sm:text-sm font-mono-num border border-slate-300 rounded-lg bg-white"
              />
              {fromNumbers.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {fromNumbers.slice(0, 8).map((nb) => {
                    const selected =
                      normalizeWalletNumberKey(fromNumber) === nb.walletNumberNormalized;
                    return (
                      <button
                        key={nb.key}
                        type="button"
                        onClick={() => handlePickFromNumber(nb.walletNumberDisplay, nb.linkedWalletNames)}
                        className={`px-2 py-1 rounded-lg border text-[11px] font-mono-num flex items-center gap-1.5 cursor-pointer transition-colors ${
                          selected
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-rose-300'
                        }`}
                      >
                        <ChannelBrandIcon channel={nb.channel} size="xs" />
                        <span dir="ltr">{nb.walletNumberDisplay}</span>
                        <span className={selected ? 'text-rose-100' : 'text-teal-700 font-bold'}>
                          ({formatPiasters(displayBal(nb))})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Swap Button */}
          <div className="flex justify-center -my-2 relative z-[1]">
            <button
              type="button"
              onClick={handleSwap}
              className="px-3.5 py-1.5 rounded-full bg-white border border-slate-300 hover:border-indigo-400 hover:text-indigo-700 text-xs font-bold text-slate-700 shadow-xs flex items-center gap-1.5 cursor-pointer transition-colors"
              title="تبديل الحساب المصدر بالمستلم"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>تبديل</span>
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Destination Endpoint */}
          <div className="rounded-xl border-2 border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-900">إلى (الحساب / الرقم المُستلِم)</span>
              {toWallet && toChannelBal && (
                <span className="text-xs font-mono-num text-slate-700">
                  {canViewProfitTotals ? `صافي ${CHANNEL_LABELS[toChannel]}:` : `رصيد ${CHANNEL_LABELS[toChannel]}:`}{' '}
                  <strong className={toChannelBal.netAfterProfit < 0 ? 'text-rose-700' : 'text-teal-800'}>
                    {formatPiasters(toChannelBal.netAfterProfit)}
                  </strong>
                </span>
              )}
            </div>

            {toWallet && toChannelBal && (
              <div className="rounded-lg bg-white/85 border border-emerald-200/80 px-3 py-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] font-mono-num">
                <span className="text-slate-700">
                  {canViewProfitTotals ? 'صافي الخزنة بعد خصم الربح:' : 'رصيد الخزنة:'}{' '}
                  <strong className={getWalletDisplayBalance(toWallet) < 0 ? 'text-rose-700' : 'text-slate-900'}>
                    {formatPiasters(getWalletDisplayBalance(toWallet))}
                  </strong>
                </span>
                {canViewProfitTotals && toWallet.totalProfitDuePiasters !== 0 && (
                  <span className="text-slate-500">
                    الدفتري قبل الربح: <strong className="text-slate-700">{formatPiasters(toWallet.bookBalancePiasters)}</strong>{' '}
                    (الربح: <strong className="text-indigo-700">{formatPiasters(toWallet.totalProfitDuePiasters)}</strong>)
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">القناة *</label>
                <select
                  value={toChannel}
                  onChange={(e) => setToChannel(e.target.value as TransferChannel)}
                  className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {CHANNEL_ORDER.map((ch) => (
                    <option key={ch} value={ch}>
                      {CHANNEL_LABELS[ch]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">الحساب / الخزنة *</label>
                <select
                  value={toWalletId}
                  onChange={(e) => handleSelectToWallet(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {activeWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({canViewProfitTotals ? 'صافي: ' : ''}{formatPiasters(getWalletDisplayBalance(w))})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                رقم المحفظة / عنوان إنستاباي المُستلِم (يمكنك كتابة رقم جديد أو اختيار رقم حالي)
              </label>
              <input
                type="text"
                dir="ltr"
                value={toNumber}
                onChange={(e) => setToNumber(e.target.value)}
                placeholder={toChannel === 'instapay' ? '01xxxxxxxxx أو name@instapay' : '01xxxxxxxxx'}
                className="w-full px-3 py-2 text-xs sm:text-sm font-mono-num border border-slate-300 rounded-lg bg-white"
              />
              {toNumbers.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {toNumbers.slice(0, 8).map((nb) => {
                    const selected =
                      normalizeWalletNumberKey(toNumber) === nb.walletNumberNormalized;
                    return (
                      <button
                        key={nb.key}
                        type="button"
                        onClick={() => handlePickToNumber(nb.walletNumberDisplay, nb.linkedWalletNames)}
                        className={`px-2 py-1 rounded-lg border text-[11px] font-mono-num flex items-center gap-1.5 cursor-pointer transition-colors ${
                          selected
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-white text-slate-700 border-slate-300 hover:border-emerald-300'
                        }`}
                      >
                        <ChannelBrandIcon channel={nb.channel} size="xs" />
                        <span dir="ltr">{nb.walletNumberDisplay}</span>
                        <span className={selected ? 'text-emerald-100' : 'text-teal-700 font-bold'}>
                          ({formatPiasters(displayBal(nb))})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {sameEndpoint && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-medium">
              الحساب المصدر والمستلم متطابقان تماماً (نفس الخزنة والقناة والرقم). غيّر رقم المحفظة أو الخزنة لإتمام التحويل.
            </div>
          )}

          {/* Amount & Fee */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-800">المبلغ المُراد تحويله (ج.م) *</label>
                {fromWallet && (fromNumBal ? displayBal(fromNumBal) : fromChannelBal ? fromChannelBal.netAfterProfit : getWalletDisplayBalance(fromWallet)) > bankFeePiasters && (
                  <button
                    type="button"
                    onClick={() => {
                      const baseAvailable = fromNumBal
                        ? displayBal(fromNumBal)
                        : fromChannelBal
                        ? fromChannelBal.netAfterProfit
                        : getWalletDisplayBalance(fromWallet);
                      const available = Math.max(0, baseAvailable - bankFeePiasters);
                      if (available > 0) setAmountStr(String(available / 100));
                    }}
                    className="text-[11px] text-indigo-700 hover:underline font-semibold cursor-pointer"
                  >
                    استخدام المتاح
                  </button>
                )}
              </div>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                placeholder="مثال: 2000"
                className="w-full px-3 py-2.5 text-sm font-mono-num font-bold border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                عمولة البنك إن وجدت (ج.م)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={bankFeeStr}
                onChange={(e) => setBankFeeStr(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-2.5 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                تُخصم دائماً من رصيد الحساب المصدر (الوارد الأساسي)، وليس من الأرباح.
              </p>
            </div>
          </div>

          {/* Optional Cross-Month / Year Rollover Helper */}
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-indigo-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isRolloverMode}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setIsRolloverMode(checked);
                    if (checked) {
                      const srcYearMatch = (fromWallet?.name || '').match(/\b(20\d{2})\b/);
                      const dstYearMatch = (toWallet?.name || '').match(/\b(20\d{2})\b/);
                      if (srcYearMatch && dstYearMatch && Number(dstYearMatch[1]) === Number(srcYearMatch[1]) + 1) {
                        setTxDateCairo(`${srcYearMatch[1]}-12-31 23:59`);
                        setToTxDateCairo(`${dstYearMatch[1]}-01-01 00:01`);
                        setBankFeeStr('0');
                        if (!notes.trim()) {
                          setNotes(`مرحل من شهر 12 (${srcYearMatch[1]}) إلى شهر 1 (${dstYearMatch[1]})`);
                        }
                      } else {
                        setToTxDateCairo(txDateCairo);
                      }
                    }
                  }}
                  className="w-4 h-4 accent-indigo-600 rounded"
                />
                <span>ترحيل بين شهرين / سنتين (مثلاً: من شهر 12 إلى شهر 1 — دون أي عمولة 3%)</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  const baseYr = Number((fromWallet?.name || '').match(/\b(20\d{2})\b/)?.[1]) || Number(getCairoNow().cairoDate.slice(0, 4)) || 2026;
                  const nextYr = baseYr + 1;
                  setIsRolloverMode(true);
                  setTxDateCairo(`${baseYr}-12-31 23:59`);
                  setToTxDateCairo(`${nextYr}-01-01 00:01`);
                  setBankFeeStr('0');
                  setNotes(`مرحل من شهر 12 (${baseYr}) إلى شهر 1 (${nextYr})`);
                }}
                className="px-2.5 py-1 text-[11px] font-bold text-indigo-700 bg-white border border-indigo-200 hover:bg-indigo-50 rounded-lg cursor-pointer"
              >
                ضبط سريع: شهر 12 ← شهر 1
              </button>
            </div>
            {isRolloverMode && (
              <p className="text-[11px] text-indigo-800 leading-relaxed">
                يُخصم المبلغ من الخزنة/الشهر المصدر ويُضاف إلى الخزنة/الشهر المستلم كـ <strong>«مرحل»</strong> دون احتساب وارد جديد ودون أي اقتطاع 3% أو رسوم إضافية.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {isRolloverMode ? 'تاريخ الخصم من المصدر (الشهر المُرَحَّل منه)' : 'التاريخ والوقت (توقيت القاهرة)'}
              </label>
              <input
                type="text"
                dir="ltr"
                value={txDateCairo}
                onChange={(e) => setTxDateCairo(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono-num border border-slate-300 rounded-lg"
              />
            </div>
            {isRolloverMode ? (
              <div>
                <label className="block text-xs font-medium text-indigo-800 mb-1">
                  تاريخ الوصول للمستلم (الشهر المُرَحَّل إليه)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={toTxDateCairo}
                  onChange={(e) => setToTxDateCairo(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num border border-indigo-300 bg-indigo-50/40 rounded-lg"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات (اختياري)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="مثال: تعزيز رصيد فودافون كاش"
                  className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>
          {isRolloverMode && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات (اختياري)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="مثال: مرحل من خزنة 2026 إلى خزنة 2027"
                className="w-full px-3 py-2 text-xs sm:text-sm border border-slate-300 rounded-lg"
              />
            </div>
          )}

          {/* Live Impact Preview */}
          {fromWallet && toWallet && amountPiasters > 0 && !sameEndpoint && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-2.5 text-xs">
              <div className="flex items-center gap-1.5 font-bold text-indigo-950">
                <Info className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>معاينة التغيير في الأرصدة بعد التحويل</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 font-mono-num">
                <div className="rounded-lg bg-white border border-rose-200 p-2.5 space-y-1">
                  <div className="text-[11px] font-sans font-bold text-rose-900 truncate">
                    المصدر: {effectiveFromNumber || fromWallet.name} ({CHANNEL_LABELS[fromChannel]})
                  </div>
                  <div className="flex items-center justify-between text-slate-600">
                    <span>قبل:</span>
                    <span>
                      {formatPiasters(
                        fromNumBal
                          ? displayBal(fromNumBal)
                          : fromChannelBal
                          ? fromChannelBal.netAfterProfit
                          : getWalletDisplayBalance(fromWallet)
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-bold text-rose-700">
                    <span>بعد:</span>
                    <span>
                      {formatPiasters(
                        (fromNumBal
                          ? displayBal(fromNumBal)
                          : fromChannelBal
                          ? fromChannelBal.netAfterProfit
                          : getWalletDisplayBalance(fromWallet)) - totalDeduction
                      )}
                    </span>
                  </div>
                </div>
                <div className="rounded-lg bg-white border border-emerald-200 p-2.5 space-y-1">
                  <div className="text-[11px] font-sans font-bold text-emerald-900 truncate">
                    المستلم: {effectiveToNumber || toWallet.name} ({CHANNEL_LABELS[toChannel]})
                  </div>
                  <div className="flex items-center justify-between text-slate-600">
                    <span>قبل:</span>
                    <span>
                      {formatPiasters(
                        toNumBal
                          ? displayBal(toNumBal)
                          : toChannelBal
                          ? toChannelBal.netAfterProfit
                          : getWalletDisplayBalance(toWallet)
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between font-bold text-emerald-700">
                    <span>بعد:</span>
                    <span>
                      {formatPiasters(
                        (toNumBal
                          ? displayBal(toNumBal)
                          : toChannelBal
                          ? toChannelBal.netAfterProfit
                          : getWalletDisplayBalance(toWallet)) + amountPiasters
                      )}
                    </span>
                  </div>
                </div>
              </div>
              <div className="pt-2 border-t border-indigo-200/80 flex flex-wrap items-center justify-between gap-2 text-indigo-950">
                <span>
                  {canViewProfitTotals ? 'صافي المتوفر بجميع الخزائن (بعد الربح): ' : 'إجمالي المتوفر بجميع الخزائن: '}
                  <strong className="font-mono-num">{formatPiasters(totalAllWalletsBefore)}</strong>
                  {' ← '}
                  <strong className="font-mono-num">{formatPiasters(totalAllWalletsBefore - bankFeePiasters)}</strong>
                </span>
                <span className="text-[11px] text-indigo-800">
                  {sameWallet && !bankFeePiasters
                    ? 'نقل بين رقمين داخل نفس الخزنة'
                    : bankFeePiasters > 0
                    ? `يُخصم فقط عمولة البنك (${formatPiasters(bankFeePiasters)})`
                    : 'الإجمالي ثابت — لا يؤثر على الأرباح أو التوفير'}
                </span>
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting || activeWallets.length === 0 || sameEndpoint || amountPiasters <= 0}
              className="px-5 py-2 text-xs sm:text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4" />
              <span>{submitting ? 'جارٍ تنفيذ التحويل...' : 'تنفيذ التحويل الداخلي'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
