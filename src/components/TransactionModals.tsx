import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, CheckCircle2, Clock, FileText, Gauge, Image as ImageIcon, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  CHANNEL_LIMIT_RULES,
  cleanWalletNumberInput,
  collectKnownWalletNumbers,
  getDirectionLimits,
  isLimitChannel,
  makeWalletGroupKey,
  normalizeWalletNumberKey,
  previewTransactionLimitImpact,
  resolveTxLimitWalletNumber,
  type LimitDirection,
  type TransactionLimitPreview,
} from '../shared/limits.ts';
import {
  calculatePercentageProfit,
  formatPercentFromThousandths,
  formatPiasters,
  getCairoNow,
  parseEgpToPiasters,
  parsePercentToThousandths,
} from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  BANK_FEE_SOURCE_LABELS,
  CHANNEL_LABELS,
  PROFIT_METHOD_LABELS,
  type AppSettings,
  type AuthUser,
  type BankFeeSource,
  type IncomingTransaction,
  type OutgoingTransaction,
  type ProfitMethod,
  type RecipientRecord,
  type TransferChannel,
  type WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';
import {
  AlternativeSuggestionCard,
  DuplicateWarningBanner,
  QuickSaveClientButton,
  ReceiptDropzone,
  ReferenceWalletSelect,
  buildClientSuggestions,
  buildReferenceWalletOptions,
  findLeastUsedAlternative,
  findPotentialDuplicates,
  getWalletNumberBalanceMap,
  lookupActualRemainingForWallet,
} from './TransactionHelpers.tsx';

function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 1_800_000) {
      reject(new Error('حجم الصورة يتجاوز 1.8 ميجابايت'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.readAsDataURL(file);
  });
}

interface LimitImpactStripProps {
  channel: TransferChannel;
  direction: LimitDirection;
  preview: TransactionLimitPreview | null;
  hasWalletNumber: boolean;
  canViewHistory: boolean;
}

const LimitImpactStrip: React.FC<LimitImpactStripProps> = ({
  channel,
  direction,
  preview,
  hasWalletNumber,
  canViewHistory,
}) => {
  if (!isLimitChannel(channel)) return null;
  const dirLimits = getDirectionLimits(channel, direction);
  const { rule } = dirLimits;
  const dirLabel = direction === 'send' ? 'الإرسال' : 'الاستقبال';

  if (dirLimits.isUnlimited) {
    if (!hasWalletNumber) {
      return (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 flex items-center gap-2">
          <ChannelBrandIcon channel={channel} size="xs" framed />
          <span>
            الاستقبال عبر {rule.shortLabel} <strong className="text-teal-700">مفتوح (بلا حد)</strong>. يمكنك إدخال رقم أو عنوان الحساب لتسجيل الإحصائيات في قسم الحدود.
          </span>
        </div>
      );
    }
    if (!canViewHistory || !preview) {
      return (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 flex items-center gap-2">
          <ChannelBrandIcon channel={channel} size="xs" framed />
          <span>
            الاستقبال عبر {rule.shortLabel} <strong className="text-teal-700">مفتوح (بلا حد)</strong> — سيتم ربط العملية بالحساب للإحصاء في قسم الحدود.
          </span>
        </div>
      );
    }
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2.5 text-xs space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-slate-700">
          <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
            <ChannelBrandIcon channel={channel} size="xs" framed />
            <span>
              إحصائيات {dirLabel} · {rule.shortLabel} (
              <span dir="ltr" className="font-mono-num">
                {preview.walletNumberDisplay}
              </span>
              )
            </span>
          </span>
          <span className="text-[11px] font-semibold text-teal-700">مفتوح (بلا حد)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] sm:text-xs text-slate-700">
          <div>
            <span className="text-slate-500">المستقبَل اليوم: </span>
            <span className="font-mono-num font-semibold text-slate-900">
              {formatPiasters(preview.dailyUsedBeforePiasters)}
            </span>
            {preview.dailyUsedAfterPiasters !== preview.dailyUsedBeforePiasters && (
              <span className="font-mono-num font-bold text-teal-700">
                {' '}
                ← بعد العملية: {formatPiasters(preview.dailyUsedAfterPiasters)}
              </span>
            )}
          </div>
          <div>
            <span className="text-slate-500">المستقبَل الشهري: </span>
            <span className="font-mono-num font-semibold text-slate-900">
              {formatPiasters(preview.monthlyUsedBeforePiasters)}
            </span>
            {preview.monthlyUsedAfterPiasters !== preview.monthlyUsedBeforePiasters && (
              <span className="font-mono-num font-bold text-teal-700">
                {' '}
                ← بعد العملية: {formatPiasters(preview.monthlyUsedAfterPiasters)}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!hasWalletNumber) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 flex items-center gap-2">
        <ChannelBrandIcon channel={channel} size="xs" framed />
        <span>
          أدخل رقم محفظة {rule.shortLabel} لتطبيق إحصائيات حد {dirLabel} اليومي والشهري تلقائياً في قسم الحدود.
        </span>
      </div>
    );
  }

  if (!canViewHistory || !preview) {
    return (
      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 flex items-center gap-2">
        <ChannelBrandIcon channel={channel} size="xs" framed />
        <span>سيتم ربط هذه العملية برقم المحفظة المدخل لاحتساب حدود {rule.shortLabel} في قسم الحدود.</span>
      </div>
    );
  }

  const hasWarning = preview.belowMinPerTx || preview.exceedsMaxPerTx || preview.exceedsDaily || preview.exceedsMonthly;
  const containerCls = hasWarning
    ? 'border-amber-300 bg-amber-50/70'
    : preview.nearLimit
    ? 'border-amber-200 bg-amber-50/40'
    : 'border-slate-200 bg-slate-50/80';

  return (
    <div className={`rounded-lg border px-3 py-2.5 text-xs space-y-2 ${containerCls}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-700">
        <span className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
          <ChannelBrandIcon channel={channel} size="xs" framed />
          <span>
            معاينة حد {dirLabel} · {rule.shortLabel} (
            <span dir="ltr" className="font-mono-num">
              {preview.walletNumberDisplay}
            </span>
            )
          </span>
        </span>
        {rule.isPreliminary && <span className="text-[11px] text-slate-500">حدود مبدئية لحين تحديثها</span>}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] sm:text-xs">
        <div className="text-slate-700">
          <span className="text-slate-500">
            اليومي ({preview.dailyLimitPiasters !== null ? formatPiasters(preview.dailyLimitPiasters) : 'مفتوح'}):{' '}
          </span>
          {preview.dailyRemainingBeforePiasters !== null && preview.dailyRemainingAfterPiasters !== null ? (
            <>
              <span className="font-mono-num font-semibold text-slate-900">
                متبقي {formatPiasters(preview.dailyRemainingBeforePiasters)}
              </span>
              {preview.dailyRemainingAfterPiasters !== preview.dailyRemainingBeforePiasters && (
                <span
                  className={`font-mono-num font-bold ${
                    preview.dailyRemainingAfterPiasters < 0 ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  {' '}
                  ← بعد العملية: {formatPiasters(preview.dailyRemainingAfterPiasters)}
                </span>
              )}
            </>
          ) : (
            <span className="font-semibold text-teal-700">مفتوح</span>
          )}
        </div>
        <div className="text-slate-700">
          <span className="text-slate-500">
            الشهري ({preview.monthlyLimitPiasters !== null ? formatPiasters(preview.monthlyLimitPiasters) : 'مفتوح'}):{' '}
          </span>
          {preview.monthlyRemainingBeforePiasters !== null && preview.monthlyRemainingAfterPiasters !== null ? (
            <>
              <span className="font-mono-num font-semibold text-slate-900">
                متبقي {formatPiasters(preview.monthlyRemainingBeforePiasters)}
              </span>
              {preview.monthlyRemainingAfterPiasters !== preview.monthlyRemainingBeforePiasters && (
                <span
                  className={`font-mono-num font-bold ${
                    preview.monthlyRemainingAfterPiasters < 0 ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  {' '}
                  ← بعد العملية: {formatPiasters(preview.monthlyRemainingAfterPiasters)}
                </span>
              )}
            </>
          ) : (
            <span className="font-semibold text-teal-700">مفتوح</span>
          )}
        </div>
      </div>

      {hasWarning && (
        <div className="space-y-1 pt-1 border-t border-amber-200/80 text-[11px] text-amber-900">
          {preview.belowMinPerTx && preview.minPerTxPiasters !== null && (
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
              <span>المبلغ أقل من الحد الأدنى للعملية الواحدة ({formatPiasters(preview.minPerTxPiasters)}).</span>
            </div>
          )}
          {preview.exceedsMaxPerTx && preview.maxPerTxPiasters !== null && (
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
              <span>المبلغ يتجاوز الحد الأقصى للعملية الواحدة ({formatPiasters(preview.maxPerTxPiasters)}).</span>
            </div>
          )}
          {preview.exceedsDaily && preview.dailyRemainingAfterPiasters !== null && (
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-700" />
              <span className="text-rose-800">
                هذه العملية ستتجاوز الحد اليومي لهذه المحفظة بمقدار{' '}
                <strong className="font-mono-num">{formatPiasters(Math.abs(preview.dailyRemainingAfterPiasters))}</strong>.
              </span>
            </div>
          )}
          {preview.exceedsMonthly && preview.monthlyRemainingAfterPiasters !== null && (
            <div className="flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-700" />
              <span className="text-rose-800">
                هذه العملية ستتجاوز الحد الشهري لهذه المحفظة بمقدار{' '}
                <strong className="font-mono-num">{formatPiasters(Math.abs(preview.monthlyRemainingAfterPiasters))}</strong>.
              </span>
            </div>
          )}
          <div className="text-slate-600">تنبيه استرشادي فقط ويمكنك متابعة الحفظ إذا لزم الأمر.</div>
        </div>
      )}
    </div>
  );
};

/* ==================== NEW INCOMING MODAL ==================== */
interface NewIncomingModalProps {
  user: AuthUser;
  wallets: WalletRecord[];
  recipients?: RecipientRecord[];
  settings: AppSettings;
  existingIncoming?: IncomingTransaction[];
  existingOutgoing?: OutgoingTransaction[];
  onClose: () => void;
  onCreated: () => void;
  onRecipientsUpdated?: () => void;
}

const PRESET_LIMIT_WALLET_NUMBERS: Partial<Record<TransferChannel, string[]>> = {
  vodafone_cash: ['01044393769', '01026399194'],
  instapay: ['01044393769', '01080177445'],
};

export const NewIncomingModal: React.FC<NewIncomingModalProps> = ({
  user,
  wallets,
  recipients = [],
  settings,
  existingIncoming = [],
  existingOutgoing = [],
  onClose,
  onCreated,
  onRecipientsUpdated,
}) => {
  const activeWallets = wallets.filter((w) => w.isActive);
  const canSetProfit = userHasPermission(user, 'fin.profit.set');
  const canViewProfitTotals = userHasPermission(user, 'fin.profits.view_totals');
  const canUpload = userHasPermission(user, 'op.attachments.upload');
  const canApproveDirectly = userHasPermission(user, 'op.incoming.approve') && (!settings.dualApprovalEnabled || user.isSuperAdmin);

  const defaultPctStr = formatPercentFromThousandths(settings.defaultProfitPercentThousandths).replace('%', '');

  const [step, setStep] = useState<'form' | 'review'>('form');
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const [amountStr, setAmountStr] = useState('');
  const [txDateCairo, setTxDateCairo] = useState(() => getCairoNow().cairoDisplay);
  const [channel, setChannel] = useState<TransferChannel>('instapay');
  const [walletId, setWalletId] = useState<number>(activeWallets[0]?.id ?? 0);
  const [limitWalletNumber, setLimitWalletNumber] = useState<string>(
    () => PRESET_LIMIT_WALLET_NUMBERS.instapay?.[0] ?? ''
  );
  const [useCustomWalletNumber, setUseCustomWalletNumber] = useState(false);
  const walletNumberTouchedRef = useRef(false);
  const [senderName, setSenderName] = useState('');
  const [senderPhone, setSenderPhone] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [attachmentData, setAttachmentData] = useState<string | null>(null);

  const [profitMethod, setProfitMethod] = useState<ProfitMethod>('percentage');
  const [percentStr, setPercentStr] = useState(defaultPctStr);
  const [fixedProfitStr, setFixedProfitStr] = useState('');
  const [noProfitReason, setNoProfitReason] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);
  const [limitRiskConfirmed, setLimitRiskConfirmed] = useState(false);
  const [savingClient, setSavingClient] = useState(false);
  const [savedClientSuccess, setSavedClientSuccess] = useState(false);

  const amountPiasters = parseEgpToPiasters(amountStr);
  const percentThousandths = parsePercentToThousandths(percentStr);
  const fixedProfitPiasters = parseEgpToPiasters(fixedProfitStr);

  const computedProfit = useMemo(() => {
    if (!Number.isInteger(amountPiasters) || amountPiasters <= 0) return null;
    if (profitMethod === 'percentage') {
      if (!Number.isInteger(percentThousandths)) return null;
      return calculatePercentageProfit(amountPiasters, percentThousandths);
    }
    if (profitMethod === 'fixed') {
      if (!Number.isInteger(fixedProfitPiasters) || fixedProfitPiasters < 0) return null;
      return {
        profitPiasters: fixedProfitPiasters,
        rawProfitEgpStr: formatPiasters(fixedProfitPiasters, false),
        roundedProfitEgpStr: formatPiasters(fixedProfitPiasters, false),
        formulaText: `مبلغ ربح ثابت: ${formatPiasters(fixedProfitPiasters)}`,
      };
    }
    return {
      profitPiasters: 0,
      rawProfitEgpStr: '0',
      roundedProfitEgpStr: '0',
      formulaText: noProfitReason.trim() ? `بدون ربح (${noProfitReason.trim()})` : 'بدون ربح (0 ج.م)',
    };
  }, [amountPiasters, profitMethod, percentThousandths, fixedProfitPiasters, noProfitReason]);

  const selectedWallet = wallets.find((w) => w.id === walletId);
  const canViewIncomingHistory = userHasPermission(user, 'view.incoming');
  const walletSuggestions = useMemo(
    () => collectKnownWalletNumbers(wallets, existingIncoming, existingOutgoing, isLimitChannel(channel) ? channel : undefined),
    [wallets, existingIncoming, existingOutgoing, channel]
  );

  const presetNumbersForChannel = PRESET_LIMIT_WALLET_NUMBERS[channel] ?? [];

  const handleIncomingChannelChange = (nextChannel: TransferChannel) => {
    setChannel(nextChannel);
    const nextPresets = PRESET_LIMIT_WALLET_NUMBERS[nextChannel] ?? [];
    if (nextPresets.length > 0) {
      if (!nextPresets.includes(cleanWalletNumberInput(limitWalletNumber))) {
        setLimitWalletNumber(nextPresets[0]);
      }
      setUseCustomWalletNumber(false);
    } else if (!walletNumberTouchedRef.current) {
      setLimitWalletNumber('');
      setUseCustomWalletNumber(false);
    }
  };

  const handleIncomingWalletChange = (nextWalletId: number) => {
    setWalletId(nextWalletId);
    if (!walletNumberTouchedRef.current && presetNumbersForChannel.length === 0) {
      const nextW = wallets.find((w) => w.id === nextWalletId);
      if (nextW && isLimitChannel(channel) && nextW.walletType === channel) {
        setLimitWalletNumber(cleanWalletNumberInput(nextW.accountIdentifier));
      } else if (!nextW || nextW.walletType !== channel) {
        setLimitWalletNumber('');
      }
    }
  };

  const effectiveLimitWalletNumber = useMemo(() => {
    const typed = cleanWalletNumberInput(limitWalletNumber);
    if (typed) return typed;
    if (selectedWallet && isLimitChannel(channel) && selectedWallet.walletType === channel) {
      return cleanWalletNumberInput(selectedWallet.accountIdentifier);
    }
    return '';
  }, [limitWalletNumber, selectedWallet, channel]);

  const limitPreview = useMemo(
    () =>
      canViewIncomingHistory
        ? previewTransactionLimitImpact({
            direction: 'receive',
            channel,
            walletNumber: effectiveLimitWalletNumber,
            amountPiasters: Number.isInteger(amountPiasters) && amountPiasters > 0 ? amountPiasters : 0,
            txDateCairo,
            incoming: existingIncoming,
            wallets,
          })
        : null,
    [canViewIncomingHistory, channel, effectiveLimitWalletNumber, amountPiasters, txDateCairo, existingIncoming, wallets]
  );

  const referenceOptions = useMemo(
    () => buildReferenceWalletOptions(wallets, existingIncoming, existingOutgoing),
    [wallets, existingIncoming, existingOutgoing]
  );

  const walletNumberBalMap = useMemo(
    () => getWalletNumberBalanceMap(existingIncoming, existingOutgoing, wallets),
    [existingIncoming, existingOutgoing, wallets]
  );

  const clientSuggestions = useMemo(
    () =>
      buildClientSuggestions({
        mode: 'sender',
        recipients,
        incoming: existingIncoming,
        outgoing: existingOutgoing,
      }),
    [recipients, existingIncoming, existingOutgoing]
  );

  const alternativeSuggestion = useMemo(() => {
    if (!canViewIncomingHistory || !limitPreview) return null;
    if (!limitPreview.nearLimit && !limitPreview.exceedsDaily && !limitPreview.exceedsMonthly) return null;
    return findLeastUsedAlternative({
      channel,
      direction: 'receive',
      currentNormalized: normalizeWalletNumberKey(effectiveLimitWalletNumber),
      txDateCairo,
      incoming: existingIncoming,
      outgoing: existingOutgoing,
      wallets,
    });
  }, [canViewIncomingHistory, limitPreview, channel, effectiveLimitWalletNumber, txDateCairo, existingIncoming, existingOutgoing, wallets]);

  const duplicateMatches = useMemo(
    () =>
      findPotentialDuplicates({
        direction: 'incoming',
        amountPiasters,
        txDateCairo,
        counterpartyName: senderName,
        counterpartyPhone: senderPhone,
        referenceNumber,
        referenceOptions,
        existingIncoming,
        existingOutgoing,
      }),
    [amountPiasters, txDateCairo, senderName, senderPhone, referenceNumber, referenceOptions, existingIncoming, existingOutgoing]
  );

  useEffect(() => {
    setDuplicateConfirmed(false);
  }, [amountStr, senderName, senderPhone, referenceNumber, txDateCairo]);

  const incomingLimitExceeded = Boolean(limitPreview && (limitPreview.exceedsDaily || limitPreview.exceedsMonthly));
  useEffect(() => {
    setLimitRiskConfirmed(false);
  }, [amountStr, channel, walletId, limitWalletNumber, txDateCairo]);

  const handleQuickSaveSender = async () => {
    const cleanName = senderName.trim();
    if (!cleanName) {
      setError('أدخل اسم المرسل أولاً لحفظه كعميل متكرر');
      return;
    }
    setSavingClient(true);
    setError(null);
    try {
      await api.createRecipient({
        name: cleanName,
        phone: senderPhone.trim(),
        preferredChannel: channel,
        notes: '',
        role: 'sender',
        defaultProfitMethod: profitMethod,
        defaultProfitPercentThousandths:
          profitMethod === 'percentage' && Number.isInteger(percentThousandths) ? percentThousandths : null,
        defaultProfitFixedPiasters:
          profitMethod === 'fixed' && Number.isInteger(fixedProfitPiasters) ? fixedProfitPiasters : null,
      });
      setSavedClientSuccess(true);
      onRecipientsUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ العميل');
    } finally {
      setSavingClient(false);
    }
  };

  const canSaveSenderClient =
    userHasPermission(user, 'op.incoming.create') || userHasPermission(user, 'op.recipient.manage');

  const goToReview = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!Number.isInteger(amountPiasters) || amountPiasters <= 0) {
      setError('يرجى إدخال مبلغ وارد صحيح أكبر من صفر');
      return;
    }
    if (!walletId) {
      setError('يرجى اختيار المحفظة أو الحساب المستلم');
      return;
    }
    if (profitMethod === 'percentage' && !Number.isInteger(percentThousandths)) {
      setError('يرجى إدخال نسبة ربح مئوية صحيحة');
      return;
    }
    if (profitMethod === 'fixed' && (!Number.isInteger(fixedProfitPiasters) || fixedProfitPiasters < 0)) {
      setError('يرجى إدخال مبلغ ربح ثابت صحيح');
      return;
    }
    if (duplicateMatches.length > 0 && !duplicateConfirmed) {
      setError('تم رصد عملية مشابهة في نفس اليوم — يرجى تأكيد أنها عملية جديدة قبل المتابعة.');
      return;
    }
    setStep('review');
  };

  const handleConfirm = async (approveImmediately: boolean) => {
    setError(null);
    setSubmitting(true);
    try {
      await api.createIncoming({
        idempotencyKey,
        amountPiasters,
        txDateCairo: txDateCairo.trim() || undefined,
        channel,
        senderName,
        senderPhone,
        walletId,
        limitWalletNumber: cleanWalletNumberInput(limitWalletNumber),
        referenceNumber,
        attachmentData,
        notes,
        profitMethod,
        profitPercentThousandths: profitMethod === 'percentage' ? percentThousandths : null,
        profitFixedPiasters: profitMethod === 'fixed' ? fixedProfitPiasters : null,
        bankFeePiasters: 0,
        noProfitReason: profitMethod === 'none' ? noProfitReason : null,
        approveImmediately,
      });
      onCreated();
      onClose();
    } catch (err: any) {
      setError(err.message || 'تعذر حفظ عملية الوارد');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 sticky top-0 bg-white z-10">
          <div>
            <h2 className="text-lg font-bold text-slate-900">تسجيل عملية وارد جديدة</h2>
            <p className="text-xs text-slate-500 mt-0.5">يُحسب ربح هذه العملية بصورة مستقلة دون تغيير العمليات السابقة</p>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="إغلاق">
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'form' ? (
          <form onSubmit={goToReview} className="p-6 space-y-5">
            {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">المبلغ الوارد (جنيه مصري) *</label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  placeholder="مثال: 10000"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">تاريخ ووقت الاستلام (توقيت القاهرة)</label>
                <input
                  type="text"
                  value={txDateCairo}
                  onChange={(e) => setTxDateCairo(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">وسيلة الاستلام *</label>
                <select
                  value={channel}
                  onChange={(e) => handleIncomingChannelChange(e.target.value as TransferChannel)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                >
                  {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">الحساب أو المحفظة المستلمة *</label>
                <select
                  value={walletId}
                  onChange={(e) => handleIncomingWalletChange(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                >
                  {activeWallets.map((w) => {
                    const numBal = lookupActualRemainingForWallet(w, walletNumberBalMap);
                    const balHint = numBal
                      ? formatPiasters(
                          canViewProfitTotals
                            ? numBal.netRemainingPiasters
                            : numBal.totalIncomingPiasters - numBal.totalOutgoingPiasters - numBal.totalOutgoingBankFeesFromBalancePiasters
                        )
                      : formatPiasters(w.netBalanceAfterProfitPiasters);
                    return (
                      <option key={w.id} value={w.id}>
                        {w.name}
                        {w.bankOrNetwork ? ` - ${w.bankOrNetwork}` : ''} · متبقي فعلي: {balHint}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="sm:col-span-2 space-y-2">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    رقم المحفظة المستلمة (لحساب الحدود)
                    {isLimitChannel(channel) ? (
                      <span className="text-xs font-normal text-slate-500 mr-1.5">
                        — {CHANNEL_LIMIT_RULES[channel].shortLabel}
                        {channel === 'instapay' ? ' (الاستقبال مفتوح)' : ''}
                      </span>
                    ) : (
                      <span className="text-xs font-normal text-slate-500 mr-1.5">— اختياري</span>
                    )}
                  </label>
                  {presetNumbersForChannel.length > 0 ? (
                    <div className="space-y-2">
                      <select
                        dir="ltr"
                        value={
                          useCustomWalletNumber
                            ? '__custom__'
                            : presetNumbersForChannel.includes(cleanWalletNumberInput(limitWalletNumber))
                            ? cleanWalletNumberInput(limitWalletNumber)
                            : presetNumbersForChannel[0]
                        }
                        onChange={(e) => {
                          walletNumberTouchedRef.current = true;
                          const val = e.target.value;
                          if (val === '__custom__') {
                            setUseCustomWalletNumber(true);
                            setLimitWalletNumber('');
                          } else {
                            setUseCustomWalletNumber(false);
                            setLimitWalletNumber(val);
                          }
                        }}
                        className="w-full px-3.5 py-2.5 text-sm font-mono-num text-right border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                      >
                        {presetNumbersForChannel.map((num) => (
                          <option key={num} value={num}>
                            {num}
                          </option>
                        ))}
                        <option value="__custom__">رقم آخر (إدخال يدوي)</option>
                      </select>
                      {useCustomWalletNumber && (
                        <input
                          type="text"
                          maxLength={64}
                          dir="ltr"
                          value={limitWalletNumber}
                          onChange={(e) => {
                            walletNumberTouchedRef.current = true;
                            setLimitWalletNumber(e.target.value);
                          }}
                          placeholder={
                            channel === 'vodafone_cash'
                              ? 'مثال: 01012345678'
                              : 'مثال: name@instapay أو 010xxxxxxxx'
                          }
                          className="w-full px-3.5 py-2.5 text-sm font-mono-num text-right border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                        />
                      )}
                    </div>
                  ) : (
                    <>
                      <input
                        type="text"
                        maxLength={64}
                        list="incoming-limit-wallet-suggestions"
                        dir="ltr"
                        value={limitWalletNumber}
                        onChange={(e) => {
                          walletNumberTouchedRef.current = true;
                          setLimitWalletNumber(e.target.value);
                        }}
                        placeholder="يُستخدم لحدود فودافون كاش وإنستاباي"
                        className="w-full px-3.5 py-2.5 text-sm font-mono-num text-right border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                      />
                      {walletSuggestions.length > 0 && (
                        <datalist id="incoming-limit-wallet-suggestions">
                          {walletSuggestions.map((s) => (
                            <option key={`${s.channel}-${s.normalized}`} value={s.number}>
                              {s.label}
                            </option>
                          ))}
                        </datalist>
                      )}
                    </>
                  )}
                </div>
                <LimitImpactStrip
                  channel={channel}
                  direction="receive"
                  preview={limitPreview}
                  hasWalletNumber={Boolean(effectiveLimitWalletNumber)}
                  canViewHistory={canViewIncomingHistory}
                />
                <AlternativeSuggestionCard
                  suggestion={alternativeSuggestion}
                  direction="receive"
                  onSelect={(alt) => {
                    walletNumberTouchedRef.current = true;
                    const picked = cleanWalletNumberInput(alt.walletNumberDisplay);
                    setUseCustomWalletNumber(
                      presetNumbersForChannel.length > 0 && !presetNumbersForChannel.includes(picked)
                    );
                    setLimitWalletNumber(picked);
                    if (alt.walletId) setWalletId(alt.walletId);
                  }}
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-sm font-medium text-slate-700">اسم المرسل (اختياري)</label>
                  {canSaveSenderClient && senderName.trim() && (
                    <QuickSaveClientButton
                      onClick={handleQuickSaveSender}
                      saving={savingClient}
                      saved={savedClientSuccess}
                      label="حفظ كعميل"
                    />
                  )}
                </div>
                <input
                  type="text"
                  value={senderName}
                  onChange={(e) => {
                    setSavedClientSuccess(false);
                    setSenderName(e.target.value);
                  }}
                  placeholder="اسم المحول"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">رقم هاتف المرسل (اختياري)</label>
                <input
                  type="text"
                  value={senderPhone}
                  onChange={(e) => {
                    setSavedClientSuccess(false);
                    setSenderPhone(e.target.value);
                  }}
                  placeholder="01xxxxxxxxx"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <ReferenceWalletSelect
                value={referenceNumber}
                onChange={setReferenceNumber}
                options={referenceOptions}
                label="الرقم المرجعي (اختر محفظتك أو يدوي)"
              />

              {canUpload && (
                <ReceiptDropzone
                  attachmentData={attachmentData}
                  onChange={setAttachmentData}
                  onError={(msg) => setError(msg)}
                  readFile={readImageAsDataUrl}
                  label="صورة الإيصال (اختياري)"
                />
              )}
            </div>

            <DuplicateWarningBanner
              matches={duplicateMatches}
              confirmed={duplicateConfirmed}
              onConfirmChange={setDuplicateConfirmed}
            />

            {/* Mandatory Profit Section */}
            <div className="border border-indigo-200 bg-indigo-50/40 rounded-xl p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">طريقة احتساب ربح هذه العملية *</h3>
                {!canSetProfit && (
                  <span className="text-xs text-amber-700">تستخدم النسبة الافتراضية لعدم وجود صلاحية تعديل الربح</span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(['percentage', 'fixed', 'none'] as ProfitMethod[]).map((method) => (
                  <button
                    key={method}
                    type="button"
                    disabled={!canSetProfit && method !== 'percentage'}
                    onClick={() => setProfitMethod(method)}
                    className={`px-3.5 py-2.5 rounded-lg text-sm font-medium border text-right transition-colors cursor-pointer disabled:opacity-40 ${
                      profitMethod === method
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    {PROFIT_METHOD_LABELS[method]}
                  </button>
                ))}
              </div>

              {profitMethod === 'percentage' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      نسبة الربح لهذه العملية (%) — الافتراضي المقترح {defaultPctStr}%
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={!canSetProfit}
                      value={percentStr}
                      onChange={(e) => setPercentStr(e.target.value)}
                      placeholder="2.5"
                      className="w-full px-3.5 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/20 disabled:bg-slate-100"
                    />
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2">
                    <div className="text-xs text-slate-500">ربح هذه العملية (مقرب لأقرب جنيه)</div>
                    <div className="text-base font-bold text-indigo-700 font-mono-num mt-0.5">
                      {computedProfit ? formatPiasters(computedProfit.profitPiasters) : '—'}
                    </div>
                  </div>
                </div>
              )}

              {profitMethod === 'fixed' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">قيمة الربح الثابت (جنيه مصري) *</label>
                    <input
                      type="text"
                      inputMode="decimal"
                      required
                      value={fixedProfitStr}
                      onChange={(e) => setFixedProfitStr(e.target.value)}
                      placeholder="مثال: 150"
                      className="w-full px-3.5 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                    />
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2">
                    <div className="text-xs text-slate-500">الربح الثابت المحفوظ</div>
                    <div className="text-base font-bold text-indigo-700 font-mono-num mt-0.5">
                      {computedProfit ? formatPiasters(computedProfit.profitPiasters) : '—'}
                    </div>
                  </div>
                </div>
              )}

              {profitMethod === 'none' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">سبب اختيار بدون ربح (اختياري)</label>
                  <input
                    type="text"
                    value={noProfitReason}
                    onChange={(e) => setNoProfitReason(e.target.value)}
                    placeholder="مثال: إيداع شخصي / تحويل داخلي بدون عمولة"
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/20"
                  />
                </div>
              )}

              {computedProfit && (
                <div className="space-y-2">
                  <div className="text-xs text-slate-600 bg-white border border-slate-200 rounded-lg px-3 py-2">
                    المعادلة: {computedProfit.formulaText}
                  </div>
                  {computedProfit.profitPiasters > 0 && (() => {
                    const thurayaShare = Math.round((computedProfit.profitPiasters * 33) / 100);
                    const nabilShare = Math.round((computedProfit.profitPiasters * 33) / 100);
                    const siteRemainder = Math.max(0, computedProfit.profitPiasters - thurayaShare - nabilShare);
                    return (
                      <div className="grid grid-cols-3 gap-2 text-[11px] bg-emerald-50/80 border border-emerald-200 rounded-lg p-2.5">
                        <div className="text-center">
                          <div className="text-emerald-800 font-medium">33% توفير ثريا</div>
                          <div className="font-mono-num font-bold text-emerald-950 mt-0.5">{formatPiasters(thurayaShare)}</div>
                        </div>
                        <div className="text-center border-x border-emerald-200">
                          <div className="text-emerald-800 font-medium">33% توفير نبيل</div>
                          <div className="font-mono-num font-bold text-emerald-950 mt-0.5">{formatPiasters(nabilShare)}</div>
                        </div>
                        <div className="text-center">
                          <div className="text-indigo-800 font-medium">الباقي لربح الموقع</div>
                          <div className="font-mono-num font-bold text-indigo-950 mt-0.5">{formatPiasters(siteRemainder)}</div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">ملاحظات</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
              >
                مراجعة العملية قبل الحفظ
              </button>
            </div>
          </form>
        ) : (
          <div className="p-6 space-y-5">
            {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3 text-sm">
              <h3 className="font-bold text-slate-900">مراجعة بيانات الوارد قبل الاعتماد</h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-slate-500 block text-xs">مبلغ الوارد (كامل)</span>
                  <span className="font-bold text-emerald-700 font-mono-num text-base">{formatPiasters(amountPiasters)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">الحساب المستلم</span>
                  <span className="font-semibold text-slate-900">{selectedWallet?.name}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">
                    {canViewProfitTotals ? 'الرصيد المتاح بعد العمولة (قبل)' : 'الرصيد المتاح (قبل)'}
                  </span>
                  <span className="font-mono-num text-slate-700">{formatPiasters(selectedWallet?.netBalanceAfterProfitPiasters ?? 0)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">
                    {canViewProfitTotals ? 'الرصيد المتاح بعد العمولة (بعد)' : 'الرصيد المتاح (بعد)'}
                  </span>
                  <span className="font-mono-num font-bold text-teal-700">
                    {formatPiasters(
                      (selectedWallet?.netBalanceAfterProfitPiasters ?? 0) +
                        amountPiasters -
                        (canViewProfitTotals ? computedProfit?.profitPiasters ?? 0 : 0)
                    )}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">طريقة احتساب الربح</span>
                  <span className="font-medium text-slate-900">{PROFIT_METHOD_LABELS[profitMethod]}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">الربح المستحق الناتج</span>
                  <span className="font-bold text-indigo-700 font-mono-num text-base">
                    {formatPiasters(computedProfit?.profitPiasters ?? 0)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">وسيلة الاستلام</span>
                  <span className="font-medium text-slate-900">{CHANNEL_LABELS[channel]}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">رقم المحفظة (للحدود)</span>
                  <span dir="ltr" className="font-mono-num font-medium text-slate-900 inline-block">
                    {cleanWalletNumberInput(limitWalletNumber) || effectiveLimitWalletNumber || 'غير محدد'}
                  </span>
                </div>
              </div>
              {computedProfit && (
                <div className="text-xs text-slate-600 border-t border-slate-200 pt-2.5">
                  {computedProfit.formulaText}
                </div>
              )}
              <div className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2.5 space-y-1.5">
                <div>
                  يُخصم هذا الربح من الوارد مباشرة ويُضاف فوراً إلى الأرباح والتوفير مقسماً إلى 3 أجزاء:
                </div>
                {(() => {
                  const totalP = computedProfit?.profitPiasters ?? 0;
                  const thurayaShare = Math.round((totalP * 33) / 100);
                  const nabilShare = Math.round((totalP * 33) / 100);
                  const siteRemainder = Math.max(0, totalP - thurayaShare - nabilShare);
                  return (
                    <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                      <div className="bg-white rounded-md border border-emerald-200 px-2 py-1 text-center">
                        <div className="text-slate-600">توفير ثريا (33%)</div>
                        <div className="font-mono-num font-bold text-emerald-800">{formatPiasters(thurayaShare)}</div>
                      </div>
                      <div className="bg-white rounded-md border border-emerald-200 px-2 py-1 text-center">
                        <div className="text-slate-600">توفير نبيل (33%)</div>
                        <div className="font-mono-num font-bold text-emerald-800">{formatPiasters(nabilShare)}</div>
                      </div>
                      <div className="bg-white rounded-md border border-indigo-200 px-2 py-1 text-center">
                        <div className="text-slate-600">باقي ربح الموقع</div>
                        <div className="font-mono-num font-bold text-indigo-800">{formatPiasters(siteRemainder)}</div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            {incomingLimitExceeded && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs leading-relaxed cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={limitRiskConfirmed}
                  onChange={(e) => setLimitRiskConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-rose-400 text-rose-600 focus:ring-rose-500"
                />
                <span>
                  <strong>تأكيد تجاوز الحد:</strong> هذه العملية ستتجاوز{' '}
                  {limitPreview?.exceedsDaily && limitPreview?.exceedsMonthly
                    ? 'الحد اليومي والشهري'
                    : limitPreview?.exceedsDaily
                    ? 'الحد اليومي'
                    : 'الحد الشهري'}{' '}
                  لاستقبال هذا الرقم. أؤكد رغبتي في تسجيل العملية رغم التجاوز.
                </span>
              </label>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setStep('form')}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                رجوع للتعديل
              </button>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={submitting || (incomingLimitExceeded && !limitRiskConfirmed)}
                  onClick={() => handleConfirm(false)}
                  className="px-4 py-2 text-sm font-semibold text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Clock className="w-4 h-4" />
                  <span>حفظ في الانتظار</span>
                </button>
                {canApproveDirectly && (
                  <button
                    type="button"
                    disabled={submitting || (incomingLimitExceeded && !limitRiskConfirmed)}
                    onClick={() => handleConfirm(true)}
                    className="px-5 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? 'جارٍ الحفظ...' : 'اعتماد وحفظ العملية'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/* ==================== NEW OUTGOING MODAL ==================== */
interface NewOutgoingModalProps {
  user: AuthUser;
  wallets: WalletRecord[];
  recipients: RecipientRecord[];
  settings: AppSettings;
  existingIncoming?: IncomingTransaction[];
  existingOutgoing?: OutgoingTransaction[];
  onClose: () => void;
  onCreated: () => void;
  onRecipientsUpdated?: () => void;
}

export const NewOutgoingModal: React.FC<NewOutgoingModalProps> = ({
  user,
  wallets,
  recipients,
  settings,
  existingIncoming = [],
  existingOutgoing = [],
  onClose,
  onCreated,
  onRecipientsUpdated,
}) => {
  const activeWallets = wallets.filter((w) => w.isActive);
  const canUpload = userHasPermission(user, 'op.attachments.upload');
  const canViewProfitTotals = userHasPermission(user, 'fin.profits.view_totals');
  const canApproveDirectly = userHasPermission(user, 'op.outgoing.approve') && (!settings.dualApprovalEnabled || user.isSuperAdmin);

  const [step, setStep] = useState<'form' | 'review'>('form');
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const [amountStr, setAmountStr] = useState('');
  const [bankFeeStr, setBankFeeStr] = useState('');
  const [bankFeeSource, setBankFeeSource] = useState<BankFeeSource>('balance');
  const [txDateCairo, setTxDateCairo] = useState(() => getCairoNow().cairoDisplay);
  const [walletId, setWalletId] = useState<number>(activeWallets[0]?.id ?? 0);
  const [channel, setChannel] = useState<TransferChannel>('instapay');
  const [limitWalletNumber, setLimitWalletNumber] = useState<string>(
    () => PRESET_LIMIT_WALLET_NUMBERS.instapay?.[0] ?? ''
  );
  const [useCustomWalletNumber, setUseCustomWalletNumber] = useState(false);
  const walletNumberTouchedRef = useRef(false);
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [attachmentData, setAttachmentData] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);
  const [outgoingRiskConfirmed, setOutgoingRiskConfirmed] = useState(false);
  const [savingClient, setSavingClient] = useState(false);
  const [savedClientSuccess, setSavedClientSuccess] = useState(false);
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitSecondaryKey, setSplitSecondaryKey] = useState('');
  const [splitSecondaryWalletId, setSplitSecondaryWalletId] = useState<number>(0);
  const [splitLeg1SavedCode, setSplitLeg1SavedCode] = useState<string | null>(null);

  const amountPiasters = parseEgpToPiasters(amountStr);
  const bankFeePiasters = bankFeeStr.trim() ? parseEgpToPiasters(bankFeeStr) : 0;
  const validAmount = Number.isInteger(amountPiasters) && amountPiasters > 0 ? amountPiasters : 0;
  const validBankFee = Number.isInteger(bankFeePiasters) && bankFeePiasters >= 0 ? bankFeePiasters : 0;
  const totalWalletDeduction = validAmount + validBankFee;
  const mainBalanceDeduction = validAmount + (bankFeeSource === 'balance' ? validBankFee : 0);

  const outgoingProfitPreview = useMemo(() => {
    if (!canViewProfitTotals) return null;
    const approvedInc = existingIncoming.filter((t) => t.status === 'approved');
    const totalIncAmount = approvedInc.reduce((acc, t) => acc + t.amountPiasters, 0);
    const totalIncProfit = approvedInc.reduce((acc, t) => acc + t.profitPiasters, 0);
    if (totalIncAmount <= 0 || totalIncProfit <= 0) return null;

    const effectiveRatePct = (totalIncProfit / totalIncAmount) * 100;
    const rateLabel = `${Number(effectiveRatePct.toFixed(2))}%`;
    const expectedProfitPiasters =
      validAmount > 0 ? Math.round((validAmount * totalIncProfit) / totalIncAmount) : 0;
    const feeFromProfitPiasters = bankFeeSource === 'profit' ? validBankFee : 0;
    const netProfitAfterFeePiasters = expectedProfitPiasters - feeFromProfitPiasters;

    return {
      rateLabel,
      expectedProfitPiasters,
      feeFromProfitPiasters,
      netProfitAfterFeePiasters,
    };
  }, [canViewProfitTotals, existingIncoming, validAmount, validBankFee, bankFeeSource]);

  const selectedWallet = wallets.find((w) => w.id === walletId);
  const canViewOutgoingHistory = userHasPermission(user, 'view.outgoing');
  const walletSuggestions = useMemo(
    () => collectKnownWalletNumbers(wallets, existingIncoming, existingOutgoing, isLimitChannel(channel) ? channel : undefined),
    [wallets, existingIncoming, existingOutgoing, channel]
  );

  const presetNumbersForChannel = PRESET_LIMIT_WALLET_NUMBERS[channel] ?? [];

  const handleOutgoingChannelChange = (nextChannel: TransferChannel) => {
    setChannel(nextChannel);
    const nextPresets = PRESET_LIMIT_WALLET_NUMBERS[nextChannel] ?? [];
    if (nextPresets.length > 0) {
      if (!nextPresets.includes(cleanWalletNumberInput(limitWalletNumber))) {
        setLimitWalletNumber(nextPresets[0]);
      }
      setUseCustomWalletNumber(false);
    } else if (!walletNumberTouchedRef.current) {
      setLimitWalletNumber('');
      setUseCustomWalletNumber(false);
    }
  };

  const handleOutgoingWalletChange = (nextWalletId: number) => {
    setWalletId(nextWalletId);
    if (!walletNumberTouchedRef.current && presetNumbersForChannel.length === 0) {
      const nextW = wallets.find((w) => w.id === nextWalletId);
      if (nextW && isLimitChannel(channel) && nextW.walletType === channel) {
        setLimitWalletNumber(cleanWalletNumberInput(nextW.accountIdentifier));
      } else if (!nextW || nextW.walletType !== channel) {
        setLimitWalletNumber('');
      }
    }
  };

  const effectiveLimitWalletNumber = useMemo(() => {
    const typed = cleanWalletNumberInput(limitWalletNumber);
    if (typed) return typed;
    if (selectedWallet && isLimitChannel(channel) && selectedWallet.walletType === channel) {
      return cleanWalletNumberInput(selectedWallet.accountIdentifier);
    }
    return '';
  }, [limitWalletNumber, selectedWallet, channel]);

  const limitPreview = useMemo(
    () =>
      canViewOutgoingHistory
        ? previewTransactionLimitImpact({
            direction: 'send',
            channel,
            walletNumber: effectiveLimitWalletNumber,
            amountPiasters: validAmount,
            txDateCairo,
            outgoing: existingOutgoing,
            wallets,
          })
        : null,
    [canViewOutgoingHistory, channel, effectiveLimitWalletNumber, validAmount, txDateCairo, existingOutgoing, wallets]
  );
  const availablePiasters = selectedWallet?.bookBalancePiasters ?? 0;
  const prevBankFees = selectedWallet?.totalOutgoingBankFeesPiasters ?? 0;
  const prevBankFeesFromBalance = selectedWallet?.totalOutgoingBankFeesFromBalancePiasters ?? prevBankFees;
  const prevBankFeesFromProfit = selectedWallet?.totalOutgoingBankFeesFromProfitPiasters ?? 0;
  const grossBalanceBeforeDeductions = availablePiasters + prevBankFees;
  const commissionPiasters = canViewProfitTotals ? selectedWallet?.totalProfitDuePiasters ?? 0 : 0;
  const commissionAfterPiasters = commissionPiasters - (bankFeeSource === 'profit' ? validBankFee : 0);
  const netAfterProfitPiasters = selectedWallet?.netBalanceAfterProfitPiasters ?? availablePiasters;
  const afterMainBalancePiasters = canViewProfitTotals
    ? netAfterProfitPiasters - mainBalanceDeduction
    : availablePiasters - totalWalletDeduction;
  const totalWorkspaceProfit = useMemo(
    () => (canViewProfitTotals ? wallets.reduce((acc, w) => acc + w.totalProfitDuePiasters, 0) : 0),
    [wallets, canViewProfitTotals]
  );
  const insufficient = totalWalletDeduction > 0 && totalWalletDeduction > availablePiasters;
  const exceedsNetAfterProfit =
    canViewProfitTotals &&
    mainBalanceDeduction > 0 &&
    !insufficient &&
    mainBalanceDeduction > netAfterProfitPiasters;
  const exceedsProfit = canViewProfitTotals && bankFeeSource === 'profit' && validBankFee > totalWorkspaceProfit;
  const maxAllowedAmountPiasters = Math.max(0, availablePiasters - validBankFee);
  const shortagePiasters = Math.max(0, totalWalletDeduction - availablePiasters);
  const maxAllowedWithoutProfitPiasters = Math.max(
    0,
    netAfterProfitPiasters - (bankFeeSource === 'balance' ? validBankFee : 0)
  );

  const referenceOptions = useMemo(
    () => buildReferenceWalletOptions(wallets, existingIncoming, existingOutgoing),
    [wallets, existingIncoming, existingOutgoing]
  );

  const walletNumberBalMap = useMemo(
    () => getWalletNumberBalanceMap(existingIncoming, existingOutgoing, wallets),
    [existingIncoming, existingOutgoing, wallets]
  );

  const getNumberRemainingPiasters = (entry: {
    netRemainingPiasters: number;
    totalIncomingPiasters: number;
    totalOutgoingPiasters: number;
    totalOutgoingBankFeesFromBalancePiasters: number;
  }) =>
    canViewProfitTotals
      ? entry.netRemainingPiasters
      : entry.totalIncomingPiasters -
        entry.totalOutgoingPiasters -
        entry.totalOutgoingBankFeesFromBalancePiasters;

  const selectedLimitNumberEntry = useMemo(() => {
    if (!isLimitChannel(channel)) return null;
    const norm = normalizeWalletNumberKey(effectiveLimitWalletNumber);
    if (!norm) return null;
    return walletNumberBalMap.get(makeWalletGroupKey(channel, norm)) ?? null;
  }, [channel, effectiveLimitWalletNumber, walletNumberBalMap]);

  const selectedLimitNumberRemainingPiasters = selectedLimitNumberEntry
    ? getNumberRemainingPiasters(selectedLimitNumberEntry)
    : null;

  const limitNumberDeductionPiasters = mainBalanceDeduction;
  const exceedsLimitWalletNumber =
    selectedLimitNumberRemainingPiasters !== null &&
    limitNumberDeductionPiasters > 0 &&
    limitNumberDeductionPiasters > selectedLimitNumberRemainingPiasters;
  const limitNumberShortagePiasters =
    selectedLimitNumberRemainingPiasters !== null
      ? Math.max(0, limitNumberDeductionPiasters - selectedLimitNumberRemainingPiasters)
      : 0;
  const limitNumberMaxAllowedPiasters =
    selectedLimitNumberRemainingPiasters !== null
      ? Math.max(
          0,
          selectedLimitNumberRemainingPiasters - (bankFeeSource === 'balance' ? validBankFee : 0)
        )
      : null;

  const splitPart1Amount =
    exceedsLimitWalletNumber && limitNumberMaxAllowedPiasters !== null
      ? Math.max(0, Math.min(validAmount, limitNumberMaxAllowedPiasters))
      : validAmount;
  const splitPart2Amount = exceedsLimitWalletNumber ? Math.max(0, validAmount - splitPart1Amount) : 0;

  const splitSecondaryCandidates = useMemo(() => {
    if (!exceedsLimitWalletNumber || !selectedLimitNumberEntry) return [];
    const results: Array<{
      key: string;
      channel: 'vodafone_cash' | 'instapay';
      walletNumberDisplay: string;
      walletNumberNormalized: string;
      linkedWalletNames: string[];
      linkedWalletId: number;
      remainingPiasters: number;
      canCoverFullShortage: boolean;
    }> = [];
    for (const entry of walletNumberBalMap.values()) {
      if (entry.key === selectedLimitNumberEntry.key) continue;
      const rem = getNumberRemainingPiasters(entry);
      if (rem <= 0) continue;
      const matchedByNum = activeWallets.find(
        (w) =>
          w.walletType === entry.channel &&
          normalizeWalletNumberKey(w.accountIdentifier) === entry.walletNumberNormalized
      );
      const matchedByName = !matchedByNum
        ? activeWallets.find((w) => entry.linkedWalletNames.includes(w.name))
        : undefined;
      const linkedWalletId = matchedByNum?.id ?? matchedByName?.id ?? walletId;
      results.push({
        key: entry.key,
        channel: entry.channel,
        walletNumberDisplay: entry.walletNumberDisplay,
        walletNumberNormalized: entry.walletNumberNormalized,
        linkedWalletNames: entry.linkedWalletNames,
        linkedWalletId,
        remainingPiasters: rem,
        canCoverFullShortage: rem >= splitPart2Amount,
      });
    }
    results.sort((a, b) => {
      if (a.canCoverFullShortage !== b.canCoverFullShortage) return a.canCoverFullShortage ? -1 : 1;
      const aSameCh = a.channel === channel ? 0 : 1;
      const bSameCh = b.channel === channel ? 0 : 1;
      if (aSameCh !== bSameCh) return aSameCh - bSameCh;
      return b.remainingPiasters - a.remainingPiasters;
    });
    return results;
  }, [
    exceedsLimitWalletNumber,
    selectedLimitNumberEntry,
    walletNumberBalMap,
    activeWallets,
    walletId,
    channel,
    splitPart2Amount,
    canViewProfitTotals,
  ]);

  const canOfferSplit =
    exceedsLimitWalletNumber &&
    selectedLimitNumberRemainingPiasters !== null &&
    splitPart1Amount > 0 &&
    splitPart2Amount > 0 &&
    splitSecondaryCandidates.length > 0;

  useEffect(() => {
    if (!canOfferSplit && splitEnabled && !splitLeg1SavedCode) {
      setSplitEnabled(false);
    }
  }, [canOfferSplit, splitEnabled, splitLeg1SavedCode]);

  const selectedSplitCandidate = useMemo(() => {
    if (!splitSecondaryCandidates.length) return null;
    return splitSecondaryCandidates.find((c) => c.key === splitSecondaryKey) ?? splitSecondaryCandidates[0];
  }, [splitSecondaryCandidates, splitSecondaryKey]);

  useEffect(() => {
    if (!splitEnabled || !selectedSplitCandidate) return;
    if (splitSecondaryKey !== selectedSplitCandidate.key) {
      setSplitSecondaryKey(selectedSplitCandidate.key);
    }
    if (!splitSecondaryWalletId || !activeWallets.some((w) => w.id === splitSecondaryWalletId)) {
      setSplitSecondaryWalletId(selectedSplitCandidate.linkedWalletId);
    }
  }, [splitEnabled, selectedSplitCandidate, splitSecondaryKey, splitSecondaryWalletId, activeWallets]);

  const isSplitActive = canOfferSplit && splitEnabled && selectedSplitCandidate !== null;
  const effectiveSplitWalletId =
    isSplitActive && selectedSplitCandidate
      ? activeWallets.some((w) => w.id === splitSecondaryWalletId)
        ? splitSecondaryWalletId
        : selectedSplitCandidate.linkedWalletId
      : walletId;
  const secondaryAccountWallet = activeWallets.find((w) => w.id === effectiveSplitWalletId) ?? null;
  const splitSameAccount = effectiveSplitWalletId === walletId;
  const splitLeg1TotalDeduction = splitPart1Amount + validBankFee;
  const splitSecondaryNumberOk = Boolean(
    selectedSplitCandidate && selectedSplitCandidate.remainingPiasters >= splitPart2Amount
  );
  const splitAccountsOk = isSplitActive
    ? splitSameAccount
      ? splitLeg1TotalDeduction + splitPart2Amount <= availablePiasters
      : splitLeg1TotalDeduction <= availablePiasters &&
        Boolean(secondaryAccountWallet && splitPart2Amount <= secondaryAccountWallet.bookBalancePiasters)
    : !insufficient;
  const isSplitValid = isSplitActive && splitPart1Amount > 0 && splitPart2Amount > 0 && splitSecondaryNumberOk && splitAccountsOk;

  const splitLeg1LimitPreview = useMemo(
    () =>
      isSplitActive && canViewOutgoingHistory
        ? previewTransactionLimitImpact({
            direction: 'send',
            channel,
            walletNumber: effectiveLimitWalletNumber,
            amountPiasters: splitPart1Amount,
            txDateCairo,
            outgoing: existingOutgoing,
            wallets,
          })
        : null,
    [isSplitActive, canViewOutgoingHistory, channel, effectiveLimitWalletNumber, splitPart1Amount, txDateCairo, existingOutgoing, wallets]
  );

  const splitLeg2LimitPreview = useMemo(
    () =>
      isSplitActive && canViewOutgoingHistory && selectedSplitCandidate
        ? previewTransactionLimitImpact({
            direction: 'send',
            channel: selectedSplitCandidate.channel,
            walletNumber: selectedSplitCandidate.walletNumberDisplay,
            amountPiasters: splitPart2Amount,
            txDateCairo,
            outgoing: existingOutgoing,
            wallets,
          })
        : null,
    [isSplitActive, canViewOutgoingHistory, selectedSplitCandidate, splitPart2Amount, txDateCairo, existingOutgoing, wallets]
  );

  const splitSecondaryPrimaryShortage =
    isSplitActive && !splitSameAccount && splitLeg1TotalDeduction > availablePiasters
      ? splitLeg1TotalDeduction - availablePiasters
      : 0;

  const clientSuggestions = useMemo(
    () =>
      buildClientSuggestions({
        mode: 'recipient',
        recipients,
        incoming: existingIncoming,
        outgoing: existingOutgoing,
      }),
    [recipients, existingIncoming, existingOutgoing]
  );

  const alternativeSuggestion = useMemo(() => {
    if (!canViewOutgoingHistory) return null;
    if (isSplitActive) return null;
    const limitTriggered =
      Boolean(limitPreview && (limitPreview.nearLimit || limitPreview.exceedsDaily || limitPreview.exceedsMonthly));
    if (!limitTriggered && !insufficient && !exceedsNetAfterProfit && !exceedsLimitWalletNumber) return null;
    return findLeastUsedAlternative({
      channel,
      direction: 'send',
      currentNormalized: normalizeWalletNumberKey(effectiveLimitWalletNumber),
      txDateCairo,
      incoming: existingIncoming,
      outgoing: existingOutgoing,
      wallets,
      minActualBalanceNeeded: validAmount,
    });
  }, [canViewOutgoingHistory, isSplitActive, limitPreview, insufficient, exceedsNetAfterProfit, exceedsLimitWalletNumber, channel, effectiveLimitWalletNumber, txDateCairo, existingIncoming, existingOutgoing, wallets, validAmount]);

  const duplicateMatches = useMemo(
    () =>
      findPotentialDuplicates({
        direction: 'outgoing',
        amountPiasters: validAmount,
        txDateCairo,
        counterpartyName: recipientName,
        counterpartyPhone: recipientPhone,
        referenceNumber,
        referenceOptions,
        existingIncoming,
        existingOutgoing,
      }),
    [validAmount, txDateCairo, recipientName, recipientPhone, referenceNumber, referenceOptions, existingIncoming, existingOutgoing]
  );

  useEffect(() => {
    setDuplicateConfirmed(false);
  }, [amountStr, recipientName, recipientPhone, referenceNumber, txDateCairo]);

  const outgoingLimitExceeded = isSplitActive
    ? Boolean(
        (splitLeg1LimitPreview && (splitLeg1LimitPreview.exceedsDaily || splitLeg1LimitPreview.exceedsMonthly)) ||
          (splitLeg2LimitPreview && (splitLeg2LimitPreview.exceedsDaily || splitLeg2LimitPreview.exceedsMonthly))
      )
    : Boolean(limitPreview && (limitPreview.exceedsDaily || limitPreview.exceedsMonthly));
  const outgoingHasRisk = outgoingLimitExceeded || exceedsNetAfterProfit || exceedsProfit;
  useEffect(() => {
    setOutgoingRiskConfirmed(false);
  }, [amountStr, bankFeeStr, bankFeeSource, channel, walletId, limitWalletNumber, txDateCairo, splitEnabled, splitSecondaryKey, splitSecondaryWalletId]);

  const handleQuickSaveRecipient = async () => {
    const cleanName = recipientName.trim();
    if (!cleanName) {
      setError('أدخل اسم المستلم أولاً لحفظه كعميل متكرر');
      return;
    }
    setSavingClient(true);
    setError(null);
    try {
      await api.createRecipient({
        name: cleanName,
        phone: recipientPhone.trim(),
        preferredChannel: channel,
        notes: '',
        role: 'recipient',
      });
      setSavedClientSuccess(true);
      onRecipientsUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ المستلم');
    } finally {
      setSavingClient(false);
    }
  };

  const canSaveRecipientClient =
    userHasPermission(user, 'op.outgoing.create') || userHasPermission(user, 'op.recipient.manage');

  const goToReview = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!Number.isInteger(amountPiasters) || amountPiasters <= 0) {
      setError('يرجى إدخال مبلغ تحويل صحيح أكبر من صفر');
      return;
    }
    if (!Number.isInteger(bankFeePiasters) || bankFeePiasters < 0) {
      setError('يرجى إدخال عمولة بنك صحيحة (رقم أكبر من أو يساوي صفر)');
      return;
    }
    if (!recipientName.trim()) {
      setError('اسم المستلم مطلوب');
      return;
    }
    if (!walletId) {
      setError('يرجى اختيار الحساب المصدر للتحويل');
      return;
    }
    if (!isSplitActive) {
      if (totalWalletDeduction > availablePiasters) {
        setError(
          validBankFee > 0
            ? `المبلغ لا يكفي لتنفيذ هذا التحويل. المتوفر في "${selectedWallet?.name}": ${formatPiasters(availablePiasters)} · المطلوب (شامل عمولة البنك): ${formatPiasters(totalWalletDeduction)} · يجب ألا يتجاوز المبلغ المحول: ${formatPiasters(maxAllowedAmountPiasters)}.`
            : `المبلغ لا يكفي لتنفيذ هذا التحويل. المتوفر في "${selectedWallet?.name}": ${formatPiasters(availablePiasters)} · يجب ألا يتجاوز المبلغ المحول: ${formatPiasters(maxAllowedAmountPiasters)}.`
        );
        return;
      }
      if (
        exceedsLimitWalletNumber &&
        selectedLimitNumberRemainingPiasters !== null &&
        limitNumberMaxAllowedPiasters !== null
      ) {
        setError(
          `النتيجة: لا — لا يجوز لأنك تجاوزت المبلغ المتبقي داخل هذه المحفظة (${effectiveLimitWalletNumber}). المتبقي: ${formatPiasters(selectedLimitNumberRemainingPiasters)} · المطلوب خصمه: ${formatPiasters(limitNumberDeductionPiasters)} · يجب ألا يتجاوز المبلغ المحول: ${formatPiasters(limitNumberMaxAllowedPiasters)}.`
        );
        return;
      }
    } else if (!isSplitValid || !selectedSplitCandidate) {
      if (!splitSecondaryNumberOk && selectedSplitCandidate) {
        setError(
          `رصيد المحفظة التعويضية (${selectedSplitCandidate.walletNumberDisplay}) غير كافٍ لتغطية العجز (${formatPiasters(splitPart2Amount)}) — المتبقي داخلها: ${formatPiasters(selectedSplitCandidate.remainingPiasters)}.`
        );
      } else if (!splitAccountsOk) {
        setError(
          splitSameAccount
            ? `إجمالي المبلغ المطلوب خصمه من الحساب "${selectedWallet?.name}" (${formatPiasters(totalWalletDeduction)}) يتجاوز الرصيد المتاح (${formatPiasters(availablePiasters)}).`
            : splitSecondaryPrimaryShortage > 0
            ? `رصيد الحساب الأساسي "${selectedWallet?.name}" (${formatPiasters(availablePiasters)}) لا يكفي للجزء الأول (${formatPiasters(splitLeg1TotalDeduction)}).`
            : `رصيد الحساب التعويضي "${secondaryAccountWallet?.name}" (${formatPiasters(secondaryAccountWallet?.bookBalancePiasters ?? 0)}) لا يكفي لتعويض العجز (${formatPiasters(splitPart2Amount)}).`
        );
      } else {
        setError('يرجى مراجعة بيانات تقسيم المبلغ بين المحفظتين قبل المتابعة.');
      }
      return;
    }
    if (duplicateMatches.length > 0 && !duplicateConfirmed) {
      setError('تم رصد عملية مشابهة في نفس اليوم — يرجى تأكيد أنها عملية جديدة قبل المتابعة.');
      return;
    }
    setStep('review');
  };

  const handleConfirm = async (approveImmediately: boolean) => {
    setError(null);
    setSubmitting(true);
    try {
      if (!isSplitActive || !selectedSplitCandidate) {
        await api.createOutgoing({
          idempotencyKey,
          amountPiasters,
          bankFeePiasters: validBankFee,
          bankFeeSource,
          txDateCairo: txDateCairo.trim() || undefined,
          recipientName: recipientName.trim(),
          recipientPhone: recipientPhone.trim(),
          channel,
          walletId,
          limitWalletNumber: cleanWalletNumberInput(limitWalletNumber),
          referenceNumber,
          attachmentData,
          notes,
          approveImmediately,
        });
        onCreated();
        onClose();
        return;
      }

      const trimmedNotes = notes.trim();
      const leg1Note = [
        trimmedNotes,
        `[مقسم 1/2 من إجمالي ${formatPiasters(validAmount)} — تعويض ${formatPiasters(splitPart2Amount)} من ${selectedSplitCandidate.walletNumberDisplay}]`,
      ]
        .filter(Boolean)
        .join(' | ');
      const leg2Note = [
        trimmedNotes,
        `[مقسم 2/2 من إجمالي ${formatPiasters(validAmount)} — تعويض عجز ${effectiveLimitWalletNumber}]`,
      ]
        .filter(Boolean)
        .join(' | ');

      let leg1Code = splitLeg1SavedCode;
      if (!leg1Code) {
        const res1 = await api.createOutgoing({
          idempotencyKey: `${idempotencyKey}-p1`,
          amountPiasters: splitPart1Amount,
          bankFeePiasters: validBankFee,
          bankFeeSource,
          txDateCairo: txDateCairo.trim() || undefined,
          recipientName: recipientName.trim(),
          recipientPhone: recipientPhone.trim(),
          channel,
          walletId,
          limitWalletNumber: effectiveLimitWalletNumber,
          referenceNumber,
          attachmentData,
          notes: leg1Note,
          approveImmediately,
        });
        leg1Code = res1.transaction.txCode;
        setSplitLeg1SavedCode(leg1Code);
        onCreated();
      }

      try {
        await api.createOutgoing({
          idempotencyKey: `${idempotencyKey}-p2`,
          amountPiasters: splitPart2Amount,
          bankFeePiasters: 0,
          bankFeeSource: 'balance',
          txDateCairo: txDateCairo.trim() || undefined,
          recipientName: recipientName.trim(),
          recipientPhone: recipientPhone.trim(),
          channel: selectedSplitCandidate.channel,
          walletId: effectiveSplitWalletId,
          limitWalletNumber: selectedSplitCandidate.walletNumberDisplay,
          referenceNumber,
          attachmentData: null,
          notes: leg2Note,
          approveImmediately,
        });
      } catch (err2: any) {
        setError(
          `تم تسجيل الجزء الأول (${leg1Code}) بمبلغ ${formatPiasters(splitPart1Amount)} من (${effectiveLimitWalletNumber})، لكن تعذر تسجيل الجزء الثاني من (${selectedSplitCandidate.walletNumberDisplay}): ${err2?.message || 'خطأ غير متوقع'}. اضغط الزر مرة أخرى لإكمال الجزء الثاني فقط دون تكرار الأول.`
        );
        return;
      }

      onCreated();
      onClose();
    } catch (err: any) {
      setError(err.message || 'تعذر تسجيل التحويل الصادر');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 sticky top-0 bg-white z-10">
          <div>
            <h2 className="text-lg font-bold text-slate-900">تسجيل تحويل صادر جديد</h2>
            <p className="text-xs text-slate-500 mt-0.5">تُخصم قيمة التحويل وعمولة البنك فوراً من مبلغ الوارد الأساسي (الخزنة) دون المساس بالأرباح</p>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="إغلاق">
            <X className="w-5 h-5" />
          </button>
        </div>

        {step === 'form' ? (
          <form onSubmit={goToReview} className="p-6 space-y-5">
            {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">المبلغ المحول (جنيه مصري) *</label>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  placeholder="مثال: 10000"
                  className={`w-full px-3.5 py-2.5 text-sm font-mono-num border rounded-lg focus:outline-none focus:ring-2 ${
                    insufficient
                      ? 'border-rose-400 focus:ring-rose-500/20'
                      : 'border-slate-300 focus:ring-rose-600/20 focus:border-rose-600'
                  }`}
                />
                {insufficient && (
                  <p className="text-xs font-semibold text-rose-700 mt-1">
                    المبلغ لا يكفي · المتوفر: {formatPiasters(availablePiasters)} · يجب ألا يتجاوز:{' '}
                    {formatPiasters(maxAllowedAmountPiasters)}
                  </p>
                )}
                {exceedsNetAfterProfit && (
                  <p className="text-xs text-amber-700 mt-1.5 flex items-start gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      تنبيه:{' '}
                      {bankFeeSource === 'balance' && validBankFee > 0
                        ? 'إجمالي المخصوم من الرصيد الأساسي (المبلغ + عمولة البنك)'
                        : 'المبلغ المحول'}{' '}
                      يتجاوز الرصيد المتاح بعد الخصومات ({formatPiasters(netAfterProfitPiasters)}) وسيتم السحب من رصيد العمولة المستحقة.
                    </span>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">الحساب أو المحفظة المصدر *</label>
                <select
                  value={walletId}
                  onChange={(e) => handleOutgoingWalletChange(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {activeWallets.map((w) => {
                    const numBal = lookupActualRemainingForWallet(w, walletNumberBalMap);
                    const balText = numBal
                      ? formatPiasters(
                          canViewProfitTotals
                            ? numBal.netRemainingPiasters
                            : numBal.totalIncomingPiasters - numBal.totalOutgoingPiasters - numBal.totalOutgoingBankFeesFromBalancePiasters
                        )
                      : formatPiasters(w.netBalanceAfterProfitPiasters);
                    return (
                      <option key={w.id} value={w.id}>
                        {w.name}
                        {w.bankOrNetwork ? ` - ${w.bankOrNetwork}` : ''} — متبقي فعلي: {balText}
                      </option>
                    );
                  })}
                </select>
                {canViewProfitTotals && selectedWallet && (
                  <p className="text-xs text-slate-500 mt-1">
                    الرصيد المتاح بعد الخصومات:{' '}
                    <strong className={`font-mono-num ${netAfterProfitPiasters < 0 ? 'text-amber-700' : 'text-teal-700'}`}>
                      {formatPiasters(netAfterProfitPiasters)}
                    </strong>{' '}
                    (العمولة: <span className="font-mono-num">{formatPiasters(selectedWallet.totalProfitDuePiasters)}</span>
                    {prevBankFees !== 0 && (
                      <>
                        {' · '}خصم البنك: <span className="font-mono-num text-amber-700">{formatPiasters(prevBankFees)}</span>
                      </>
                    )}
                    )
                  </p>
                )}
              </div>

              {selectedWallet && validAmount > 0 && insufficient && !isSplitActive && (
                <div className="sm:col-span-2 rounded-xl border-2 border-rose-400 bg-rose-50 px-4 py-3 text-rose-950 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs leading-relaxed">
                      <div className="font-bold text-rose-900">المبلغ لا يكفي لتنفيذ هذه المهمة</div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-num">
                        <span>
                          المتوفر في «{selectedWallet.name}»:{' '}
                          <strong className="text-slate-900">{formatPiasters(availablePiasters)}</strong>
                        </span>
                        <span>
                          · المطلوب خصمه:{' '}
                          <strong className="text-rose-700">{formatPiasters(totalWalletDeduction)}</strong>
                          {validBankFee > 0 && ` (شامل عمولة ${formatPiasters(validBankFee)})`}
                        </span>
                        <span>
                          · العجز: <strong className="text-rose-700">{formatPiasters(shortagePiasters)}</strong>
                        </span>
                      </div>
                      <div className="font-bold text-rose-900">
                        يجب ألا يتجاوز المبلغ المحول:{' '}
                        <span className="font-mono-num underline">{formatPiasters(maxAllowedAmountPiasters)}</span>
                      </div>
                    </div>
                  </div>
                  {maxAllowedAmountPiasters > 0 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setAmountStr(
                            maxAllowedAmountPiasters % 100 === 0
                              ? String(maxAllowedAmountPiasters / 100)
                              : (maxAllowedAmountPiasters / 100).toFixed(2)
                          )
                        }
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                      >
                        تعديل إلى الحد الأقصى ({formatPiasters(maxAllowedAmountPiasters)})
                      </button>
                    </div>
                  )}
                </div>
              )}

              {selectedWallet && validAmount > 0 && isSplitActive && !splitSameAccount && splitAccountsOk && (
                <div className="sm:col-span-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-indigo-950 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold flex items-center gap-1.5">
                    <ArrowLeftRight className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                    سيُخصم المبلغ من حسابين بدون أي عجز
                  </span>
                  <span className="font-mono-num">
                    «{selectedWallet.name}»: <strong>{formatPiasters(splitLeg1TotalDeduction)}</strong> + «
                    {secondaryAccountWallet?.name}»: <strong>{formatPiasters(splitPart2Amount)}</strong>
                  </span>
                </div>
              )}

              {selectedWallet && validAmount > 0 && !insufficient && exceedsNetAfterProfit && (
                <div className="sm:col-span-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs leading-relaxed">
                      <div className="font-bold">تنبيه: المبلغ يتجاوز الرصيد المتاح بعد خصم الأرباح</div>
                      <div className="font-mono-num">
                        المتوفر دون المساس بالأرباح: <strong>{formatPiasters(netAfterProfitPiasters)}</strong> · يجب ألا
                        يتجاوز المبلغ المحول: <strong>{formatPiasters(maxAllowedWithoutProfitPiasters)}</strong>
                      </div>
                    </div>
                  </div>
                  {maxAllowedWithoutProfitPiasters > 0 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setAmountStr(
                            maxAllowedWithoutProfitPiasters % 100 === 0
                              ? String(maxAllowedWithoutProfitPiasters / 100)
                              : (maxAllowedWithoutProfitPiasters / 100).toFixed(2)
                          )
                        }
                        className="px-3 py-1.5 text-xs font-semibold text-amber-950 bg-amber-200 hover:bg-amber-300 rounded-lg cursor-pointer"
                      >
                        ضبط على المتاح دون الأرباح ({formatPiasters(maxAllowedWithoutProfitPiasters)})
                      </button>
                    </div>
                  )}
                </div>
              )}

              {selectedWallet && validAmount > 0 && !insufficient && !exceedsNetAfterProfit && (
                <div className="sm:col-span-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-emerald-900 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">الرصيد كافٍ لتنفيذ التحويل من «{selectedWallet.name}»</span>
                  <span className="font-mono-num">
                    المتوفر: <strong>{formatPiasters(availablePiasters)}</strong> · الحد الأقصى:{' '}
                    <strong>{formatPiasters(maxAllowedAmountPiasters)}</strong> · المتبقي بعد التحويل:{' '}
                    <strong>{formatPiasters(availablePiasters - totalWalletDeduction)}</strong>
                  </span>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label className="block text-sm font-medium text-slate-700">اسم المستلم *</label>
                  {canSaveRecipientClient && recipientName.trim() && (
                    <QuickSaveClientButton
                      onClick={handleQuickSaveRecipient}
                      saving={savingClient}
                      saved={savedClientSuccess}
                      label="حفظ كمستلم متكرر"
                    />
                  )}
                </div>
                <input
                  type="text"
                  required
                  value={recipientName}
                  onChange={(e) => {
                    setSavedClientSuccess(false);
                    setRecipientName(e.target.value);
                  }}
                  placeholder="اسم المستلم"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">رقم هاتف المستلم</label>
                <input
                  type="text"
                  value={recipientPhone}
                  onChange={(e) => {
                    setSavedClientSuccess(false);
                    setRecipientPhone(e.target.value);
                  }}
                  placeholder="01xxxxxxxxx"
                  className="w-full px-3.5 py-2.5 text-sm font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">وسيلة التحويل *</label>
                <select
                  value={channel}
                  onChange={(e) => handleOutgoingChannelChange(e.target.value as TransferChannel)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">تاريخ ووقت التحويل</label>
                <input
                  type="text"
                  value={txDateCairo}
                  onChange={(e) => setTxDateCairo(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-mono-num border border-slate-300 rounded-lg"
                />
              </div>

              <ReferenceWalletSelect
                value={referenceNumber}
                onChange={setReferenceNumber}
                options={referenceOptions}
                label="الرقم المرجعي (اختر محفظتك أو يدوي)"
              />

              {canUpload && (
                <ReceiptDropzone
                  attachmentData={attachmentData}
                  onChange={setAttachmentData}
                  onError={(msg) => setError(msg)}
                  readFile={readImageAsDataUrl}
                  label="صورة إيصال التحويل (اختيارية)"
                />
              )}
              <div className="sm:col-span-2 space-y-2">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    رقم المحفظة المرسِل منها (لحساب الحدود)
                    {isLimitChannel(channel) ? (
                      <span className="text-xs font-normal text-slate-500 mr-1.5">
                        — {CHANNEL_LIMIT_RULES[channel].shortLabel}
                      </span>
                    ) : (
                      <span className="text-xs font-normal text-slate-500 mr-1.5">— اختياري</span>
                    )}
                  </label>
                  {presetNumbersForChannel.length > 0 ? (
                    <div className="space-y-2">
                      <select
                        dir="rtl"
                        value={
                          useCustomWalletNumber
                            ? '__custom__'
                            : presetNumbersForChannel.includes(cleanWalletNumberInput(limitWalletNumber))
                            ? cleanWalletNumberInput(limitWalletNumber)
                            : presetNumbersForChannel[0]
                        }
                        onChange={(e) => {
                          walletNumberTouchedRef.current = true;
                          const val = e.target.value;
                          if (val === '__custom__') {
                            setUseCustomWalletNumber(true);
                            setLimitWalletNumber('');
                          } else {
                            setUseCustomWalletNumber(false);
                            setLimitWalletNumber(val);
                          }
                        }}
                        className="w-full px-3.5 py-2.5 text-sm font-mono-num text-right border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
                      >
                        {presetNumbersForChannel.map((num) => {
                          const numEntry = isLimitChannel(channel)
                            ? walletNumberBalMap.get(makeWalletGroupKey(channel, normalizeWalletNumberKey(num)))
                            : undefined;
                          const numRem = numEntry ? getNumberRemainingPiasters(numEntry) : null;
                          return (
                            <option key={num} value={num}>
                              {numRem !== null ? `${num} — المتبقي: ${formatPiasters(numRem)}` : num}
                            </option>
                          );
                        })}
                        <option value="__custom__">رقم آخر (إدخال يدوي)</option>
                      </select>
                      {useCustomWalletNumber && (
                        <input
                          type="text"
                          maxLength={64}
                          dir="ltr"
                          value={limitWalletNumber}
                          onChange={(e) => {
                            walletNumberTouchedRef.current = true;
                            setLimitWalletNumber(e.target.value);
                          }}
                          placeholder={
                            channel === 'vodafone_cash'
                              ? 'مثال: 01012345678'
                              : 'مثال: name@instapay أو 010xxxxxxxx'
                          }
                          className="w-full px-3.5 py-2.5 text-sm font-mono-num text-right border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
                        />
                      )}
                    </div>
                  ) : (
                    <>
                      <input
                        type="text"
                        maxLength={64}
                        list="outgoing-limit-wallet-suggestions"
                        dir="ltr"
                        value={limitWalletNumber}
                        onChange={(e) => {
                          walletNumberTouchedRef.current = true;
                          setLimitWalletNumber(e.target.value);
                        }}
                        placeholder="يُستخدم لحدود فودافون كاش وإنستاباي"
                        className="w-full px-3.5 py-2.5 text-sm font-mono-num text-right border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-600/20 focus:border-rose-600"
                      />
                      {walletSuggestions.length > 0 && (
                        <datalist id="outgoing-limit-wallet-suggestions">
                          {walletSuggestions.map((s) => (
                            <option key={`${s.channel}-${s.normalized}`} value={s.number}>
                              {s.label}
                            </option>
                          ))}
                        </datalist>
                      )}
                    </>
                  )}
                </div>
                {isLimitChannel(channel) && effectiveLimitWalletNumber && selectedLimitNumberRemainingPiasters !== null && (
                  exceedsLimitWalletNumber ? (
                    <div
                      className={`rounded-xl border-2 px-4 py-3 space-y-3 ${
                        isSplitActive && isSplitValid
                          ? 'border-indigo-400 bg-indigo-50/70 text-indigo-950'
                          : 'border-rose-400 bg-rose-50 text-rose-950'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        {isSplitActive && isSplitValid ? (
                          <ArrowLeftRight className="w-4 h-4 text-indigo-700 shrink-0 mt-0.5" />
                        ) : (
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-1 text-xs leading-relaxed">
                          <div className={`font-bold ${isSplitActive && isSplitValid ? 'text-indigo-950' : 'text-rose-900'}`}>
                            {isSplitActive && isSplitValid
                              ? 'تم تفعيل تقسيم المبلغ وتعويض العجز من محفظة أخرى (بدون عجز)'
                              : 'النتيجة: لا — لا يجوز لأنك تجاوزت المبلغ المتبقي داخل هذه المحفظة'}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-num">
                            <span>
                              المحفظة:{' '}
                              <strong dir="ltr" className="inline-block text-slate-900">
                                {effectiveLimitWalletNumber}
                              </strong>
                            </span>
                            <span>
                              · المتبقي داخلها:{' '}
                              <strong className="text-slate-900">
                                {formatPiasters(selectedLimitNumberRemainingPiasters)}
                              </strong>
                            </span>
                            <span>
                              · المطلوب خصمه:{' '}
                              <strong className={isSplitActive && isSplitValid ? 'text-indigo-900' : 'text-rose-700'}>
                                {formatPiasters(limitNumberDeductionPiasters)}
                              </strong>
                              {bankFeeSource === 'balance' &&
                                validBankFee > 0 &&
                                ` (شامل عمولة ${formatPiasters(validBankFee)})`}
                            </span>
                            <span>
                              · العجز:{' '}
                              <strong className={isSplitActive && isSplitValid ? 'text-indigo-700' : 'text-rose-700'}>
                                {formatPiasters(limitNumberShortagePiasters)}
                              </strong>
                            </span>
                          </div>
                          {!isSplitActive && limitNumberMaxAllowedPiasters !== null && (
                            <div className="font-bold text-rose-900">
                              يجب ألا يتجاوز المبلغ المحول:{' '}
                              <span className="font-mono-num underline">
                                {formatPiasters(limitNumberMaxAllowedPiasters)}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      {!isSplitActive && (
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {canOfferSplit && (
                            <button
                              type="button"
                              onClick={() => {
                                const best = splitSecondaryCandidates[0];
                                setSplitEnabled(true);
                                if (best) {
                                  setSplitSecondaryKey(best.key);
                                  setSplitSecondaryWalletId(best.linkedWalletId);
                                }
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
                            >
                              <ArrowLeftRight className="w-3.5 h-3.5" />
                              تعويض العجز ({formatPiasters(splitPart2Amount)}) من محفظة أخرى
                            </button>
                          )}
                          {limitNumberMaxAllowedPiasters !== null && limitNumberMaxAllowedPiasters > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setAmountStr(
                                  limitNumberMaxAllowedPiasters % 100 === 0
                                    ? String(limitNumberMaxAllowedPiasters / 100)
                                    : (limitNumberMaxAllowedPiasters / 100).toFixed(2)
                                )
                              }
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
                            >
                              تعديل إلى المتبقي داخل المحفظة ({formatPiasters(limitNumberMaxAllowedPiasters)})
                            </button>
                          )}
                        </div>
                      )}

                      {isSplitActive && selectedSplitCandidate && (
                        <div className="bg-white border border-indigo-200 rounded-lg p-3 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-900">
                              اختر المحفظة التي سيتقاسم منها العجز ({formatPiasters(splitPart2Amount)})
                            </span>
                            <button
                              type="button"
                              onClick={() => setSplitEnabled(false)}
                              className="text-[11px] font-semibold text-slate-500 hover:text-rose-700 cursor-pointer"
                            >
                              إلغاء التقسيم
                            </button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                المحفظة التعويضية (الجزء الثاني)
                              </label>
                              <select
                                dir="rtl"
                                value={selectedSplitCandidate.key}
                                onChange={(e) => {
                                  const picked = splitSecondaryCandidates.find((c) => c.key === e.target.value);
                                  setSplitSecondaryKey(e.target.value);
                                  if (picked) {
                                    setSplitSecondaryWalletId(picked.linkedWalletId);
                                  }
                                }}
                                className="w-full px-3 py-2 text-xs font-mono-num text-right border border-slate-300 rounded-lg bg-white"
                              >
                                {splitSecondaryCandidates.map((c) => (
                                  <option key={c.key} value={c.key}>
                                    {c.walletNumberDisplay} ({CHANNEL_LABELS[c.channel]}) — المتبقي:{' '}
                                    {formatPiasters(c.remainingPiasters)}
                                    {c.canCoverFullShortage ? '' : ' (غير كافٍ)'}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                                الحساب المصدر للجزء الثاني
                              </label>
                              <select
                                value={effectiveSplitWalletId}
                                onChange={(e) => setSplitSecondaryWalletId(Number(e.target.value))}
                                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                              >
                                {activeWallets.map((w) => (
                                  <option key={w.id} value={w.id}>
                                    {w.name} — متاح: {formatPiasters(w.bookBalancePiasters)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 space-y-0.5">
                              <div className="text-[11px] text-slate-500">الجزء 1 — المحفظة الأساسية</div>
                              <div className="font-bold font-mono-num text-slate-900">
                                <span dir="ltr" className="inline-block">{effectiveLimitWalletNumber}</span>
                                {' · '}
                                {formatPiasters(splitPart1Amount)}
                              </div>
                              <div className="text-[11px] text-slate-600 font-mono-num">
                                المتبقي بعدها:{' '}
                                <strong>
                                  {formatPiasters(
                                    selectedLimitNumberRemainingPiasters -
                                      (splitPart1Amount + (bankFeeSource === 'balance' ? validBankFee : 0))
                                  )}
                                </strong>
                                {validBankFee > 0 && ` (تشمل عمولة ${formatPiasters(validBankFee)})`}
                              </div>
                            </div>

                            <div
                              className={`rounded-lg border px-3 py-2 space-y-0.5 ${
                                splitSecondaryNumberOk
                                  ? 'border-emerald-200 bg-emerald-50/70'
                                  : 'border-rose-300 bg-rose-50'
                              }`}
                            >
                              <div className="text-[11px] text-slate-600">الجزء 2 — المحفظة التعويضية</div>
                              <div className="font-bold font-mono-num text-slate-900">
                                <span dir="ltr" className="inline-block">
                                  {selectedSplitCandidate.walletNumberDisplay}
                                </span>
                                {' · '}
                                {formatPiasters(splitPart2Amount)}
                              </div>
                              <div
                                className={`text-[11px] font-mono-num ${
                                  splitSecondaryNumberOk ? 'text-emerald-800' : 'text-rose-700 font-semibold'
                                }`}
                              >
                                {splitSecondaryNumberOk
                                  ? `المتبقي بعدها: ${formatPiasters(
                                      selectedSplitCandidate.remainingPiasters - splitPart2Amount
                                    )}`
                                  : `غير كافٍ — المتبقي: ${formatPiasters(selectedSplitCandidate.remainingPiasters)}`}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
                            <span className="font-semibold text-slate-700">
                              إجمالي العمليتين:{' '}
                              <strong className="font-mono-num text-slate-900">
                                {formatPiasters(splitPart1Amount + splitPart2Amount)}
                              </strong>
                            </span>
                            {isSplitValid ? (
                              <span className="font-bold text-emerald-700">
                                النتيجة: مسموح — تم تعويض العجز بالكامل بدون أي خلل
                              </span>
                            ) : (
                              <span className="font-bold text-rose-700">
                                {!splitSecondaryNumberOk
                                  ? 'النتيجة: لا — المحفظة التعويضية لا تكفي لتغطية العجز'
                                  : splitSameAccount
                                  ? `النتيجة: لا — رصيد الحساب "${selectedWallet?.name}" لا يكفي للإجمالي (${formatPiasters(totalWalletDeduction)})`
                                  : splitSecondaryPrimaryShortage > 0
                                  ? `النتيجة: لا — رصيد الحساب "${selectedWallet?.name}" لا يكفي للجزء الأول`
                                  : `النتيجة: لا — رصيد الحساب "${secondaryAccountWallet?.name}" لا يكفي للجزء الثاني`}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : validAmount > 0 ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-900 text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold">
                        النتيجة: مسموح — المبلغ داخل حصيلة المحفظة{' '}
                        <span dir="ltr" className="font-mono-num inline-block">
                          {effectiveLimitWalletNumber}
                        </span>
                      </span>
                      <span className="font-mono-num">
                        المتبقي داخلها الآن:{' '}
                        <strong>{formatPiasters(selectedLimitNumberRemainingPiasters)}</strong> · بعد التحويل:{' '}
                        <strong>
                          {formatPiasters(selectedLimitNumberRemainingPiasters - limitNumberDeductionPiasters)}
                        </strong>
                      </span>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-3.5 py-2.5 text-teal-900 text-xs flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        المتبقي داخل المحفظة{' '}
                        <span dir="ltr" className="font-mono-num inline-block">
                          {effectiveLimitWalletNumber}
                        </span>
                      </span>
                      <strong className="font-mono-num text-sm">
                        {formatPiasters(selectedLimitNumberRemainingPiasters)}
                      </strong>
                    </div>
                  )
                )}
                <LimitImpactStrip
                  channel={channel}
                  direction="send"
                  preview={isSplitActive ? splitLeg1LimitPreview : limitPreview}
                  hasWalletNumber={Boolean(effectiveLimitWalletNumber)}
                  canViewHistory={canViewOutgoingHistory}
                />
                {isSplitActive && selectedSplitCandidate && (
                  <LimitImpactStrip
                    channel={selectedSplitCandidate.channel}
                    direction="send"
                    preview={splitLeg2LimitPreview}
                    hasWalletNumber={Boolean(selectedSplitCandidate.walletNumberDisplay)}
                    canViewHistory={canViewOutgoingHistory}
                  />
                )}
                <AlternativeSuggestionCard
                  suggestion={alternativeSuggestion}
                  direction="send"
                  onSelect={(alt) => {
                    walletNumberTouchedRef.current = true;
                    const picked = cleanWalletNumberInput(alt.walletNumberDisplay);
                    setUseCustomWalletNumber(
                      presetNumbersForChannel.length > 0 && !presetNumbersForChannel.includes(picked)
                    );
                    setLimitWalletNumber(picked);
                    if (alt.walletId) setWalletId(alt.walletId);
                  }}
                />
              </div>
            </div>

            <DuplicateWarningBanner
              matches={duplicateMatches}
              confirmed={duplicateConfirmed}
              onConfirmChange={setDuplicateConfirmed}
            />

            {/* Bank Fee Section & Live Balance Breakdown */}
            <div className="border border-amber-200 bg-amber-50/40 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">قسم البنك — عمولة البنك</h3>
                <span className={`text-[11px] font-medium ${bankFeeSource === 'profit' ? 'text-indigo-800' : 'text-amber-800'}`}>
                  {bankFeeSource === 'profit'
                    ? 'تُخصم من الربح المستحق دون المساس بمبلغ الوارد الأساسي'
                    : 'تُخصم فوراً من مبلغ الوارد الأساسي (الخزنة) دون المساس بالربح'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    عمولة البنك (جنيه مصري — رقم فقط، اختياري)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={bankFeeStr}
                    onChange={(e) => {
                      const normalized = e.target.value
                        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                        .replace(/[,٫]/g, '.')
                        .replace(/[^0-9.]/g, '')
                        .replace(/(\..*)\./g, '$1');
                      setBankFeeStr(normalized);
                    }}
                    placeholder="0"
                    dir="ltr"
                    className="w-full px-3.5 py-2 text-sm font-mono-num text-right bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">خصم عمولة البنك من:</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setBankFeeSource('balance')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        bankFeeSource === 'balance'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {BANK_FEE_SOURCE_LABELS.balance}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBankFeeSource('profit')}
                      className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        bankFeeSource === 'profit'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {BANK_FEE_SOURCE_LABELS.profit}
                    </button>
                  </div>
                </div>
              </div>

              <div className={`grid grid-cols-1 ${canViewProfitTotals ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-2.5 text-xs`}>
                <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
                  <div className="text-slate-500">قيمة الرصيد (قبل الخصومات)</div>
                  <div className="text-sm font-bold font-mono-num text-slate-900 mt-0.5">
                    {formatPiasters(grossBalanceBeforeDeductions)}
                  </div>
                </div>
                <div className="bg-white border border-amber-200/80 rounded-lg px-3 py-2">
                  <div className="text-slate-500">خصومات البنك</div>
                  <div className="text-sm font-bold font-mono-num text-amber-700 mt-0.5">
                    {formatPiasters(prevBankFees + validBankFee)}
                  </div>
                  {(prevBankFees !== 0 || validBankFee > 0) && (
                    <div className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                      {canViewProfitTotals && (prevBankFeesFromProfit !== 0 || (bankFeeSource === 'profit' && validBankFee > 0))
                        ? `من الرصيد: ${formatPiasters(prevBankFeesFromBalance + (bankFeeSource === 'balance' ? validBankFee : 0))} · من الربح: ${formatPiasters(prevBankFeesFromProfit + (bankFeeSource === 'profit' ? validBankFee : 0))}`
                        : `سابقة: ${formatPiasters(prevBankFees)} + حالية: ${formatPiasters(validBankFee)}`}
                    </div>
                  )}
                </div>
                {canViewProfitTotals && (
                  <div className="bg-white border border-indigo-200/80 rounded-lg px-3 py-2">
                    <div className="text-slate-500">خصومات العمولة (الربح المتبقي)</div>
                    <div className="text-sm font-bold font-mono-num text-indigo-700 mt-0.5">
                      {formatPiasters(commissionAfterPiasters)}
                    </div>
                    {bankFeeSource === 'profit' && validBankFee > 0 && (
                      <div className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                        قبل: {formatPiasters(commissionPiasters)} ({`-${formatPiasters(validBankFee)}`})
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
                  <div className="text-slate-500">المبلغ المحول</div>
                  <div className="text-sm font-bold font-mono-num text-rose-700 mt-0.5">
                    {formatPiasters(validAmount)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg px-3 py-2">
                  <div className="text-slate-500">عمولة البنك (هذه العملية)</div>
                  <div className="text-sm font-bold font-mono-num text-amber-700 mt-0.5">
                    {formatPiasters(validBankFee)}
                  </div>
                  <div className={`text-[11px] mt-0.5 font-medium ${bankFeeSource === 'profit' ? 'text-indigo-700' : 'text-slate-500'}`}>
                    من {BANK_FEE_SOURCE_LABELS[bankFeeSource]}
                  </div>
                </div>
                <div className="bg-white border border-rose-200 rounded-lg px-3 py-2">
                  <div className="text-slate-500">المخصوم من الرصيد الأساسي</div>
                  <div className="text-sm font-bold font-mono-num text-slate-900 mt-0.5">
                    {formatPiasters(mainBalanceDeduction)}
                  </div>
                  {bankFeeSource === 'profit' && validBankFee > 0 && (
                    <div className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                      إجمالي السحب من المحفظة: {formatPiasters(totalWalletDeduction)}
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600">
                  {canViewProfitTotals ? 'الرصيد المتاح بعد الخصومات قبل التحويل:' : 'الرصيد المتاح قبل التحويل:'}{' '}
                  <strong className="font-mono-num text-slate-900">
                    {formatPiasters(canViewProfitTotals ? netAfterProfitPiasters : availablePiasters)}
                  </strong>
                </span>
                <span className="text-slate-600">
                  ← {canViewProfitTotals ? 'بعد التحويل:' : 'الرصيد بعد التحويل:'}{' '}
                  <strong
                    className={`font-mono-num text-sm ${
                      insufficient
                        ? 'text-rose-700'
                        : canViewProfitTotals && afterMainBalancePiasters < 0
                        ? 'text-amber-700'
                        : canViewProfitTotals
                        ? 'text-teal-700'
                        : 'text-slate-900'
                    }`}
                  >
                    {formatPiasters(afterMainBalancePiasters)}
                  </strong>
                </span>
              </div>

              {outgoingProfitPreview && validAmount > 0 && (
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-emerald-900">معاينة الربح لهذا الصادر</span>
                    <span className="text-[11px] font-medium text-emerald-800">
                      مبني على نسبة الوارد المعتمدة ({outgoingProfitPreview.rateLabel})
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="bg-white border border-emerald-200/80 rounded-lg px-2.5 py-2">
                      <div className="text-slate-500 text-[11px]">نسبة الربح (من الوارد)</div>
                      <div className="text-sm font-bold font-mono-num text-emerald-700 mt-0.5">
                        {outgoingProfitPreview.rateLabel}
                      </div>
                    </div>
                    <div className="bg-white border border-emerald-200/80 rounded-lg px-2.5 py-2">
                      <div className="text-slate-500 text-[11px]">الربح المتوقع لهذا المبلغ</div>
                      <div className="text-sm font-bold font-mono-num text-slate-900 mt-0.5">
                        {formatPiasters(outgoingProfitPreview.expectedProfitPiasters)}
                      </div>
                    </div>
                    <div className="bg-white border border-emerald-200/80 rounded-lg px-2.5 py-2">
                      <div className="text-slate-500 text-[11px]">عمولة البنك المخصومة من الربح</div>
                      <div className="text-sm font-bold font-mono-num text-amber-700 mt-0.5">
                        {formatPiasters(outgoingProfitPreview.feeFromProfitPiasters)}
                      </div>
                      {bankFeeSource === 'balance' && validBankFee > 0 && (
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          مخصومة من الرصيد الأساسي — لا تخفض الربح
                        </div>
                      )}
                    </div>
                    <div className="bg-white border border-emerald-300 rounded-lg px-2.5 py-2">
                      <div className="text-slate-500 text-[11px]">صافي الربح بعد العمولات</div>
                      <div
                        className={`text-sm font-bold font-mono-num mt-0.5 ${
                          outgoingProfitPreview.netProfitAfterFeePiasters < 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatPiasters(outgoingProfitPreview.netProfitAfterFeePiasters)}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {canViewProfitTotals && bankFeeSource === 'profit' && (
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-indigo-900">
                    إجمالي الربح المستحق قبل/بعد:
                  </span>
                  <span className="font-mono-num text-indigo-950">
                    {formatPiasters(totalWorkspaceProfit)} ←{' '}
                    <strong className={totalWorkspaceProfit - validBankFee < 0 ? 'text-rose-700' : 'text-indigo-700'}>
                      {formatPiasters(totalWorkspaceProfit - validBankFee)}
                    </strong>
                  </span>
                </div>
              )}

              {exceedsProfit && (
                <div className="p-2.5 rounded-lg bg-amber-100/70 border border-amber-300 text-amber-900 text-xs flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    تنبيه: عمولة البنك ({formatPiasters(validBankFee)}) تتجاوز إجمالي الربح المستحق حالياً ({formatPiasters(totalWorkspaceProfit)})، وسيظهر صافي الربح بالسالب مؤقتاً (يمكنك المتابعة بحرية).
                  </span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">ملاحظات</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
              <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
                إلغاء
              </button>
              <button
                type="submit"
                disabled={isSplitActive ? !isSplitValid : insufficient || exceedsLimitWalletNumber}
                className="px-5 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 rounded-lg cursor-pointer"
              >
                {isSplitActive ? 'مراجعة التحويل المقسم (عمليتان)' : 'مراجعة التحويل قبل الاعتماد'}
              </button>
            </div>
          </form>
        ) : (
          <div className="p-6 space-y-5">
            {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3 text-sm">
              <h3 className="font-bold text-slate-900">
                {isSplitActive ? 'مراجعة التحويل الصادر المقسم (عمليتان)' : 'مراجعة التحويل الصادر'}
              </h3>
              {isSplitActive && selectedSplitCandidate && selectedLimitNumberRemainingPiasters !== null && (
                <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-3 space-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-indigo-950">
                    <ArrowLeftRight className="w-4 h-4 text-indigo-700 shrink-0" />
                    سيتم تسجيل عمليتي صادر مترابطتين لخصم المبلغ بالكامل بدون أي عجز
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="bg-white border border-indigo-200/80 rounded-lg p-2.5 space-y-1">
                      <div className="font-bold text-slate-900">العملية 1 — المحفظة الأساسية</div>
                      <div className="text-slate-600">
                        المحفظة: <strong dir="ltr" className="font-mono-num inline-block text-slate-900">{effectiveLimitWalletNumber}</strong> ({CHANNEL_LABELS[channel]})
                      </div>
                      <div className="text-slate-600">
                        الحساب: <strong className="text-slate-900">{selectedWallet?.name}</strong>
                      </div>
                      <div className="font-mono-num text-rose-700 font-bold text-sm">
                        {formatPiasters(splitPart1Amount)}
                        {validBankFee > 0 && ` (+ عمولة ${formatPiasters(validBankFee)})`}
                      </div>
                      <div className="text-[11px] font-mono-num text-slate-500">
                        المتبقي داخلها: {formatPiasters(selectedLimitNumberRemainingPiasters)} ←{' '}
                        {formatPiasters(
                          selectedLimitNumberRemainingPiasters -
                            (splitPart1Amount + (bankFeeSource === 'balance' ? validBankFee : 0))
                        )}
                      </div>
                    </div>

                    <div className="bg-white border border-emerald-200 rounded-lg p-2.5 space-y-1">
                      <div className="font-bold text-emerald-900">العملية 2 — المحفظة التعويضية</div>
                      <div className="text-slate-600">
                        المحفظة: <strong dir="ltr" className="font-mono-num inline-block text-slate-900">{selectedSplitCandidate.walletNumberDisplay}</strong> ({CHANNEL_LABELS[selectedSplitCandidate.channel]})
                      </div>
                      <div className="text-slate-600">
                        الحساب: <strong className="text-slate-900">{secondaryAccountWallet?.name}</strong>
                      </div>
                      <div className="font-mono-num text-emerald-700 font-bold text-sm">
                        {formatPiasters(splitPart2Amount)} (بدون عمولة إضافية)
                      </div>
                      <div className="text-[11px] font-mono-num text-slate-500">
                        المتبقي داخلها: {formatPiasters(selectedSplitCandidate.remainingPiasters)} ←{' '}
                        {formatPiasters(selectedSplitCandidate.remainingPiasters - splitPart2Amount)}
                      </div>
                    </div>
                  </div>
                  {splitLeg1SavedCode && (
                    <div className="rounded-lg bg-amber-100 border border-amber-300 px-3 py-2 text-amber-950 font-semibold">
                      تنبيه: تم تسجيل الجزء الأول بالفعل برقم ({splitLeg1SavedCode}) — عند الضغط الآن سيتم استكمال الجزء الثاني فقط.
                    </div>
                  )}
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <span className="text-slate-500 block text-xs">
                    {isSplitActive ? 'إجمالي المبلغ المحول' : 'المبلغ المحول'}
                  </span>
                  <span className="font-bold text-rose-700 font-mono-num text-base">{formatPiasters(amountPiasters)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">
                    عمولة البنك (من {BANK_FEE_SOURCE_LABELS[bankFeeSource]})
                  </span>
                  <span className="font-bold text-amber-700 font-mono-num text-base">{formatPiasters(validBankFee)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">المخصوم من الرصيد الأساسي</span>
                  <span className="font-bold text-slate-900 font-mono-num text-base">{formatPiasters(mainBalanceDeduction)}</span>
                  {bankFeeSource === 'profit' && validBankFee > 0 && (
                    <span className="block text-[11px] text-slate-500 font-mono-num">
                      سحب المحفظة: {formatPiasters(totalWalletDeduction)}
                    </span>
                  )}
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">المستلم</span>
                  <span className="font-semibold text-slate-900">{recipientName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">وسيلة التحويل</span>
                  <span className="font-medium text-slate-900">
                    {isSplitActive && selectedSplitCandidate && selectedSplitCandidate.channel !== channel
                      ? `${CHANNEL_LABELS[channel]} + ${CHANNEL_LABELS[selectedSplitCandidate.channel]}`
                      : CHANNEL_LABELS[channel]}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">رقم المحفظة (للحدود)</span>
                  <span dir="ltr" className="font-mono-num font-medium text-slate-900 inline-block">
                    {isSplitActive && selectedSplitCandidate
                      ? `${effectiveLimitWalletNumber} + ${selectedSplitCandidate.walletNumberDisplay}`
                      : cleanWalletNumberInput(limitWalletNumber) || effectiveLimitWalletNumber || 'غير محدد'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">
                    {canViewProfitTotals ? 'الرصيد المتاح بعد الخصومات (قبل)' : 'الرصيد المتاح (قبل التحويل)'}
                  </span>
                  <span className={`font-mono-num ${canViewProfitTotals ? 'text-teal-700' : 'text-slate-700'}`}>
                    {formatPiasters(canViewProfitTotals ? netAfterProfitPiasters : availablePiasters)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-xs">
                    {canViewProfitTotals ? 'الرصيد المتاح بعد الخصومات (بعد)' : 'الرصيد المتاح (بعد التحويل)'}
                  </span>
                  <span
                    className={`font-mono-num font-bold ${
                      canViewProfitTotals && afterMainBalancePiasters < 0
                        ? 'text-amber-700'
                        : canViewProfitTotals
                        ? 'text-teal-700'
                        : 'text-slate-900'
                    }`}
                  >
                    {formatPiasters(afterMainBalancePiasters)}
                  </span>
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  قيمة الرصيد (قبل الخصومات): <strong className="font-mono-num text-slate-900">{formatPiasters(grossBalanceBeforeDeductions)}</strong>
                </span>
                <span>
                  · إجمالي خصومات البنك: <strong className="font-mono-num text-amber-700">{formatPiasters(prevBankFees + validBankFee)}</strong>
                </span>
                {canViewProfitTotals && (
                  <span>
                    · خصومات العمولة: <strong className="font-mono-num text-indigo-700">{formatPiasters(commissionAfterPiasters)}</strong>
                  </span>
                )}
              </div>
              {outgoingProfitPreview && validAmount > 0 && (
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg px-3 py-2.5 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-emerald-900">
                      نسبة الربح (من الوارد):{' '}
                      <strong className="font-mono-num text-emerald-700">{outgoingProfitPreview.rateLabel}</strong>
                    </span>
                    <span className="text-emerald-900">
                      الربح المتوقع:{' '}
                      <strong className="font-mono-num">{formatPiasters(outgoingProfitPreview.expectedProfitPiasters)}</strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-emerald-200/70">
                    <span className="text-slate-700">
                      عمولة البنك المخصومة من الربح:{' '}
                      <strong className="font-mono-num text-amber-700">
                        {formatPiasters(outgoingProfitPreview.feeFromProfitPiasters)}
                      </strong>
                      {bankFeeSource === 'balance' && validBankFee > 0 && (
                        <span className="text-[11px] text-slate-500 mr-1">
                          (مخصومة من الرصيد الأساسي — لا تخفض الربح)
                        </span>
                      )}
                    </span>
                    <span className="text-emerald-900">
                      صافي الربح بعد العمولات:{' '}
                      <strong
                        className={`font-mono-num ${
                          outgoingProfitPreview.netProfitAfterFeePiasters < 0 ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {formatPiasters(outgoingProfitPreview.netProfitAfterFeePiasters)}
                      </strong>
                    </span>
                  </div>
                </div>
              )}
              {canViewProfitTotals && bankFeeSource === 'profit' && validBankFee > 0 && (
                <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg px-3 py-2 text-xs text-indigo-900 flex flex-wrap items-center justify-between gap-2">
                  <span>إجمالي الربح المستحق (قبل ← بعد):</span>
                  <strong className={`font-mono-num ${totalWorkspaceProfit - validBankFee < 0 ? 'text-rose-700' : 'text-indigo-700'}`}>
                    {formatPiasters(totalWorkspaceProfit)} ← {formatPiasters(totalWorkspaceProfit - validBankFee)}
                  </strong>
                </div>
              )}
              {exceedsNetAfterProfit && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                  تنبيه:{' '}
                  {bankFeeSource === 'balance' && validBankFee > 0
                    ? 'إجمالي المخصوم من الرصيد الأساسي (المبلغ + عمولة البنك)'
                    : 'المبلغ المحول'}{' '}
                  يتجاوز الرصيد المتاح بعد الخصومات ({formatPiasters(netAfterProfitPiasters)}) وسيتم السحب من رصيد العمولة المستحقة.
                </div>
              )}
              {exceedsProfit && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                  تنبيه: عمولة البنك ({formatPiasters(validBankFee)}) تتجاوز إجمالي الربح المستحق حالياً ({formatPiasters(totalWorkspaceProfit)})، وسيظهر صافي الربح بالسالب مؤقتاً.
                </div>
              )}
              <div className="text-xs text-slate-600 border-t border-slate-200 pt-2.5 space-y-1.5">
                <div>
                  {validBankFee > 0 && bankFeeSource === 'profit'
                    ? `تنبيه محاسبي: يُخصم المبلغ المحول (${formatPiasters(validAmount)}) من مبلغ الوارد الأساسي، بينما تُخصم عمولة البنك (${formatPiasters(validBankFee)}) من الربح المستحق (إجمالي السحب الفعلي من المحفظة ${formatPiasters(totalWalletDeduction)}).`
                    : validBankFee > 0
                    ? `تنبيه محاسبي: تُخصم قيمة التحويل (${formatPiasters(validAmount)}) وعمولة البنك (${formatPiasters(validBankFee)}) = ${formatPiasters(totalWalletDeduction)} فوراً من مبلغ الوارد الأساسي في الخزنة دون المساس بالأرباح أو التوفير.`
                    : 'تنبيه محاسبي: يُخصم هذا التحويل من مبلغ الوارد الأساسي في الخزنة ولا يؤثر على الأرباح أو التوفير.'}
                </div>
                <div className="text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                  تقسيم الأرباح للتوفير (33% ثريا · 33% نبيل · الباقي للربح) يتم تلقائياً فور اعتماد الوارد، ولا يُخصم مرة أخرى عند الصادر.
                </div>
              </div>
            </div>

            {outgoingHasRisk && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs leading-relaxed cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={outgoingRiskConfirmed}
                  onChange={(e) => setOutgoingRiskConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-rose-400 text-rose-600 focus:ring-rose-500"
                />
                <span>
                  <strong>تأكيد قبل التنفيذ:</strong>{' '}
                  {[
                    outgoingLimitExceeded
                      ? `التحويل سيتجاوز ${
                          limitPreview?.exceedsDaily && limitPreview?.exceedsMonthly
                            ? 'الحد اليومي والشهري'
                            : limitPreview?.exceedsDaily
                            ? 'الحد اليومي'
                            : 'الحد الشهري'
                        } لإرسال هذا الرقم`
                      : '',
                    exceedsNetAfterProfit ? 'المبلغ يتجاوز الرصيد المتاح بعد الخصومات' : '',
                    exceedsProfit ? 'عمولة البنك تتجاوز صافي الربح المستحق' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  . أؤكد رغبتي في المتابعة وتنفيذ التحويل.
                </span>
              </label>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={submitting || Boolean(splitLeg1SavedCode)}
                onClick={() => setStep('form')}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer disabled:opacity-40"
              >
                رجوع للتعديل
              </button>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={submitting || (outgoingHasRisk && !outgoingRiskConfirmed)}
                  onClick={() => handleConfirm(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  {splitLeg1SavedCode
                    ? 'إكمال الجزء الثاني كمعلق'
                    : isSplitActive
                    ? 'حفظ العمليتين كقيد معلق'
                    : 'حفظ كقيد معلق'}
                </button>
                {canApproveDirectly && (
                  <button
                    type="button"
                    disabled={submitting || (outgoingHasRisk && !outgoingRiskConfirmed)}
                    onClick={() => handleConfirm(true)}
                    className="px-5 py-2 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {submitting
                      ? 'جارٍ التنفيذ...'
                      : splitLeg1SavedCode
                      ? 'إكمال واعتماد الجزء الثاني'
                      : isSplitActive
                      ? 'اعتماد وتنفيذ التحويل المقسم (عمليتان)'
                      : 'اعتماد وتنفيذ التحويل'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/* ==================== COLLECT PROFIT MODAL ==================== */
interface CollectProfitModalProps {
  wallets: WalletRecord[];
  uncollectedProfitPiasters: number;
  onClose: () => void;
  onCollected: () => void;
}

export const CollectProfitModal: React.FC<CollectProfitModalProps> = ({ wallets, uncollectedProfitPiasters, onClose, onCollected }) => {
  const activeWallets = wallets.filter((w) => w.isActive);
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [amountStr, setAmountStr] = useState('');
  const [walletId, setWalletId] = useState<number>(activeWallets[0]?.id ?? 0);
  const [collectionMethod, setCollectionMethod] = useState('إنستاباي / تحويل مباشر');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [collectedAtCairo, setCollectedAtCairo] = useState(() => getCairoNow().cairoDisplay);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const availableUncollected = Math.max(0, uncollectedProfitPiasters);
  const noUncollectedAvailable = uncollectedProfitPiasters <= 0;
  const parsedAmount = parseEgpToPiasters(amountStr);
  const exceedsUncollected =
    Number.isInteger(parsedAmount) && parsedAmount > 0 && parsedAmount > availableUncollected;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (noUncollectedAvailable) {
      setError('لا يوجد رصيد ربح غير محصل متاح للسحب حالياً. لا يتم السحب من التوفير أو من أي رصيد آخر.');
      return;
    }
    const amountPiasters = parseEgpToPiasters(amountStr);
    if (!Number.isInteger(amountPiasters) || amountPiasters <= 0) {
      setError('يرجى إدخال مبلغ تحصيل صحيح أكبر من صفر');
      return;
    }
    if (amountPiasters > availableUncollected) {
      setError(
        `المبلغ المطلوب (${formatPiasters(amountPiasters)}) يتجاوز الرصيد غير المحصل المتاح (${formatPiasters(availableUncollected)}). لن تتم عملية السحب ولن يُخصم من التوفير أو أي رصيد آخر.`
      );
      return;
    }
    setSubmitting(true);
    try {
      await api.collectProfit({
        idempotencyKey,
        amountPiasters,
        walletId,
        collectionMethod,
        referenceNumber,
        notes,
        collectedAtCairo,
      });
      onCollected();
      onClose();
    } catch (err: any) {
      setError(err.message || 'تعذر تسجيل تحصيل الربح');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-bold text-slate-900">تسجيل تحصيل ربح فعلي</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              الربح غير المحصل المتاح للسحب:{' '}
              <span className={`font-mono-num font-semibold ${noUncollectedAvailable ? 'text-rose-700' : 'text-emerald-700'}`}>
                {formatPiasters(availableUncollected)}
              </span>
            </p>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="إغلاق">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}

          <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs leading-relaxed">
            السحب يتم فقط من <strong>الرصيد غير المحصل</strong> ولا يدخل في إجمالي الوارد. إذا تجاوز المبلغ هذا الرصيد فلن تتم عملية السحب ولن يُخصم من التوفير أو من أي رصيد آخر.
          </div>

          {noUncollectedAvailable && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-300 text-rose-900 text-xs font-medium leading-relaxed">
              لا يوجد رصيد ربح غير محصل متاح للسحب حالياً (0 ج.م). تم إيقاف السحب حتى لا يصبح الرصيد بالسالب.
            </div>
          )}

          {!noUncollectedAvailable && exceedsUncollected && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-300 text-rose-900 text-xs font-medium leading-relaxed">
              المبلغ المطلوب ({formatPiasters(parsedAmount)}) يتجاوز الرصيد غير المحصل المتاح ({formatPiasters(availableUncollected)}). لن تتم عملية السحب ولن يُخصم من التوفير أو أي مكان آخر.
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-sm font-medium text-slate-700">المبلغ المحصل (جنيه مصري) *</label>
              {!noUncollectedAvailable && (
                <button
                  type="button"
                  onClick={() =>
                    setAmountStr(
                      availableUncollected % 100 === 0
                        ? String(availableUncollected / 100)
                        : (availableUncollected / 100).toFixed(2)
                    )
                  }
                  className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 underline cursor-pointer"
                >
                  سحب كامل المتاح ({formatPiasters(availableUncollected)})
                </button>
              )}
            </div>
            <input
              type="text"
              inputMode="decimal"
              required
              disabled={noUncollectedAvailable}
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder="مثال: 600"
              className={`w-full px-3.5 py-2.5 text-sm font-mono-num border rounded-lg disabled:bg-slate-100 disabled:text-slate-400 ${
                exceedsUncollected ? 'border-rose-400 bg-rose-50/40' : 'border-slate-300'
              }`}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">الحساب / المحفظة المستقبلة للربح *</label>
            <select
              value={walletId}
              onChange={(e) => setWalletId(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {activeWallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">طريقة التحصيل</label>
              <input
                type="text"
                value={collectionMethod}
                onChange={(e) => setCollectionMethod(e.target.value)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1.5">الرقم المرجعي</label>
              <input
                type="text"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                className="w-full px-3.5 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">تاريخ ووقت التحصيل</label>
            <input
              type="text"
              value={collectedAtCairo}
              onChange={(e) => setCollectedAtCairo(e.target.value)}
              className="w-full px-3.5 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">ملاحظات</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
              إلغاء
            </button>
            <button
              type="submit"
              disabled={submitting || noUncollectedAvailable || exceedsUncollected}
              className="px-5 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting ? 'جارٍ التسجيل...' : 'حفظ تحصيل الربح'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ==================== INCOMING DETAIL MODAL ==================== */
interface IncomingDetailModalProps {
  tx: IncomingTransaction;
  allIncoming: IncomingTransaction[];
  wallets?: WalletRecord[];
  user: AuthUser;
  initialMode?: 'view' | 'editLimitWallet';
  onClose: () => void;
  onUpdated: () => void;
}

export const IncomingDetailModal: React.FC<IncomingDetailModalProps> = ({
  tx,
  allIncoming,
  wallets = [],
  user,
  initialMode = 'view',
  onClose,
  onUpdated,
}) => {
  const canApprove = tx.status === 'pending' && userHasPermission(user, 'op.incoming.approve');
  const canEditPending = tx.status === 'pending' && (user.isSuperAdmin || userHasPermission(user, 'op.incoming.edit_pending'));
  const canDeletePending =
    tx.status === 'pending' &&
    (user.isSuperAdmin || userHasPermission(user, 'op.incoming.edit_pending') || userHasPermission(user, 'op.incoming.approve'));
  const canSetProfit = userHasPermission(user, 'fin.profit.set');
  const canEditProfit = tx.entryKind === 'normal' && !tx.hasReversal && tx.status === 'approved' && userHasPermission(user, 'fin.profit.edit_method');
  const canEditLimitWallet =
    tx.entryKind === 'normal' &&
    !tx.hasReversal &&
    (userHasPermission(user, 'op.incoming.approve') ||
      userHasPermission(user, 'fin.tx.correct') ||
      (tx.status === 'pending' && userHasPermission(user, 'op.incoming.create')));
  const canDeleteApproved = user.isSuperAdmin && tx.status === 'approved' && !tx.hasReversal;
  const canReverse = tx.status === 'approved' && tx.entryKind === 'normal' && !tx.hasReversal && userHasPermission(user, 'fin.reversal.create');

  const [mode, setMode] = useState<'view' | 'reverse' | 'editProfit' | 'editLimitWallet' | 'editPending' | 'confirmDelete' | 'confirmDeleteApproved'>(
    initialMode === 'editLimitWallet' && canEditLimitWallet ? 'editLimitWallet' : 'view'
  );
  const [reason, setReason] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [profitMethod, setProfitMethod] = useState<ProfitMethod>(tx.profitMethod);
  const [percentStr, setPercentStr] = useState(
    tx.profitPercentThousandths !== null ? formatPercentFromThousandths(tx.profitPercentThousandths).replace('%', '') : '2.5'
  );
  const [fixedStr, setFixedStr] = useState(tx.profitFixedPiasters !== null ? String(tx.profitFixedPiasters / 100) : '');
  const [noProfitReason, setNoProfitReason] = useState(tx.noProfitReason || '');
  const [editWalletNumber, setEditWalletNumber] = useState(tx.limitWalletNumber || '');
  const [editChannel, setEditChannel] = useState<TransferChannel>(tx.channel);

  // Full edit pending state
  const [pAmountStr, setPAmountStr] = useState(() => String(tx.amountPiasters / 100));
  const [pDateCairo, setPDateCairo] = useState(tx.txDateCairo);
  const [pWalletId, setPWalletId] = useState<number>(tx.walletId);
  const [pChannel, setPChannel] = useState<TransferChannel>(tx.channel);
  const [pLimitWalletNumber, setPLimitWalletNumber] = useState(tx.limitWalletNumber || '');
  const [pSenderName, setPSenderName] = useState(tx.senderName || '');
  const [pSenderPhone, setPSenderPhone] = useState(tx.senderPhone || '');
  const [pRefNumber, setPRefNumber] = useState(tx.referenceNumber || '');
  const [pNotes, setPNotes] = useState(tx.notes || '');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingsStatus, setSavingsStatus] = useState<{
    loading: boolean;
    movements: Array<{ id: number; boxName: string; amountPiasters: number; movementDateCairo: string }>;
  }>({ loading: false, movements: [] });
  const [splitNotice, setSplitNotice] = useState<string | null>(null);

  const canDistributeSavings =
    tx.status === 'approved' &&
    tx.entryKind === 'normal' &&
    !tx.hasReversal &&
    tx.profitPiasters > 0 &&
    (user.isSuperAdmin ||
      userHasPermission(user, 'op.incoming.approve') ||
      userHasPermission(user, 'op.profit.collect') ||
      userHasPermission(user, 'fin.tx.correct'));

  useEffect(() => {
    if (tx.status !== 'approved' || tx.entryKind !== 'normal' || tx.hasReversal || tx.profitPiasters <= 0) return;
    let active = true;
    setSavingsStatus((s) => ({ ...s, loading: true }));
    api
      .getIncomingSavingsStatus(tx.id)
      .then((res) => {
        if (active) setSavingsStatus({ loading: false, movements: res.movements });
      })
      .catch(() => {
        if (active) setSavingsStatus({ loading: false, movements: [] });
      });
    return () => {
      active = false;
    };
  }, [tx.id, tx.status, tx.entryKind, tx.hasReversal, tx.profitPiasters]);

  const handleDistributeToSavings = async () => {
    setError(null);
    setSplitNotice(null);
    setBusy(true);
    try {
      const res = await api.distributeIncomingProfitToSavings(tx.id);
      setSavingsStatus({ loading: false, movements: res.movements });
      setSplitNotice(res.message);
      if (res.createdCount > 0) onUpdated();
    } catch (err: any) {
      setError(err?.message || 'تعذر توزيع نسبة التوفير لهذا الوارد');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    setEditWalletNumber(tx.limitWalletNumber || '');
    setEditChannel(tx.channel);
    setPAmountStr(String(tx.amountPiasters / 100));
    setPDateCairo(tx.txDateCairo);
    setPWalletId(tx.walletId);
    setPChannel(tx.channel);
    setPLimitWalletNumber(tx.limitWalletNumber || '');
    setPSenderName(tx.senderName || '');
    setPSenderPhone(tx.senderPhone || '');
    setPRefNumber(tx.referenceNumber || '');
    setPNotes(tx.notes || '');
    setProfitMethod(tx.profitMethod);
    setPercentStr(
      tx.profitPercentThousandths !== null ? formatPercentFromThousandths(tx.profitPercentThousandths).replace('%', '') : '2.5'
    );
    setFixedStr(tx.profitFixedPiasters !== null ? String(tx.profitFixedPiasters / 100) : '');
    setNoProfitReason(tx.noProfitReason || '');
    setError(null);
    setMode(initialMode === 'editLimitWallet' && canEditLimitWallet ? 'editLimitWallet' : 'view');
  }, [tx.id, tx.limitWalletNumber, tx.channel, initialMode, canEditLimitWallet]);

  const walletsById = useMemo(() => {
    const m = new Map<number, WalletRecord>();
    for (const w of wallets) m.set(w.id, w);
    return m;
  }, [wallets]);
  const resolvedLimitWallet = useMemo(() => resolveTxLimitWalletNumber(tx, walletsById), [tx, walletsById]);
  const walletSuggestions = useMemo(
    () => collectKnownWalletNumbers(wallets, allIncoming, [], isLimitChannel(editChannel) ? editChannel : undefined),
    [wallets, allIncoming, editChannel]
  );

  const linkedReversal = allIncoming.find((item) => item.reversedTxId === tx.id);

  const handleApprove = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.approveIncoming(tx.id);
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.reverseIncoming(tx.id, reason);
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.editIncomingProfit(tx.id, {
        profitMethod,
        profitPercentThousandths: profitMethod === 'percentage' ? parsePercentToThousandths(percentStr) : null,
        profitFixedPiasters: profitMethod === 'fixed' ? parseEgpToPiasters(fixedStr) : null,
        noProfitReason: profitMethod === 'none' ? noProfitReason : null,
        reason,
      });
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLimitWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = cleanWalletNumberInput(editWalletNumber);
    if (cleaned === cleanWalletNumberInput(tx.limitWalletNumber) && editChannel === tx.channel) {
      setMode('view');
      return;
    }
    setBusy(true);
    try {
      await api.updateIncomingLimitWallet(tx.id, {
        limitWalletNumber: cleaned,
        channel: editChannel,
      });
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message || 'تعذر حفظ رقم المحفظة');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePendingEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsedAmt = parseEgpToPiasters(pAmountStr);
    if (!Number.isInteger(parsedAmt) || parsedAmt <= 0) {
      setError('يرجى إدخال مبلغ وارد صحيح أكبر من صفر');
      return;
    }
    if (!pWalletId) {
      setError('يرجى اختيار الحساب المستلم');
      return;
    }
    const pctThousandths = profitMethod === 'percentage' ? parsePercentToThousandths(percentStr) : null;
    const fixedPiasters = profitMethod === 'fixed' ? parseEgpToPiasters(fixedStr) : null;
    if (canSetProfit && profitMethod === 'percentage' && (pctThousandths === null || pctThousandths < 0)) {
      setError('يرجى إدخال نسبة ربح صحيحة');
      return;
    }
    if (canSetProfit && profitMethod === 'fixed' && (fixedPiasters === null || fixedPiasters < 0)) {
      setError('يرجى إدخال مبلغ ربح ثابت صحيح');
      return;
    }
    setBusy(true);
    try {
      await api.updateIncomingPending(tx.id, {
        amountPiasters: parsedAmt,
        txDateCairo: pDateCairo.trim() || tx.txDateCairo,
        channel: pChannel,
        senderName: pSenderName.trim(),
        senderPhone: pSenderPhone.trim(),
        walletId: pWalletId,
        limitWalletNumber: cleanWalletNumberInput(pLimitWalletNumber),
        referenceNumber: pRefNumber.trim(),
        notes: pNotes.trim(),
        profitMethod,
        profitPercentThousandths: pctThousandths,
        profitFixedPiasters: fixedPiasters,
        bankFeePiasters: Number(tx.bankFeePiasters || 0),
        noProfitReason: profitMethod === 'none' ? noProfitReason.trim() : null,
      });
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message || 'تعذر حفظ تعديلات عملية الانتظار');
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePending = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.deleteIncomingPending(tx.id);
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message || 'تعذر حذف عملية الانتظار');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteApproved = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.deleteIncomingApproved(tx.id, deleteReason);
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message || 'تعذر حذف العملية نهائياً');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 sticky top-0 bg-white z-10">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900">تفاصيل عملية الوارد</h2>
              <span className="font-mono-num text-sm text-slate-500">{tx.txCode}</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {tx.entryKind === 'reversal' ? 'قيد عكسي لتصحيح عملية سابقة' : tx.status === 'approved' ? 'عملية معتمدة' : 'بانتظار الاعتماد'}
              {tx.hasReversal ? ' · تم إنشاء قيد عكسي مرتبط' : ''}
            </p>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="إغلاق">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-sm">
          {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm break-words overflow-hidden">{error}</div>}

          {tx.status === 'pending' && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
              <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>عملية وارد في الانتظار</strong> — لا تؤثر على الأرصدة أو الأرباح إلا بعد الاعتماد.
                عند اعتمادها سيتم التعامل معها بوقت الانتظار المسجّل (<span className="font-mono-num font-semibold">{tx.txDateCairo}</span>) وليس بوقت الاعتماد الجديد.
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 border border-slate-200 rounded-xl p-4 bg-slate-50/70">
            <div>
              <span className="text-xs text-slate-500 block">مبلغ الوارد (كامل دون خصم)</span>
              <span className="font-bold text-emerald-700 font-mono-num text-base">{formatPiasters(tx.amountPiasters)}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">الربح الناتج</span>
              <span className="font-bold text-indigo-700 font-mono-num text-base">{formatPiasters(tx.profitPiasters)}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">عمولة البنك (للعرض فقط)</span>
              <span className={`font-bold font-mono-num text-base ${Number(tx.bankFeePiasters || 0) !== 0 ? 'text-amber-700' : 'text-slate-500'}`}>
                {formatPiasters(Number(tx.bankFeePiasters || 0))}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">تاريخ الاستلام</span>
              <span className="font-mono-num text-slate-900">{tx.txDateCairo}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">الحساب المستلم</span>
              <span className="font-medium text-slate-900">{tx.walletName}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">وسيلة الاستلام</span>
              <span className="text-slate-900">{CHANNEL_LABELS[tx.channel]}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">رقم المحفظة (للحدود)</span>
              {resolvedLimitWallet.source !== 'none' ? (
                <div>
                  <span dir="ltr" className="font-mono-num font-medium text-slate-900 inline-block">
                    {resolvedLimitWallet.display}
                  </span>
                  {resolvedLimitWallet.source === 'wallet' && (
                    <span className="block text-[11px] text-slate-500">من بيانات المحفظة</span>
                  )}
                </div>
              ) : (
                <span className="text-slate-400">غير محدد</span>
              )}
            </div>
            <div className="col-span-2 sm:col-span-2">
              <span className="text-xs text-slate-500 block">المرسل والرقم المرجعي</span>
              <span className="text-slate-900">
                {tx.senderName || '—'} {tx.senderPhone ? `(${tx.senderPhone})` : ''} {tx.referenceNumber ? `· ${tx.referenceNumber}` : ''}
              </span>
            </div>
          </div>

          {canEditLimitWallet && mode === 'view' && isLimitChannel(tx.channel) && resolvedLimitWallet.source === 'none' && (
            <div className="border border-slate-200 bg-slate-50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-700">
                {tx.channel === 'instapay'
                  ? 'لم يُسجل رقم أو عنوان حساب إنستاباي بعد (الاستقبال مفتوح بلا حد) — أضفه اختيارياً لإدراجه في إحصائيات قسم الحدود.'
                  : 'لم يُسجل رقم محفظة لهذه العملية بعد — أضف الرقم لإدراجها في إحصائيات قسم الحدود.'}
              </div>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setEditWalletNumber(tx.limitWalletNumber || '');
                  setEditChannel(tx.channel);
                  setMode('editLimitWallet');
                }}
                className="px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Gauge className="w-3.5 h-3.5" />
                <span>إضافة رقم المحفظة</span>
              </button>
            </div>
          )}

          {mode === 'editLimitWallet' && canEditLimitWallet && (
            <form onSubmit={handleSaveLimitWallet} className="border border-slate-300 bg-slate-50 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-slate-900 text-sm">
                  {tx.limitWalletNumber ? 'تعديل رقم المحفظة والوسيلة' : 'إضافة رقم المحفظة لإحصائيات الحدود'}
                </h4>
                <span className="text-[11px] text-slate-600">لا يؤثر هذا التعديل على الأرصدة أو الأرباح</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">وسيلة الاستلام</label>
                  <select
                    value={editChannel}
                    onChange={(e) => setEditChannel(e.target.value as TransferChannel)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">رقم المحفظة / حساب إنستاباي</label>
                  <input
                    type="text"
                    maxLength={64}
                    dir="ltr"
                    list="edit-incoming-limit-wallet-suggestions"
                    value={editWalletNumber}
                    onChange={(e) => setEditWalletNumber(e.target.value)}
                    placeholder={editChannel === 'vodafone_cash' ? '01012345678' : 'name@instapay أو 010xxxxxxxx'}
                    className="w-full px-3 py-2 text-sm font-mono-num text-right bg-white border border-slate-300 rounded-lg"
                  />
                  {walletSuggestions.length > 0 && (
                    <datalist id="edit-incoming-limit-wallet-suggestions">
                      {walletSuggestions.map((s) => (
                        <option key={`${s.channel}-${s.normalized}`} value={s.number}>
                          {s.label}
                        </option>
                      ))}
                    </datalist>
                  )}
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditWalletNumber(tx.limitWalletNumber || '');
                    setEditChannel(tx.channel);
                    setError(null);
                    setMode('view');
                  }}
                  className="px-3.5 py-1.5 text-xs text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  {busy ? 'جارٍ الحفظ...' : 'حفظ التعديل'}
                </button>
              </div>
            </form>
          )}

          {/* Profit calculation transparency */}
          <div className="border border-indigo-200 rounded-xl p-4 bg-indigo-50/30 space-y-2">
            <h3 className="font-bold text-slate-900">تفاصيل معادلة احتساب الربح</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-500">طريقة الاحتساب: </span>
                <span className="font-semibold text-slate-900">{PROFIT_METHOD_LABELS[tx.profitMethod]}</span>
              </div>
              {tx.profitMethod === 'percentage' && (
                <div>
                  <span className="text-slate-500">النسبة المحددة: </span>
                  <span className="font-mono-num font-semibold text-slate-900">{formatPercentFromThousandths(tx.profitPercentThousandths)}</span>
                </div>
              )}
              {tx.profitMethod === 'fixed' && (
                <div>
                  <span className="text-slate-500">الربح الثابت المدخل: </span>
                  <span className="font-mono-num font-semibold text-slate-900">{formatPiasters(tx.profitFixedPiasters)}</span>
                </div>
              )}
              {tx.rawProfitDisplay && (
                <div>
                  <span className="text-slate-500">القيمة قبل التقريب: </span>
                  <span className="font-mono-num text-slate-900">{tx.rawProfitDisplay} ج.م</span>
                </div>
              )}
              <div>
                <span className="text-slate-500">القيمة المعتمدة بعد التقريب: </span>
                <span className="font-mono-num font-bold text-indigo-700">{formatPiasters(tx.profitPiasters)}</span>
              </div>
            </div>
            {tx.profitFormulaText && (
              <div className="text-xs text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2">
                {tx.profitFormulaText}
              </div>
            )}
            {tx.status === 'approved' && tx.entryKind === 'normal' && !tx.hasReversal && tx.profitPiasters > 0 && (() => {
              const thurayaShare = Math.round((tx.profitPiasters * 33) / 100);
              const nabilShare = Math.round((tx.profitPiasters * 33) / 100);
              const siteRemainder = Math.max(0, tx.profitPiasters - thurayaShare - nabilShare);
              const distributed = savingsStatus.movements.length > 0;
              return (
                <div className="pt-2 border-t border-indigo-200/80 space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 text-[11px]">
                    <div className="bg-white rounded-lg border border-emerald-200 px-2 py-1.5 text-center">
                      <div className="text-emerald-800 font-medium">33% توفير ثريا</div>
                      <div className="font-mono-num font-bold text-emerald-950 mt-0.5">{formatPiasters(thurayaShare)}</div>
                    </div>
                    <div className="bg-white rounded-lg border border-emerald-200 px-2 py-1.5 text-center">
                      <div className="text-emerald-800 font-medium">33% توفير نبيل</div>
                      <div className="font-mono-num font-bold text-emerald-950 mt-0.5">{formatPiasters(nabilShare)}</div>
                    </div>
                    <div className="bg-white rounded-lg border border-indigo-200 px-2 py-1.5 text-center">
                      <div className="text-indigo-800 font-medium">الباقي لربح الموقع</div>
                      <div className="font-mono-num font-bold text-indigo-950 mt-0.5">{formatPiasters(siteRemainder)}</div>
                    </div>
                  </div>
                  {savingsStatus.loading ? (
                    <div className="text-[11px] text-slate-500">جارٍ التحقق من حالة التوزيع على التوفير...</div>
                  ) : distributed ? (
                    <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3 py-2 space-y-1">
                      <div className="font-bold">تم توزيع هذا الوارد على التوفير والربح:</div>
                      <div className="flex flex-wrap gap-2 text-[11px]">
                        {savingsStatus.movements.map((m) => (
                          <span key={m.id} className="bg-white border border-emerald-200 rounded px-2 py-0.5 font-mono-num">
                            {m.boxName}: <strong>{formatPiasters(m.amountPiasters)}</strong>
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs bg-amber-50 border border-amber-300 text-amber-950 rounded-lg px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">لم يتم توزيع نسبة التوفير لهذا الوارد بعد.</span>
                      {canDistributeSavings && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDistributeToSavings()}
                          className="px-3.5 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer"
                        >
                          {busy ? 'جارٍ التوزيع...' : 'توزيع النسبة على التوفير والربح الآن'}
                        </button>
                      )}
                    </div>
                  )}
                  {splitNotice && (
                    <div className="text-xs bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3 py-2 font-medium">
                      {splitNotice}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Before / After Snapshots */}
          {tx.status === 'approved' && (
            <div className="border border-slate-200 rounded-xl p-4 space-y-2.5">
              <h3 className="font-bold text-slate-900">الأثر المحاسبي قبل العملية وبعدها</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-2.5 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">رصيد الحساب المستلم</div>
                  <div className="font-mono-num mt-1">
                    {formatPiasters(tx.walletBalanceBeforePiasters)} ← <strong>{formatPiasters(tx.walletBalanceAfterPiasters)}</strong>
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">إجمالي الوارد التراكمي</div>
                  <div className="font-mono-num mt-1">
                    {formatPiasters(tx.cumulativeIncomingBeforePiasters)} ← <strong>{formatPiasters(tx.cumulativeIncomingAfterPiasters)}</strong>
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">إجمالي الأرباح المستحقة</div>
                  <div className="font-mono-num mt-1">
                    {formatPiasters(tx.cumulativeProfitBeforePiasters)} ← <strong>{formatPiasters(tx.cumulativeProfitAfterPiasters)}</strong>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* User Trail & Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600 border-t border-slate-200 pt-3">
            <div>أُدخلت بواسطة: <strong className="text-slate-900">{tx.createdByUsername}</strong> ({tx.createdAtCairo})</div>
            <div>
              اعتماد: {tx.approvedByUsername ? <strong className="text-slate-900">{tx.approvedByUsername} ({tx.approvedAtCairo})</strong> : 'بانتظار الاعتماد'}
            </div>
            {tx.notes && (
              <div className="sm:col-span-2 flex items-start gap-2 text-slate-700">
                <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <span>{tx.notes}</span>
              </div>
            )}
          </div>

          {tx.attachmentData && (
            <div className="border border-slate-200 rounded-xl p-3">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-700 mb-2">
                <ImageIcon className="w-4 h-4" />
                <span>صورة الإيصال المرفقة</span>
              </div>
              <img src={tx.attachmentData} alt="إيصال التحويل" className="max-h-72 rounded-lg border border-slate-200 object-contain mx-auto" />
            </div>
          )}

          {linkedReversal && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <div className="font-bold">تم عكس هذه العملية بالقيد العكسي: {linkedReversal.txCode}</div>
              <div>السبب: {linkedReversal.reversalReason}</div>
              <div>بواسطة: {linkedReversal.createdByUsername} في {linkedReversal.createdAtCairo}</div>
            </div>
          )}

          {mode === 'reverse' && (
            <form onSubmit={handleReverse} className="border border-rose-200 bg-rose-50/50 rounded-xl p-4 space-y-3">
              <h4 className="font-bold text-rose-900 text-sm">إنشاء قيد عكسي لهذه العملية</h4>
              <p className="text-xs text-rose-800">
                لن يتم حذف السجل الأصلي نهائياً؛ سيتم إنشاء قيد عكسي سالب مرتبط بها يخصم مبلغها وربحها من الإجماليات.
              </p>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="سبب إنشاء القيد العكسي (إلزامي)..."
                className="w-full px-3.5 py-2 text-sm bg-white border border-rose-300 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setMode('view')} className="px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
                  إلغاء
                </button>
                <button type="submit" disabled={busy} className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer">
                  {busy ? 'جارٍ التنفيذ...' : 'تأكيد القيد العكسي'}
                </button>
              </div>
            </form>
          )}

          {mode === 'editProfit' && (
            <form onSubmit={handleSaveProfitEdit} className="border border-indigo-200 bg-indigo-50/50 rounded-xl p-4 space-y-3">
              <h4 className="font-bold text-slate-900 text-sm">تعديل طريقة احتساب ربح هذه العملية بعد الاعتماد</h4>
              <div className="grid grid-cols-3 gap-2">
                {(['percentage', 'fixed', 'none'] as ProfitMethod[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setProfitMethod(m)}
                    className={`py-2 px-3 rounded-lg text-xs font-medium border cursor-pointer ${
                      profitMethod === m ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200'
                    }`}
                  >
                    {PROFIT_METHOD_LABELS[m]}
                  </button>
                ))}
              </div>
              {profitMethod === 'percentage' && (
                <input
                  type="text"
                  value={percentStr}
                  onChange={(e) => setPercentStr(e.target.value)}
                  placeholder="النسبة %"
                  className="w-full px-3.5 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg"
                />
              )}
              {profitMethod === 'fixed' && (
                <input
                  type="text"
                  value={fixedStr}
                  onChange={(e) => setFixedStr(e.target.value)}
                  placeholder="مبلغ الربح الثابت بالجنيه"
                  className="w-full px-3.5 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg"
                />
              )}
              {profitMethod === 'none' && (
                <input
                  type="text"
                  value={noProfitReason}
                  onChange={(e) => setNoProfitReason(e.target.value)}
                  placeholder="سبب بدون ربح"
                  className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              )}
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="سبب تعديل الربح (إلزامي للتدقيق)..."
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setMode('view')} className="px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
                  إلغاء
                </button>
                <button type="submit" disabled={busy} className="px-4 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer">
                  {busy ? 'جارٍ الحفظ...' : 'حفظ التعديل في سجل التدقيق'}
                </button>
              </div>
            </form>
          )}

          {mode === 'editPending' && canEditPending && (
            <form onSubmit={handleSavePendingEdit} className="border border-amber-300 bg-amber-50/50 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-slate-900 text-sm">تعديل بيانات عملية الوارد (قبل الاعتماد)</h4>
                <span className="text-[11px] text-amber-800">يمكنك أيضاً تعديل وقت الانتظار إن لزم الأمر</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">مبلغ الوارد (ج.م) *</label>
                  <input
                    type="text"
                    inputMode="decimal"
                    required
                    value={pAmountStr}
                    onChange={(e) => setPAmountStr(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">وقت الانتظار (يُعتمد عند التفعيل)</label>
                  <input
                    type="text"
                    value={pDateCairo}
                    onChange={(e) => setPDateCairo(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">الحساب المستلم *</label>
                  <select
                    value={pWalletId}
                    onChange={(e) => setPWalletId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    {wallets.filter((w) => w.isActive || w.id === tx.walletId).map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">وسيلة الاستلام *</label>
                  <select
                    value={pChannel}
                    onChange={(e) => setPChannel(e.target.value as TransferChannel)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">رقم المحفظة (للحدود)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={pLimitWalletNumber}
                    onChange={(e) => setPLimitWalletNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num text-right bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">الرقم المرجعي</label>
                  <input
                    type="text"
                    value={pRefNumber}
                    onChange={(e) => setPRefNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">اسم المرسل</label>
                  <input
                    type="text"
                    value={pSenderName}
                    onChange={(e) => setPSenderName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">رقم هاتف المرسل</label>
                  <input
                    type="text"
                    value={pSenderPhone}
                    onChange={(e) => setPSenderPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {canSetProfit && (
                <div className="space-y-2 pt-2 border-t border-amber-200/70">
                  <label className="block text-xs font-medium text-slate-700">طريقة احتساب الربح</label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['percentage', 'fixed', 'none'] as ProfitMethod[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setProfitMethod(m)}
                        className={`py-1.5 px-2 rounded-lg text-xs font-medium border cursor-pointer ${
                          profitMethod === m ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        {PROFIT_METHOD_LABELS[m]}
                      </button>
                    ))}
                  </div>
                  {profitMethod === 'percentage' && (
                    <input
                      type="text"
                      value={percentStr}
                      onChange={(e) => setPercentStr(e.target.value)}
                      placeholder="النسبة %"
                      className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg"
                    />
                  )}
                  {profitMethod === 'fixed' && (
                    <input
                      type="text"
                      value={fixedStr}
                      onChange={(e) => setFixedStr(e.target.value)}
                      placeholder="مبلغ الربح الثابت بالجنيه"
                      className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg"
                    />
                  )}
                  {profitMethod === 'none' && (
                    <input
                      type="text"
                      value={noProfitReason}
                      onChange={(e) => setNoProfitReason(e.target.value)}
                      placeholder="سبب بدون ربح"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                    />
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات</label>
                <textarea
                  rows={2}
                  value={pNotes}
                  onChange={(e) => setPNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setMode('view')} className="px-3.5 py-1.5 text-xs text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer">
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  {busy ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
                </button>
              </div>
            </form>
          )}

          {mode === 'confirmDelete' && canDeletePending && (
            <div className="border border-rose-300 bg-rose-50 rounded-xl p-4 space-y-3">
              <div className="text-sm font-bold text-rose-900">تأكيد حذف عملية الوارد المعلقة</div>
              <p className="text-xs text-rose-800">
                هل أنت متأكد من حذف العملية <strong className="font-mono-num">{tx.txCode}</strong> بمبلغ{' '}
                <strong className="font-mono-num">{formatPiasters(tx.amountPiasters)}</strong> نهائياً؟ (سيُحفظ سجل الحذف في سجل التدقيق).
              </p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setMode('view')} className="px-3.5 py-1.5 text-xs text-slate-700 hover:bg-white rounded-lg cursor-pointer">
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleDeletePending}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  {busy ? 'جارٍ الحذف...' : 'تأكيد الحذف'}
                </button>
              </div>
            </div>
          )}

          {mode === 'confirmDeleteApproved' && canDeleteApproved && (
            <form onSubmit={handleDeleteApproved} className="border border-rose-300 bg-rose-50 rounded-xl p-4 space-y-3">
              <div className="text-sm font-bold text-rose-900">تأكيد الحذف النهائي لهذه العملية</div>
              <p className="text-xs text-rose-800 leading-relaxed">
                سيتم حذف العملية <strong className="font-mono-num">{tx.txCode}</strong> بمبلغ{' '}
                <strong className="font-mono-num">{formatPiasters(tx.amountPiasters)}</strong> نهائياً ومحو أثرها بالكامل من الإجماليات والرصيد والربح والحدود، مع توثيق الحذف في سجل التدقيق.
              </p>
              <input
                type="text"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="سبب الحذف (اختياري، مثال: أُدخل كوارد بالخطأ)"
                className="w-full px-3.5 py-2 text-xs sm:text-sm bg-white border border-rose-300 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMode('view')}
                  className="px-3.5 py-1.5 text-xs text-slate-700 hover:bg-white rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  {busy ? 'جارٍ الحذف...' : 'تأكيد الحذف النهائي'}
                </button>
              </div>
            </form>
          )}

          {/* Action Footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              {canApprove && mode === 'view' && (
                <button
                  onClick={handleApprove}
                  disabled={busy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>اعتماد العملية</span>
                </button>
              )}
              {canEditPending && mode === 'view' && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('editPending');
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-amber-800 border border-amber-300 bg-amber-50 hover:bg-amber-100 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>تعديل</span>
                </button>
              )}
              {canDeletePending && mode === 'view' && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('confirmDelete');
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-rose-700 border border-rose-200 bg-rose-50 hover:bg-rose-100 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف</span>
                </button>
              )}
              {canEditLimitWallet && mode === 'view' && !canEditPending && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setEditWalletNumber(tx.limitWalletNumber || '');
                    setEditChannel(tx.channel);
                    setMode('editLimitWallet');
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Gauge className="w-3.5 h-3.5" />
                  <span>{tx.limitWalletNumber ? 'تعديل رقم المحفظة' : 'إضافة رقم المحفظة'}</span>
                </button>
              )}
              {canEditProfit && mode === 'view' && (
                <button
                  onClick={() => setMode('editProfit')}
                  className="px-3.5 py-2 text-xs font-medium text-indigo-700 border border-indigo-200 hover:bg-indigo-50 rounded-lg cursor-pointer"
                >
                  تعديل طريقة الربح
                </button>
              )}
              {canReverse && mode === 'view' && (
                <button
                  onClick={() => setMode('reverse')}
                  className="px-3.5 py-2 text-xs font-medium text-rose-700 border border-rose-200 hover:bg-rose-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>إنشاء قيد عكسي</span>
                </button>
              )}
              {canDeleteApproved && mode === 'view' && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setMode('confirmDeleteApproved');
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف نهائي</span>
                </button>
              )}
            </div>
            <button onClick={onClose} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== OUTGOING DETAIL MODAL ==================== */
interface OutgoingDetailModalProps {
  tx: OutgoingTransaction;
  allOutgoing: OutgoingTransaction[];
  wallets?: WalletRecord[];
  user: AuthUser;
  initialMode?: 'view' | 'editBankFee' | 'editLimitWallet';
  onClose: () => void;
  onUpdated: () => void;
}

export const OutgoingDetailModal: React.FC<OutgoingDetailModalProps> = ({
  tx,
  allOutgoing,
  wallets = [],
  user,
  initialMode = 'view',
  onClose,
  onUpdated,
}) => {
  const fee = Number(tx.bankFeePiasters || 0);
  const hasFee = fee > 0;
  const feeSource: BankFeeSource = tx.bankFeeSource === 'profit' ? 'profit' : 'balance';
  const feeSourceLabel = feeSource === 'profit' ? 'الأرباح' : BANK_FEE_SOURCE_LABELS.balance;
  const mainDeducted = tx.amountPiasters + (feeSource === 'balance' ? fee : 0);

  const canApprove = tx.status === 'pending' && userHasPermission(user, 'op.outgoing.approve');
  const canReverse = tx.status === 'approved' && tx.entryKind === 'normal' && !tx.hasReversal && userHasPermission(user, 'fin.reversal.create');
  const canEditBankFee =
    tx.entryKind === 'normal' &&
    !tx.hasReversal &&
    (userHasPermission(user, 'op.outgoing.approve') ||
      userHasPermission(user, 'fin.tx.correct') ||
      (tx.status === 'pending' && userHasPermission(user, 'op.outgoing.create')));
  const canEditLimitWallet = canEditBankFee;

  const resolveInitialMode = (): 'view' | 'editBankFee' | 'editLimitWallet' | 'reverse' => {
    if (initialMode === 'editBankFee' && canEditBankFee) return 'editBankFee';
    if (initialMode === 'editLimitWallet' && canEditLimitWallet) return 'editLimitWallet';
    return 'view';
  };

  const [mode, setMode] = useState<'view' | 'editBankFee' | 'editLimitWallet' | 'reverse'>(resolveInitialMode);
  const [reason, setReason] = useState('');
  const [editFeeStr, setEditFeeStr] = useState(() => (fee > 0 ? String(fee / 100) : ''));
  const [editFeeSource, setEditFeeSource] = useState<BankFeeSource>(feeSource);
  const [editReason, setEditReason] = useState('');
  const [editWalletNumber, setEditWalletNumber] = useState(tx.limitWalletNumber || '');
  const [editChannel, setEditChannel] = useState<TransferChannel>(tx.channel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const feeInputRef = useRef<HTMLInputElement | null>(null);
  const editFormRef = useRef<HTMLFormElement | null>(null);
  const walletEditFormRef = useRef<HTMLFormElement | null>(null);

  useEffect(() => {
    setEditFeeStr(fee > 0 ? String(fee / 100) : '');
    setEditFeeSource(feeSource);
    setEditReason('');
    setEditWalletNumber(tx.limitWalletNumber || '');
    setEditChannel(tx.channel);
    setError(null);
    setMode(resolveInitialMode());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tx.id, fee, feeSource, tx.limitWalletNumber, tx.channel, initialMode, canEditBankFee]);

  useEffect(() => {
    if (mode === 'editBankFee' && canEditBankFee) {
      editFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      feeInputRef.current?.focus();
    } else if (mode === 'editLimitWallet' && canEditLimitWallet) {
      walletEditFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [mode, canEditBankFee, canEditLimitWallet]);

  const walletsById = useMemo(() => {
    const m = new Map<number, WalletRecord>();
    for (const w of wallets) m.set(w.id, w);
    return m;
  }, [wallets]);
  const resolvedLimitWallet = useMemo(() => resolveTxLimitWalletNumber(tx, walletsById), [tx, walletsById]);
  const walletSuggestions = useMemo(
    () => collectKnownWalletNumbers(wallets, [], allOutgoing, isLimitChannel(editChannel) ? editChannel : undefined),
    [wallets, allOutgoing, editChannel]
  );

  const linkedReversal = allOutgoing.find((item) => item.reversedTxId === tx.id);

  const parsedEditFee = editFeeStr.trim() ? parseEgpToPiasters(editFeeStr) : 0;
  const editFeeValid = Number.isInteger(parsedEditFee) && parsedEditFee >= 0;
  const editChanged =
    editFeeValid &&
    (parsedEditFee !== fee || (parsedEditFee > 0 && editFeeSource !== feeSource));

  const handleApprove = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.approveOutgoing(tx.id);
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveBankFee = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!editFeeValid) {
      setError('يرجى إدخال قيمة عمولة بنك صحيحة (رقم أكبر من أو يساوي صفر)');
      return;
    }
    if (!editChanged) {
      setMode('view');
      return;
    }
    setBusy(true);
    try {
      await api.editOutgoingBankFee(tx.id, {
        bankFeePiasters: parsedEditFee,
        bankFeeSource: editFeeSource,
        reason: editReason.trim() || undefined,
      });
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message || 'تعذر تعديل عمولة البنك');
    } finally {
      setBusy(false);
    }
  };

  const handleReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.reverseOutgoing(tx.id, reason);
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLimitWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleaned = cleanWalletNumberInput(editWalletNumber);
    if (cleaned === cleanWalletNumberInput(tx.limitWalletNumber) && editChannel === tx.channel) {
      setMode('view');
      return;
    }
    setBusy(true);
    try {
      await api.updateOutgoingLimitWallet(tx.id, {
        limitWalletNumber: cleaned,
        channel: editChannel,
      });
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err.message || 'تعذر حفظ رقم المحفظة');
    } finally {
      setBusy(false);
    }
  };

  const openBankFeeEditor = () => {
    setError(null);
    setEditFeeStr(fee > 0 ? String(fee / 100) : '');
    setEditFeeSource(feeSource);
    setMode('editBankFee');
  };

  const editPreviewText = (() => {
    if (!editFeeValid) return 'أدخل رقماً صحيحاً لعمولة البنك لمعاينة الأثر.';
    if (!hasFee && parsedEditFee === 0) return 'أدخل قيمة عمولة البنك (أكبر من صفر) واختر خصمها من الأرباح أو من الرصيد الأساسي.';
    if (!editChanged) return 'لم يتم تغيير قيمة عمولة البنك أو جهة الخصم بعد.';
    const targetSourceLabel = editFeeSource === 'profit' ? 'الأرباح' : BANK_FEE_SOURCE_LABELS.balance;
    const newMain = tx.amountPiasters + (editFeeSource === 'balance' ? parsedEditFee : 0);
    if (!hasFee && parsedEditFee > 0) {
      return editFeeSource === 'profit'
        ? `سيتم إضافة عمولة بنك بقيمة ${formatPiasters(parsedEditFee)} مخصومة من «${targetSourceLabel}» (يبقى المخصوم من الرصيد الأساسي ${formatPiasters(newMain)}، وإجمالي السحب من المحفظة ${formatPiasters(tx.amountPiasters + parsedEditFee)}).`
        : `سيتم إضافة عمولة بنك بقيمة ${formatPiasters(parsedEditFee)} مخصومة من «${targetSourceLabel}» (سيصبح المخصوم من الرصيد الأساسي ${formatPiasters(newMain)}).`;
    }
    const parts: string[] = [];
    if (parsedEditFee !== fee) {
      parts.push(`تعديل العمولة من ${formatPiasters(fee)} إلى ${formatPiasters(parsedEditFee)}`);
    }
    if (parsedEditFee > 0 && editFeeSource !== feeSource) {
      parts.push(`نقل جهة الخصم من «${feeSourceLabel}» إلى «${targetSourceLabel}»`);
    }
    const oldProfitCharge = feeSource === 'profit' ? fee : 0;
    const newProfitCharge = editFeeSource === 'profit' ? parsedEditFee : 0;
    const impact: string[] = [];
    if (newMain !== mainDeducted) {
      impact.push(`المخصوم من الرصيد الأساسي سيصبح ${formatPiasters(newMain)}`);
    }
    if (newProfitCharge !== oldProfitCharge) {
      impact.push(
        newProfitCharge === 0
          ? 'سيتم إزالة الخصم من الأرباح'
          : `المخصوم من الأرباح سيصبح ${formatPiasters(newProfitCharge)}`
      );
    }
    return `${parts.join(' و')}.${impact.length ? ` (${impact.join(' · ')})` : ''}`;
  })();

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="flex items-center justify-between gap-2 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 sticky top-0 bg-white z-10">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">تفاصيل التحويل الصادر</h2>
              <span className="font-mono-num text-xs sm:text-sm text-slate-500">{tx.txCode}</span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {tx.entryKind === 'reversal' ? 'قيد عكسي لتحويل صادر' : tx.status === 'approved' ? 'تحويل معتمد' : 'بانتظار الاعتماد'}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {canEditBankFee && mode === 'view' && (
              <button
                type="button"
                onClick={openBankFeeEditor}
                className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1 cursor-pointer transition-colors ${
                  hasFee
                    ? 'text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100'
                    : 'text-white bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {hasFee ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{hasFee ? 'تعديل العمولة' : 'إضافة عمولة'}</span>
              </button>
            )}
            <button onClick={onClose} className="p-2 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="إغلاق">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 text-sm">
          {error && mode !== 'editBankFee' && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm">{error}</div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border border-slate-200 rounded-xl p-4 bg-slate-50/70">
            <div>
              <span className="text-xs text-slate-500 block">المبلغ المحول</span>
              <span className="font-bold text-rose-700 font-mono-num text-base">{formatPiasters(tx.amountPiasters)}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">
                {fee !== 0 ? `عمولة البنك (من ${feeSourceLabel})` : 'عمولة البنك'}
              </span>
              <span className="font-bold text-amber-700 font-mono-num text-base">{formatPiasters(fee)}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">المخصوم من الرصيد الأساسي</span>
              <span className="font-bold text-slate-900 font-mono-num text-base">{formatPiasters(mainDeducted)}</span>
              {feeSource === 'profit' && fee !== 0 && (
                <span className="block text-[11px] text-slate-500 font-mono-num mt-0.5">
                  إجمالي سحب المحفظة: {formatPiasters(tx.amountPiasters + fee)}
                </span>
              )}
            </div>
            <div>
              <span className="text-xs text-slate-500 block">المستلم</span>
              <span className="font-semibold text-slate-900">{tx.recipientName}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">هاتف المستلم</span>
              <span className="font-mono-num text-slate-900">{tx.recipientPhone || '—'}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">الحساب المصدر</span>
              <span className="font-medium text-slate-900">{tx.walletName}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">وسيلة التحويل</span>
              <span className="text-slate-900">{CHANNEL_LABELS[tx.channel]}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">التاريخ والوقت</span>
              <span className="font-mono-num text-slate-900">{tx.txDateCairo}</span>
            </div>
            <div className="col-span-2">
              <span className="text-xs text-slate-500 block">رقم المحفظة المرسِل منها (للحدود)</span>
              {resolvedLimitWallet.source !== 'none' ? (
                <div className="flex flex-wrap items-center gap-x-2">
                  <span dir="ltr" className="font-mono-num font-medium text-slate-900 inline-block">
                    {resolvedLimitWallet.display}
                  </span>
                  {resolvedLimitWallet.source === 'wallet' && (
                    <span className="text-[11px] text-slate-500">· من بيانات المحفظة</span>
                  )}
                </div>
              ) : (
                <span className="text-slate-400">غير محدد</span>
              )}
            </div>
            {tx.referenceNumber && (
              <div className="col-span-2">
                <span className="text-xs text-slate-500 block">الرقم المرجعي</span>
                <span className="font-mono-num text-slate-900">{tx.referenceNumber}</span>
              </div>
            )}
          </div>

          {canEditLimitWallet && mode === 'view' && isLimitChannel(tx.channel) && resolvedLimitWallet.source === 'none' && (
            <div className="border border-slate-200 bg-slate-50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-700">
                لم يُسجل رقم محفظة لهذا التحويل بعد — أضف الرقم لإدراجه في إحصائيات قسم الحدود.
              </div>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setEditWalletNumber(tx.limitWalletNumber || '');
                  setEditChannel(tx.channel);
                  setMode('editLimitWallet');
                }}
                className="px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <Gauge className="w-3.5 h-3.5" />
                <span>إضافة رقم المحفظة</span>
              </button>
            </div>
          )}

          {mode === 'editLimitWallet' && canEditLimitWallet && (
            <form
              ref={walletEditFormRef}
              onSubmit={handleSaveLimitWallet}
              className="border border-slate-300 bg-slate-50 rounded-xl p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-slate-900 text-sm">
                  {tx.limitWalletNumber ? 'تعديل رقم المحفظة والوسيلة' : 'إضافة رقم المحفظة لإحصائيات الحدود'}
                </h4>
                <span className="text-[11px] text-slate-600">لا يؤثر هذا التعديل على الأرصدة أو الأرباح</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">وسيلة التحويل</label>
                  <select
                    value={editChannel}
                    onChange={(e) => setEditChannel(e.target.value as TransferChannel)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                  >
                    {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">رقم المحفظة / حساب إنستاباي</label>
                  <input
                    type="text"
                    maxLength={64}
                    dir="ltr"
                    list="edit-outgoing-limit-wallet-suggestions"
                    value={editWalletNumber}
                    onChange={(e) => setEditWalletNumber(e.target.value)}
                    placeholder={editChannel === 'vodafone_cash' ? '01012345678' : 'name@instapay أو 010xxxxxxxx'}
                    className="w-full px-3 py-2 text-sm font-mono-num text-right bg-white border border-slate-300 rounded-lg"
                  />
                  {walletSuggestions.length > 0 && (
                    <datalist id="edit-outgoing-limit-wallet-suggestions">
                      {walletSuggestions.map((s) => (
                        <option key={`${s.channel}-${s.normalized}`} value={s.number}>
                          {s.label}
                        </option>
                      ))}
                    </datalist>
                  )}
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditWalletNumber(tx.limitWalletNumber || '');
                    setEditChannel(tx.channel);
                    setError(null);
                    setMode('view');
                  }}
                  className="px-3.5 py-1.5 text-xs text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  {busy ? 'جارٍ الحفظ...' : 'حفظ التعديل'}
                </button>
              </div>
            </form>
          )}

          {canEditBankFee && mode === 'view' && (
            <div className="border border-amber-200 bg-amber-50/50 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-700 leading-relaxed">
                <span className="font-bold text-slate-900">عمولة البنك: </span>
                {hasFee ? (
                  <span>
                    <strong className="font-mono-num text-amber-800">{formatPiasters(fee)}</strong> — مخصومة من{' '}
                    <strong className={feeSource === 'profit' ? 'text-indigo-700' : 'text-amber-800'}>{feeSourceLabel}</strong>.
                  </span>
                ) : (
                  <span>غير مضافة بعد — يمكنك إضافتها الآن واختيار خصمها من الأرباح أو من الرصيد الأساسي.</span>
                )}
              </div>
              <button
                type="button"
                onClick={openBankFeeEditor}
                className="px-3.5 py-2 text-xs font-semibold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {hasFee ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{hasFee ? 'تعديل عمولة البنك' : 'إضافة عمولة البنك'}</span>
              </button>
            </div>
          )}

          {mode === 'editBankFee' && canEditBankFee && (
            <form
              ref={editFormRef}
              onSubmit={handleSaveBankFee}
              className="border border-amber-300 bg-amber-50/60 rounded-xl p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-slate-900 text-sm">
                  {hasFee ? 'تعديل عمولة البنك وجهة الخصم' : 'إضافة عمولة البنك للتحويل'}
                </h4>
                <span className="text-[11px] text-amber-800">تُحدَّث الأرصدة والأرباح فوراً ويُسجَّل التعديل في التدقيق</span>
              </div>

              {error && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">{error}</div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">قيمة عمولة البنك (جنيه مصري)</label>
                  <input
                    ref={feeInputRef}
                    type="text"
                    inputMode="decimal"
                    value={editFeeStr}
                    onChange={(e) => {
                      const normalized = e.target.value
                        .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
                        .replace(/[,٫]/g, '.')
                        .replace(/[^0-9.]/g, '')
                        .replace(/(\..*)\./g, '$1');
                      setEditFeeStr(normalized);
                    }}
                    placeholder="مثال: 50"
                    dir="ltr"
                    className="w-full px-3.5 py-2 text-sm font-mono-num text-right bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">خصم عمولة البنك من:</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditFeeSource('balance')}
                      className={`py-2 px-2.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        editFeeSource === 'balance'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      من الرصيد الأساسي
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditFeeSource('profit')}
                      className={`py-2 px-2.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        editFeeSource === 'profit'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      من الأرباح
                    </button>
                  </div>
                </div>
              </div>

              <input
                type="text"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="سبب التعديل (اختياري للتدقيق)..."
                className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              />

              <div className="p-2.5 rounded-lg bg-white border border-amber-200/80 text-xs text-slate-700 leading-relaxed">
                {editPreviewText}
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditFeeStr(fee > 0 ? String(fee / 100) : '');
                    setEditFeeSource(feeSource);
                    setEditReason('');
                    setError(null);
                    setMode('view');
                  }}
                  className="px-3.5 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={busy || !editFeeValid || !editChanged}
                  className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  {busy ? 'جارٍ الحفظ...' : hasFee ? 'حفظ تعديل عمولة البنك' : 'حفظ عمولة البنك'}
                </button>
              </div>
            </form>
          )}

          {tx.status === 'approved' && (
            <div className="border border-slate-200 rounded-xl p-4 space-y-2.5">
              <h3 className="font-bold text-slate-900">الأثر المالي قبل التحويل وبعده</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-2.5 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">رصيد الحساب المحدد</div>
                  <div className="font-mono-num mt-1">
                    {formatPiasters(tx.walletBalanceBeforePiasters)} ← <strong>{formatPiasters(tx.walletBalanceAfterPiasters)}</strong>
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">إجمالي الرصيد المتاح</div>
                  <div className="font-mono-num mt-1">
                    {formatPiasters(tx.totalBalanceBeforePiasters)} ← <strong>{formatPiasters(tx.totalBalanceAfterPiasters)}</strong>
                  </div>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg">
                  <div className="text-slate-500">إجمالي الوارد التراكمي وقتها</div>
                  <div className="font-mono-num mt-1 font-bold">{formatPiasters(tx.cumulativeIncomingAtTxPiasters)}</div>
                </div>
              </div>
              <p className="text-xs text-slate-600 pt-1 leading-relaxed">
                {tx.entryKind === 'reversal'
                  ? fee !== 0 && feeSource === 'profit'
                    ? `توضيح محاسبي: أعاد هذا القيد العكسي المبلغ المحول (${formatPiasters(Math.abs(tx.amountPiasters))}) إلى الرصيد الأساسي، وأعاد عمولة البنك (${formatPiasters(Math.abs(fee))}) إلى الربح المستحق (إجمالي المسترد للمحفظة: ${formatPiasters(Math.abs(tx.amountPiasters + fee))}).`
                    : `توضيح محاسبي: أعاد هذا القيد العكسي المبلغ المحول (${formatPiasters(Math.abs(tx.amountPiasters))})${
                        fee !== 0
                          ? ` + عمولة البنك (${formatPiasters(Math.abs(fee))}) = ${formatPiasters(Math.abs(tx.amountPiasters + fee))}`
                          : ''
                      } إلى الرصيد الأساسي.`
                  : fee !== 0 && feeSource === 'profit'
                  ? `توضيح محاسبي: تم سحب ${formatPiasters(tx.amountPiasters + fee)} فعلياً من المحفظة؛ منها ${formatPiasters(tx.amountPiasters)} (المبلغ المحول) من الرصيد الأساسي، و${formatPiasters(fee)} (عمولة البنك) خُصمت من الربح المستحق دون المساس بالرصيد الأساسي.`
                  : fee !== 0
                  ? `توضيح محاسبي: تم خصم المبلغ المحول (${formatPiasters(tx.amountPiasters)}) + عمولة البنك (${formatPiasters(fee)}) = ${formatPiasters(tx.amountPiasters + fee)} من الرصيد الأساسي فقط ولم يُخفض إجمالي الوارد أو الربح المستحق.`
                  : 'توضيح محاسبي: خفض هذا التحويل الرصيد الأساسي فقط ولم يخفض إجمالي الوارد أو الربح المستحق.'}
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600 border-t border-slate-200 pt-3">
            <div>سُجل بواسطة: <strong className="text-slate-900">{tx.createdByUsername}</strong> ({tx.createdAtCairo})</div>
            <div>اعتماد: {tx.approvedByUsername ? <strong className="text-slate-900">{tx.approvedByUsername} ({tx.approvedAtCairo})</strong> : 'بانتظار الاعتماد'}</div>
            {tx.notes && <div className="sm:col-span-2 text-slate-700">ملاحظات: {tx.notes}</div>}
          </div>

          {tx.attachmentData && (
            <div className="border border-slate-200 rounded-xl p-3">
              <img src={tx.attachmentData} alt="إيصال التحويل الصادر" className="max-h-72 rounded-lg border border-slate-200 object-contain mx-auto" />
            </div>
          )}

          {linkedReversal && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <div className="font-bold">تم عكس هذا التحويل بالقيد العكسي: {linkedReversal.txCode}</div>
              <div>السبب: {linkedReversal.reversalReason}</div>
            </div>
          )}

          {mode === 'reverse' && (
            <form onSubmit={handleReverse} className="border border-rose-200 bg-rose-50/50 rounded-xl p-4 space-y-3">
              <h4 className="font-bold text-rose-900 text-sm">إنشاء قيد عكسي للتحويل الصادر</h4>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="سبب القيد العكسي (إلزامي)..."
                className="w-full px-3.5 py-2 text-sm bg-white border border-rose-300 rounded-lg"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setMode('view')} className="px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
                  إلغاء
                </button>
                <button type="submit" disabled={busy} className="px-4 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer">
                  {busy ? 'جارٍ التنفيذ...' : 'تأكيد القيد العكسي'}
                </button>
              </div>
            </form>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              {canApprove && mode === 'view' && (
                <button
                  onClick={handleApprove}
                  disabled={busy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>اعتماد التحويل</span>
                </button>
              )}
              {canEditBankFee && mode === 'view' && (
                <button
                  type="button"
                  onClick={openBankFeeEditor}
                  className="px-3.5 py-2 text-xs font-medium text-amber-800 border border-amber-300 hover:bg-amber-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  {hasFee ? <Pencil className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{hasFee ? 'تعديل عمولة البنك' : 'إضافة عمولة البنك'}</span>
                </button>
              )}
              {canEditLimitWallet && mode === 'view' && (
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setEditWalletNumber(tx.limitWalletNumber || '');
                    setEditChannel(tx.channel);
                    setMode('editLimitWallet');
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Gauge className="w-3.5 h-3.5" />
                  <span>{tx.limitWalletNumber ? 'تعديل رقم المحفظة' : 'إضافة رقم المحفظة'}</span>
                </button>
              )}
              {canReverse && mode === 'view' && (
                <button
                  onClick={() => {
                    setError(null);
                    setMode('reverse');
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-rose-700 border border-rose-200 hover:bg-rose-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>إنشاء قيد عكسي</span>
                </button>
              )}
            </div>
            <button onClick={onClose} className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
