import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ImagePlus,
  Loader2,
  Plus,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getServiceIcon } from './PortalRequestForm';
import {
  compressReceiptImage,
  createPortalRequest,
  uploadPortalRequestProof,
} from './portalService';
import {
  DEFAULT_COMMISSION_PERCENT,
  DEFAULT_DISCLAIMER_TEXT,
  DEFAULT_MIN_AMOUNT_EGP,
  DEFAULT_MIN_COMMISSION_EGP,
  MAX_RECEIVER_ACCOUNTS,
  PORTAL_CURRENCIES,
  PORTAL_CURRENCY_LABELS,
  PORTAL_TRANSFER_TYPE_LABELS,
  getRequestReceivers,
  getServiceAvailableLimit,
  isWalletPairAllowed,
  type PortalCurrency,
  type PortalReceiverAccount,
  type PortalRequestDoc,
  type PortalServiceDoc,
  type PortalSettingsDoc,
  type PortalTransferType,
  type PortalUserDoc,
} from './types';

interface PortalExchangeWizardProps {
  user: PortalUserDoc | null;
  services: PortalServiceDoc[];
  settings: PortalSettingsDoc;
  preselectedService?: PortalTransferType;
  onRequireSignIn: () => Promise<PortalUserDoc | null>;
  onGoToMyRequests: () => void;
}

type WizardStep = 1 | 2 | 3 | 4;

const STEP_LABELS: Array<{ id: WizardStep; title: string }> = [
  { id: 1, title: 'اختيار القنوات' },
  { id: 2, title: 'بيانات التحويل' },
  { id: 3, title: 'المراجعة والعمولة' },
  { id: 4, title: 'صورة التحويل' },
];

function roundMoney(val: number): number {
  return Math.round(val * 100) / 100;
}

function fmtMoney(val: number): string {
  return val.toLocaleString('en-US', {
    minimumFractionDigits: val % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export const PortalExchangeWizard: React.FC<PortalExchangeWizardProps> = ({
  user,
  services,
  settings,
  preselectedService,
  onRequireSignIn,
  onGoToMyRequests,
}) => {
  const enabledServices = useMemo(() => services.filter((s) => s.isEnabled), [services]);

  const getInitialPair = (
    preferred?: PortalTransferType
  ): { from: PortalTransferType; to: PortalTransferType } => {
    const firstAvailable = enabledServices[0]?.shortCode || 'vodafone_cash';
    const from =
      preferred && enabledServices.some((s) => s.shortCode === preferred)
        ? preferred
        : enabledServices.some((s) => s.shortCode === 'vodafone_cash')
        ? 'vodafone_cash'
        : firstAvailable;
    const fromSvc = enabledServices.find((s) => s.shortCode === from);
    const alt =
      enabledServices.find(
        (s) => s.shortCode === 'instapay' && s.shortCode !== from && isWalletPairAllowed(fromSvc, s.shortCode)
      )?.shortCode ||
      enabledServices.find((s) => s.shortCode !== from && isWalletPairAllowed(fromSvc, s.shortCode))?.shortCode ||
      from;
    return { from, to: alt };
  };

  const initialPair = getInitialPair(preselectedService);
  const [step, setStep] = useState<WizardStep>(1);

  // Step 1 state
  const [fromType, setFromType] = useState<PortalTransferType>(initialPair.from);
  const [toType, setToType] = useState<PortalTransferType>(initialPair.to);
  const [amountInput, setAmountInput] = useState('');
  const [currency, setCurrency] = useState<PortalCurrency>('EGP');

  // Step 2 state
  const [senderAccount, setSenderAccount] = useState('');
  const [senderName, setSenderName] = useState('');
  const [receivers, setReceivers] = useState<Array<{ account: string; partyName: string; amount: string }>>([
    { account: '', partyName: '', amount: '' },
  ]);
  const [ownerPhone, setOwnerPhone] = useState(user?.phone || '');
  const [notes, setNotes] = useState('');
  const [acceptedDisclaimer, setAcceptedDisclaimer] = useState(false);

  // Step 3 & 4 state
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [createdReq, setCreatedReq] = useState<PortalRequestDoc | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [proofPreview, setProofPreview] = useState<string>('');
  const [proofRefNumber, setProofRefNumber] = useState('');
  const [proofNotes, setProofNotes] = useState('');
  const [compressingProof, setCompressingProof] = useState(false);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [proofSubmitted, setProofSubmitted] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const topRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (user?.phone && !ownerPhone) {
      setOwnerPhone(user.phone);
    }
  }, [user?.phone, ownerPhone]);

  useEffect(() => {
    if (preselectedService && enabledServices.some((s) => s.shortCode === preselectedService)) {
      setFromType(preselectedService);
      setToType((prev) => {
        if (prev !== preselectedService) return prev;
        return (
          enabledServices.find((s) => s.shortCode === 'instapay' && s.shortCode !== preselectedService)
            ?.shortCode ||
          enabledServices.find((s) => s.shortCode !== preselectedService)?.shortCode ||
          prev
        );
      });
    }
  }, [preselectedService, enabledServices]);

  const fromService = useMemo(
    () => enabledServices.find((s) => s.shortCode === fromType) || services.find((s) => s.shortCode === fromType),
    [enabledServices, services, fromType]
  );

  const toService = useMemo(
    () => enabledServices.find((s) => s.shortCode === toType) || services.find((s) => s.shortCode === toType),
    [enabledServices, services, toType]
  );

  const allowedTargetServices = useMemo(() => {
    return enabledServices.filter(
      (svc) => svc.shortCode !== fromType && isWalletPairAllowed(fromService, svc.shortCode)
    );
  }, [enabledServices, fromService, fromType]);

  // Keep toType valid whenever admin routing rules or fromType change
  useEffect(() => {
    if (allowedTargetServices.length === 0) return;
    if (!allowedTargetServices.some((s) => s.shortCode === toType)) {
      setToType(allowedTargetServices[0].shortCode);
    }
  }, [allowedTargetServices, toType]);

  const canSwapReverse = useMemo(() => {
    return toType !== fromType && isWalletPairAllowed(toService, fromType);
  }, [fromType, toType, toService]);

  const commissionPercent = useMemo(() => {
    const toPct = toService?.commissionPercent;
    const fromPct = fromService?.commissionPercent;
    const globalPct = settings.defaultCommissionPercent;
    if (typeof toPct === 'number' && !Number.isNaN(toPct)) return toPct;
    if (typeof fromPct === 'number' && !Number.isNaN(fromPct)) return fromPct;
    if (typeof globalPct === 'number' && !Number.isNaN(globalPct)) return globalPct;
    return DEFAULT_COMMISSION_PERCENT;
  }, [toService?.commissionPercent, fromService?.commissionPercent, settings.defaultCommissionPercent]);

  const minAmount = useMemo(() => {
    const destMin = toService?.minAmountValue;
    if (typeof destMin === 'number' && Number.isFinite(destMin) && destMin > 0) {
      return destMin;
    }
    if (currency !== 'EGP') return 1;
    const globalMin = settings.defaultMinAmountEgp;
    if (typeof globalMin === 'number' && globalMin > 0) return globalMin;
    return DEFAULT_MIN_AMOUNT_EGP;
  }, [currency, toService?.minAmountValue, settings.defaultMinAmountEgp]);

  const maxAvailableAmount = useMemo(
    () => getServiceAvailableLimit(toService),
    [toService]
  );

  const minCommissionEgp = useMemo(() => {
    const globalMinFee = settings.defaultMinCommissionEgp;
    if (typeof globalMinFee === 'number' && !Number.isNaN(globalMinFee) && globalMinFee >= 0) {
      return globalMinFee;
    }
    return DEFAULT_MIN_COMMISSION_EGP;
  }, [settings.defaultMinCommissionEgp]);

  const parsedAmount = Number(amountInput);
  const hasValidAmount = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const isOutOfStock = maxAvailableAmount !== null && maxAvailableAmount <= 0;
  const exceedsAvailable =
    hasValidAmount && maxAvailableAmount !== null && parsedAmount > maxAvailableAmount;
  const belowMinAmount = hasValidAmount && parsedAmount < minAmount;
  const rawPercentFee = hasValidAmount ? roundMoney((parsedAmount * commissionPercent) / 100) : 0;
  const minFeeApplies =
    hasValidAmount &&
    currency === 'EGP' &&
    commissionPercent > 0 &&
    minCommissionEgp > 0 &&
    rawPercentFee < minCommissionEgp;
  const feeAmount = minFeeApplies ? roundMoney(minCommissionEgp) : rawPercentFee;
  const netAmount = hasValidAmount ? Math.max(0, roundMoney(parsedAmount - feeAmount)) : 0;

  const disclaimerText = settings.disclaimerText?.trim() || DEFAULT_DISCLAIMER_TEXT;
  const availableLabel =
    toService?.availableAmountText?.trim() || 'متاح — يُؤكد الرصيد الفوري عند المراجعة';
  const dailyLimitLabel =
    toService?.dailyLimitText?.trim() ||
    toService?.maxAmountText?.trim() ||
    'حسب الحد اليومي المتاح للقناة';
  const executionTimeLabel =
    toService?.processingTime?.trim() || fromService?.processingTime?.trim() || '5 - 15 دقيقة';

  const goToStep = (next: WizardStep) => {
    setErrorMsg(null);
    setStep(next);
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSwapChannels = () => {
    if (!canSwapReverse) {
      setErrorMsg(
        `التحويل العكسي من ${toService?.name || PORTAL_TRANSFER_TYPE_LABELS[toType]} إلى ${fromService?.name || PORTAL_TRANSFER_TYPE_LABELS[fromType]} غير متاح حالياً.`
      );
      return;
    }
    setErrorMsg(null);
    setFromType(toType);
    setToType(fromType);
  };

  const handleSelectFrom = (type: PortalTransferType) => {
    setErrorMsg(null);
    setFromType(type);
    const nextFromSvc = enabledServices.find((s) => s.shortCode === type);
    const nextAllowed = enabledServices.filter(
      (s) => s.shortCode !== type && isWalletPairAllowed(nextFromSvc, s.shortCode)
    );
    if (nextAllowed.length > 0 && !nextAllowed.some((s) => s.shortCode === toType)) {
      setToType(nextAllowed[0].shortCode);
    }
  };

  const handleSelectTo = (type: PortalTransferType) => {
    if (!isWalletPairAllowed(fromService, type)) {
      setErrorMsg(
        `التبديل من ${fromService?.name || PORTAL_TRANSFER_TYPE_LABELS[fromType]} إلى ${PORTAL_TRANSFER_TYPE_LABELS[type]} غير متاح حالياً.`
      );
      return;
    }
    setErrorMsg(null);
    setToType(type);
  };

  const handleStep1Next = () => {
    if (!settings.isOpen) {
      setErrorMsg('استقبال الطلبات متوقف مؤقتاً في الوقت الحالي.');
      return;
    }
    if (user && !user.isActive) {
      setErrorMsg('تم إيقاف حسابك مؤقتاً. يرجى التواصل مع الإدارة.');
      return;
    }
    if (allowedTargetServices.length === 0) {
      setErrorMsg('لا توجد محافظ استلام مرتبطة بهذه القناة حالياً. يرجى اختيار قناة دفع أخرى.');
      return;
    }
    if (fromType === toType || !isWalletPairAllowed(fromService, toType)) {
      setErrorMsg('يرجى اختيار قناة استلام متاحة ومرتبطة بقناة الدفع المختارة.');
      return;
    }
    if (!hasValidAmount) {
      setErrorMsg('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    if (isOutOfStock) {
      setErrorMsg(
        `لا يوجد رصيد متوفر حالياً للاستلام عبر ${toService?.name || PORTAL_TRANSFER_TYPE_LABELS[toType]}.`
      );
      return;
    }
    if (exceedsAvailable && maxAvailableAmount !== null) {
      setErrorMsg(
        `لا يمكن تجاوز المبلغ المتوفر في ${toService?.name || PORTAL_TRANSFER_TYPE_LABELS[toType]} (${fmtMoney(maxAvailableAmount)} ${currency}).`
      );
      return;
    }
    if (parsedAmount < minAmount) {
      setErrorMsg(
        `أقل مبلغ مسموح للاستلام عبر ${toService?.name || PORTAL_TRANSFER_TYPE_LABELS[toType]} هو ${fmtMoney(minAmount)} ${currency === 'EGP' ? 'ج.م' : currency}.`
      );
      return;
    }
    if (currency === 'EGP' && parsedAmount <= feeAmount) {
      setErrorMsg(`المبلغ يجب أن يكون أكبر من الحد الأدنى للعمولة (${fmtMoney(feeAmount)} ج.م).`);
      return;
    }
    goToStep(2);
  };

  const anyReceiverAmountEntered = useMemo(
    () => receivers.length > 1 && receivers.some((r) => r.amount.trim() !== ''),
    [receivers]
  );

  const allocatedReceiversTotal = useMemo(
    () =>
      roundMoney(
        receivers.reduce((sum, r) => {
          const val = Number(r.amount);
          return sum + (Number.isFinite(val) && val > 0 ? val : 0);
        }, 0)
      ),
    [receivers]
  );

  const receiverSplitMatchesNet = useMemo(
    () => !anyReceiverAmountEntered || Math.abs(allocatedReceiversTotal - netAmount) <= 0.01,
    [anyReceiverAmountEntered, allocatedReceiversTotal, netAmount]
  );

  const handleAddReceiver = () => {
    setErrorMsg(null);
    setReceivers((prev) =>
      prev.length >= MAX_RECEIVER_ACCOUNTS
        ? prev
        : [...prev, { account: '', partyName: '', amount: '' }]
    );
  };

  const handleRemoveReceiver = (index: number) => {
    setErrorMsg(null);
    setReceivers((prev) => (prev.length <= 1 ? prev : prev.filter((_, idx) => idx !== index)));
  };

  const handleUpdateReceiver = (
    index: number,
    field: 'account' | 'partyName' | 'amount',
    value: string
  ) => {
    setErrorMsg(null);
    setReceivers((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row))
    );
  };

  const handleSplitReceiversEqually = () => {
    if (receivers.length <= 1 || netAmount <= 0) return;
    setErrorMsg(null);
    const count = receivers.length;
    const totalCents = Math.round(netAmount * 100);
    const baseCents = Math.floor(totalCents / count);
    const remainderCents = totalCents - baseCents * count;
    setReceivers((prev) =>
      prev.map((row, idx) => {
        const shareCents = baseCents + (idx === 0 ? remainderCents : 0);
        return { ...row, amount: String(roundMoney(shareCents / 100)) };
      })
    );
  };

  const handleStep2Next = (e: React.FormEvent) => {
    e.preventDefault();
    if (!senderAccount.trim()) {
      setErrorMsg('يرجى إدخال الرقم أو الحساب الذي سوف تحوّل منه.');
      return;
    }
    if (!senderName.trim()) {
      setErrorMsg('يرجى إدخال اسم صاحب الحساب الذي سوف يحوّل منه.');
      return;
    }
    if (receivers.length === 0) {
      setErrorMsg('يرجى إدخال رقم محفظة واحد على الأقل للاستلام.');
      return;
    }
    for (let i = 0; i < receivers.length; i++) {
      const item = receivers[i];
      const label = receivers.length > 1 ? ` (رقم الاستلام #${i + 1})` : '';
      if (!item.account.trim()) {
        setErrorMsg(`يرجى إدخال الرقم أو العنوان الذي سوف تستقبل عليه${label}.`);
        return;
      }
      if (!item.partyName.trim()) {
        setErrorMsg(`يرجى إدخال اسم صاحب الحساب الذي سوف يستقبل عليه${label}.`);
        return;
      }
    }
    if (receivers.length > 1 && anyReceiverAmountEntered) {
      for (let i = 0; i < receivers.length; i++) {
        const amt = Number(receivers[i].amount);
        if (!receivers[i].amount.trim() || !Number.isFinite(amt) || amt <= 0) {
          setErrorMsg(
            `عند تقسيم المبلغ، يرجى إدخال مبلغ صحيح أكبر من صفر لرقم الاستلام #${i + 1} (أو اترك جميع خانات المبلغ فارغة).`
          );
          return;
        }
      }
      if (Math.abs(allocatedReceiversTotal - netAmount) > 0.01) {
        setErrorMsg(
          `مجموع المبالغ الموزّعة (${fmtMoney(allocatedReceiversTotal)} ${currency}) لا يساوي صافي المبلغ المستحق (${fmtMoney(netAmount)} ${currency}).`
        );
        return;
      }
    }
    if (!acceptedDisclaimer) {
      setErrorMsg('يرجى الموافقة على التنويه وإخلاء المسؤولية قبل المتابعة.');
      return;
    }
    goToStep(3);
  };

  const handleConfirmRequest = async () => {
    setErrorMsg(null);
    let activeUser = user;
    if (!activeUser) {
      activeUser = await onRequireSignIn();
      if (!activeUser) return;
    }
    if (!activeUser.isActive) {
      setErrorMsg('تم إيقاف حسابك مؤقتاً. يرجى التواصل مع الإدارة.');
      return;
    }
    if (isOutOfStock || (maxAvailableAmount !== null && parsedAmount > maxAvailableAmount)) {
      setErrorMsg(
        `لا يمكن اعتماد الطلب لأن المبلغ يتجاوز الرصيد المتوفر حالياً في ${toService?.name || PORTAL_TRANSFER_TYPE_LABELS[toType]}.`
      );
      goToStep(1);
      return;
    }
    if (parsedAmount < minAmount) {
      setErrorMsg(
        `أقل مبلغ للاستلام عبر ${toService?.name || PORTAL_TRANSFER_TYPE_LABELS[toType]} هو ${fmtMoney(minAmount)} ${currency === 'EGP' ? 'ج.م' : currency}.`
      );
      goToStep(1);
      return;
    }

    const builtTargetAccounts: PortalReceiverAccount[] = receivers.map((row) => {
      const entry: PortalReceiverAccount = {
        account: row.account.trim().slice(0, 200),
        partyName: row.partyName.trim().slice(0, 120),
      };
      if (receivers.length > 1 && row.amount.trim() !== '') {
        const val = Number(row.amount);
        if (Number.isFinite(val) && val > 0) {
          entry.amount = roundMoney(val);
        }
      }
      return entry;
    });

    setSubmittingRequest(true);
    try {
      const created = await createPortalRequest(activeUser, {
        serviceType: fromType,
        serviceName: fromService?.name || PORTAL_TRANSFER_TYPE_LABELS[fromType],
        direction: 'exchange',
        amountValue: roundMoney(parsedAmount),
        currency,
        accountOrWallet: senderAccount,
        partyName: senderName,
        ownerPhone: ownerPhone || activeUser.phone || '',
        targetServiceType: toType,
        targetAccount: builtTargetAccounts[0]?.account || '',
        targetPartyName: builtTargetAccounts[0]?.partyName || '',
        targetAccounts: builtTargetAccounts,
        feePercent: commissionPercent,
        feeAmount,
        netAmount,
        notes,
      });
      setCreatedReq(created);
      setProofSubmitted(false);
      setProofPreview('');
      setProofRefNumber('');
      setProofNotes('');
      goToStep(4);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setErrorMsg(
        msg && !msg.startsWith('{')
          ? msg
          : 'تعذر اعتماد الطلب حالياً. تأكد من اتصالك بالإنترنت وحاول مرة أخرى.'
      );
    } finally {
      setSubmittingRequest(false);
    }
  };

  const handleProofFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setCompressingProof(true);
    try {
      const compressed = await compressReceiptImage(file);
      setProofPreview(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر قراءة صورة التحويل.');
    } finally {
      setCompressingProof(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmitProof = async () => {
    if (!createdReq) return;
    if (!proofPreview) {
      setErrorMsg('يرجى إرفاق صورة إيصال التحويل أولاً.');
      return;
    }
    setErrorMsg(null);
    setUploadingProof(true);
    try {
      const res = await uploadPortalRequestProof(createdReq.id, {
        proofImageData: proofPreview,
        referenceNumber: proofRefNumber,
        notes: proofNotes ? `${createdReq.notes ? createdReq.notes + ' | ' : ''}${proofNotes}` : createdReq.notes,
        proofSummary: proofRefNumber ? `تم إرفاق صورة الإيصال · مرجع ${proofRefNumber}` : 'تم إرفاق صورة الإيصال',
      });
      setCreatedReq((prev) =>
        prev
          ? {
              ...prev,
              proofImageData: proofPreview,
              proofUploadedAtCairo: res.uploadedAtCairo,
              referenceNumber: proofRefNumber || prev.referenceNumber,
            }
          : prev
      );
      setProofSubmitted(true);
      topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch {
      setErrorMsg('تعذر رفع صورة التحويل حالياً. يرجى إعادة المحاولة.');
    } finally {
      setUploadingProof(false);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleReset = () => {
    setCreatedReq(null);
    setProofSubmitted(false);
    setProofPreview('');
    setProofRefNumber('');
    setProofNotes('');
    setAmountInput('');
    setSenderAccount('');
    setSenderName('');
    setReceivers([{ account: '', partyName: '', amount: '' }]);
    setNotes('');
    setAcceptedDisclaimer(false);
    goToStep(1);
  };

  const FromIcon = getServiceIcon(fromType);
  const ToIcon = getServiceIcon(toType);

  return (
    <div ref={topRef} className="max-w-3xl mx-auto space-y-5">
      {/* Compact 4-step progress bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4">
        <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
          {STEP_LABELS.map((item) => {
            const isCurrent = step === item.id;
            const isDone = step > item.id || (step === 4 && proofSubmitted && item.id === 4);
            return (
              <div key={item.id} className="flex flex-col items-center text-center gap-1.5">
                <div
                  className={`w-full h-1.5 rounded-full transition-colors duration-200 ${
                    isDone || isCurrent ? 'bg-teal-700' : 'bg-slate-200'
                  }`}
                />
                <div
                  className={`flex items-center gap-1 text-[11px] sm:text-xs font-semibold leading-tight ${
                    isCurrent
                      ? 'text-teal-800 dark:text-teal-300'
                      : isDone
                      ? 'text-slate-700'
                      : 'text-slate-400'
                  }`}
                >
                  {isDone && !isCurrent ? (
                    <Check className="w-3 h-3 text-teal-700 shrink-0" />
                  ) : (
                    <span className="font-mono-num">{item.id}.</span>
                  )}
                  <span className="truncate">{item.title}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {!settings.isOpen && (
        <div className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-sm">
          استقبال طلبات التبديل الجديدة متوقف مؤقتاً حالياً. يمكنك الاطلاع على القنوات والعمولة والعودة لاحقاً.
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-sm flex items-start gap-2.5 animate-portal-step">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* ==================== STEP 1: SELECT CHANNELS & AMOUNT ==================== */}
      {step === 1 && (
        <div key="step-1" className="bg-white border border-slate-200 rounded-xl p-5 sm:p-7 space-y-6 animate-portal-step">
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-xl font-bold font-display text-slate-900">تبديل بين العملات والقنوات</h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                اختر القناة التي ستدفع منها (يمين) والقناة التي ستستلم عليها (يسار).
              </p>
            </div>
            <span className="text-xs font-medium text-teal-800 dark:text-teal-300 bg-teal-50/80 dark:bg-teal-950/40 px-2.5 py-1 rounded-lg self-start sm:self-auto">
              العمولة <span className="font-mono-num font-bold">{commissionPercent}%</span>
              {currency === 'EGP' && commissionPercent > 0 && minCommissionEgp > 0 && (
                <span>
                  {' '}· حد أدنى <span className="font-mono-num font-bold">{fmtMoney(minCommissionEgp)}</span> ج.م
                </span>
              )}
            </span>
          </div>

          {/* Symmetric Right / Left Channel Pickers */}
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-4 items-start">
            {/* RIGHT: سوف تدفع عبر */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-sm font-bold text-slate-900">سوف تدفع عبر</label>
                <span className="text-[11px] text-slate-500">المُرسَل منه</span>
              </div>
              <select
                value={fromType}
                onChange={(e) => handleSelectFrom(e.target.value as PortalTransferType)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900"
              >
                {enabledServices.map((svc) => (
                  <option key={svc.id} value={svc.shortCode}>
                    {svc.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-1.5">
                {enabledServices.map((svc) => {
                  const Icon = getServiceIcon(svc.shortCode);
                  const active = fromType === svc.shortCode;
                  return (
                    <button
                      key={`from-${svc.id}`}
                      type="button"
                      onClick={() => handleSelectFrom(svc.shortCode)}
                      className={`px-2.5 py-2 rounded-lg border text-right flex items-center gap-2 transition cursor-pointer ${
                        active
                          ? 'border-teal-700 bg-teal-50/80 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 font-semibold'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-teal-700' : 'text-slate-400'}`} />
                      <span className="text-xs truncate">{svc.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* SWAP BUTTON */}
            <div className="flex md:flex-col items-center justify-center md:pt-8">
              <button
                type="button"
                onClick={handleSwapChannels}
                title={canSwapReverse ? 'تبديل القناتين' : 'التحويل العكسي غير متاح بين هاتين القناتين'}
                aria-label="تبديل القناتين"
                className={`w-10 h-10 rounded-full border flex items-center justify-center transition ${
                  canSwapReverse
                    ? 'border-slate-200 bg-slate-50 hover:bg-teal-700 hover:border-teal-700 hover:text-white text-slate-700 cursor-pointer'
                    : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed opacity-70'
                }`}
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>

            {/* LEFT: سوف تستلم عبر */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-sm font-bold text-slate-900">سوف تستلم عبر</label>
                <span className="text-[11px] text-slate-500">المُستقبَل عليه</span>
              </div>
              {allowedTargetServices.length === 0 ? (
                <div className="h-11 px-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs flex items-center">
                  لا توجد قنوات استلام متاحة لهذه المحفظة حالياً
                </div>
              ) : (
                <select
                  value={toType}
                  onChange={(e) => handleSelectTo(e.target.value as PortalTransferType)}
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-900"
                >
                  {allowedTargetServices.map((svc) => (
                    <option key={svc.id} value={svc.shortCode}>
                      {svc.name}
                    </option>
                  ))}
                </select>
              )}
              <div className="grid grid-cols-2 gap-1.5">
                {enabledServices.map((svc) => {
                  const Icon = getServiceIcon(svc.shortCode);
                  const allowed = svc.shortCode !== fromType && isWalletPairAllowed(fromService, svc.shortCode);
                  const active = allowed && toType === svc.shortCode;
                  return (
                    <button
                      key={`to-${svc.id}`}
                      type="button"
                      disabled={!allowed}
                      onClick={() => handleSelectTo(svc.shortCode)}
                      title={
                        svc.shortCode === fromType
                          ? 'نفس قناة الدفع'
                          : !allowed
                          ? `غير متاح مع ${fromService?.name || PORTAL_TRANSFER_TYPE_LABELS[fromType]}`
                          : svc.name
                      }
                      className={`px-2.5 py-2 rounded-lg border text-right flex items-center justify-between gap-1.5 transition ${
                        !allowed
                          ? 'border-slate-200/70 bg-slate-100/80 text-slate-400 cursor-not-allowed opacity-70'
                          : active
                          ? 'border-teal-700 bg-teal-50/80 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200 font-semibold cursor-pointer'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-teal-700' : 'text-slate-400'}`} />
                        <span className={`text-xs truncate ${!allowed && svc.shortCode !== fromType ? 'line-through' : ''}`}>
                          {svc.name}
                        </span>
                      </span>
                      {!allowed && svc.shortCode !== fromType && (
                        <span className="text-[10px] text-rose-600/80 shrink-0">غير متاح</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Live Availability & Limit Panel for Selected Destination Channel */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <ToIcon className="w-4 h-4 text-teal-700" />
              <span>تفاصيل التوفر لـ {toService?.name || PORTAL_TRANSFER_TYPE_LABELS[toType]}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">المتوفر الحالي</div>
                <div className="text-sm font-bold text-slate-900 mt-1">{availableLabel}</div>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">الحد المسموح المتوفر الحالي</div>
                <div className="text-sm font-bold text-slate-900 mt-1">{dailyLimitLabel}</div>
              </div>
              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <div className="text-[11px] text-slate-500">العمولة وأقل مبلغ</div>
                <div className="text-sm font-bold text-teal-800 dark:text-teal-300 mt-1 font-mono-num">
                  {commissionPercent}% · {currency === 'EGP' ? `${fmtMoney(minAmount)} ج.م` : `${fmtMoney(minAmount)} ${currency}`}
                </div>
                {currency === 'EGP' && commissionPercent > 0 && minCommissionEgp > 0 && (
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    الحد الأدنى للعمولة: <span className="font-mono-num font-semibold">{fmtMoney(minCommissionEgp)} ج.م</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Amount + Currency + Live Commission Calculation */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-sm font-bold text-slate-900 mb-1.5">
                المبلغ المراد تحويله
                <span className="text-xs font-normal text-slate-500 mr-2">
                  (أقل مبلغ للاستلام {fmtMoney(minAmount)} {currency === 'EGP' ? 'ج.م' : currency})
                </span>
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                value={amountInput}
                onChange={(e) => {
                  setErrorMsg(null);
                  setAmountInput(e.target.value);
                }}
                placeholder={`أدخل المبلغ (الحد الأدنى ${fmtMoney(minAmount)}${maxAvailableAmount !== null ? ` — المتاح ${fmtMoney(maxAvailableAmount)}` : ''})`}
                className={`w-full h-12 px-4 rounded-lg border bg-white text-base font-bold font-mono-num text-slate-900 ${
                  exceedsAvailable || isOutOfStock || belowMinAmount
                    ? 'border-rose-400 focus:ring-rose-200'
                    : 'border-slate-300'
                }`}
              />
              {maxAvailableAmount !== null && !isOutOfStock && !exceedsAvailable && (
                <div className="text-[11px] text-slate-500 mt-1">
                  الحد الأقصى المتوفر الآن في {toService?.name}:{' '}
                  <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                    {fmtMoney(maxAvailableAmount)} {currency}
                  </span>
                </div>
              )}
              {isOutOfStock && (
                <div className="text-xs font-semibold text-rose-700 dark:text-rose-400 mt-1">
                  لا يوجد رصيد متوفر حالياً للاستلام عبر {toService?.name}. يرجى اختيار محفظة أخرى.
                </div>
              )}
              {exceedsAvailable && maxAvailableAmount !== null && !isOutOfStock && (
                <div className="text-xs font-semibold text-rose-700 dark:text-rose-400 mt-1">
                  تجاوزت المبلغ المتوفر ({fmtMoney(maxAvailableAmount)} {currency}). لا يمكن المتابعة بمبلغ أكبر.
                </div>
              )}
              {belowMinAmount && !exceedsAvailable && !isOutOfStock && (
                <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 mt-1">
                  أقل مبلغ للاستلام عبر {toService?.name} هو {fmtMoney(minAmount)} {currency === 'EGP' ? 'ج.م' : currency}.
                </div>
              )}
            </div>
            <div>
              <label className="block text-sm font-bold text-slate-900 mb-1.5">العملة</label>
              <select
                value={currency}
                onChange={(e) => {
                  setErrorMsg(null);
                  setCurrency(e.target.value as PortalCurrency);
                }}
                className="w-full h-12 px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900"
              >
                {PORTAL_CURRENCIES.map((cur) => (
                  <option key={cur} value={cur}>
                    {PORTAL_CURRENCY_LABELS[cur]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Breakdown */}
          <div className="rounded-xl border border-teal-200 dark:border-teal-800/60 bg-teal-50/50 dark:bg-teal-950/30 p-4 space-y-2 text-sm">
            <div className="flex items-center justify-between text-slate-700">
              <span>المبلغ الذي ستدفعه ({fromService?.name})</span>
              <span className="font-mono-num font-semibold text-slate-900">
                {hasValidAmount ? `${fmtMoney(parsedAmount)} ${currency}` : `0 ${currency}`}
              </span>
            </div>
            <div className="flex items-start justify-between gap-2 text-slate-700">
              <div>
                <span>
                  {minFeeApplies
                    ? `العمولة (حد أدنى ${fmtMoney(minCommissionEgp)} ج.م)`
                    : `العمولة (${commissionPercent}%)`}
                </span>
                {minFeeApplies ? (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    نسبة {commissionPercent}% = <span className="font-mono-num">{fmtMoney(rawPercentFee)}</span> ج.م، ويُطبّق الحد الأدنى{' '}
                    <span className="font-mono-num font-semibold">{fmtMoney(minCommissionEgp)}</span> ج.م
                  </div>
                ) : (
                  currency === 'EGP' &&
                  commissionPercent > 0 &&
                  minCommissionEgp > 0 && (
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      الحد الأدنى للعمولة <span className="font-mono-num">{fmtMoney(minCommissionEgp)}</span> ج.م
                    </div>
                  )
                )}
              </div>
              <span className="font-mono-num font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                {hasValidAmount ? `- ${fmtMoney(feeAmount)} ${currency}` : `0 ${currency}`}
              </span>
            </div>
            <div className="pt-2 border-t border-teal-200/80 dark:border-teal-800/50 flex items-center justify-between">
              <span className="font-bold text-slate-900">صافي المبلغ الذي ستستلمه ({toService?.name})</span>
              <span className="font-mono-num text-lg font-bold text-teal-800 dark:text-teal-300">
                {hasValidAmount ? `${fmtMoney(netAmount)} ${currency}` : `0 ${currency}`}
              </span>
            </div>
            <div className="text-xs text-slate-500 flex items-center gap-1.5 pt-1">
              <Clock className="w-3.5 h-3.5" />
              وقت التنفيذ المتوقع: <span className="font-semibold text-slate-700">{executionTimeLabel}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleStep1Next}
            disabled={
              !settings.isOpen ||
              allowedTargetServices.length === 0 ||
              isOutOfStock ||
              exceedsAvailable ||
              (Boolean(user) && !user?.isActive)
            }
            className="w-full h-12 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span>موافق ومتابعة إدخال البيانات</span>
            <ArrowLeft className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ==================== STEP 2: SENDER & RECEIVER DETAILS ==================== */}
      {step === 2 && (
        <form
          key="step-2"
          onSubmit={handleStep2Next}
          className="bg-white border border-slate-200 rounded-xl p-5 sm:p-7 space-y-5 animate-portal-step"
        >
          {/* Compact summary bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs sm:text-sm">
            <div className="flex flex-wrap items-center gap-2 text-slate-800">
              <span className="font-bold">{fromService?.name}</span>
              <ArrowLeft className="w-3.5 h-3.5 text-teal-700" />
              <span className="font-bold">{toService?.name}</span>
              <span aria-hidden="true" className="text-slate-300">|</span>
              <span className="font-mono-num font-bold text-slate-900">
                {fmtMoney(parsedAmount)} {currency}
              </span>
              <span className="text-slate-500">
                (صافي: <span className="font-mono-num font-bold text-teal-800 dark:text-teal-300">{fmtMoney(netAmount)} {currency}</span>)
              </span>
            </div>
            <button
              type="button"
              onClick={() => goToStep(1)}
              className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
            >
              تعديل
            </button>
          </div>

          <div>
            <h2 className="text-lg font-bold font-display text-slate-900">أدخل بيانات التحويل بدقة</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              بيانات الرقم والاسم لكل من الحساب الذي ستحول منه والحساب الذي ستستقبل عليه.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            {/* Sender Party */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <FromIcon className="w-4 h-4 text-teal-700" />
                <span>سوف تحوّل من ({fromService?.name})</span>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  الرقم / المحفظة / الحساب الذي سوف تحوّل منه *
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={senderAccount}
                  onChange={(e) => setSenderAccount(e.target.value)}
                  placeholder="مثال: 010xxxxxxxx أو عنوان المحفظة"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  باسم من (اسم صاحب الحساب المُحول منه) *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={senderName}
                  onChange={(e) => setSenderName(e.target.value)}
                  placeholder="الاسم الكامل كما هو مسجل"
                  className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                />
              </div>
            </div>

            {/* Receiver Party (supports multiple wallets) */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <ToIcon className="w-4 h-4 text-teal-700 shrink-0" />
                  <span>سوف تستقبل على ({toService?.name})</span>
                </div>
                {receivers.length > 1 && (
                  <span className="text-[11px] font-semibold text-teal-800 dark:text-teal-300 font-mono-num shrink-0">
                    {receivers.length} أرقام
                  </span>
                )}
              </div>

              <div className="space-y-3">
                {receivers.map((row, idx) => (
                  <div
                    key={`recv-row-${idx}`}
                    className={
                      receivers.length > 1
                        ? 'rounded-lg border border-slate-200 bg-white p-3 space-y-2.5'
                        : 'space-y-3'
                    }
                  >
                    {receivers.length > 1 && (
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-700 font-mono-num">
                          محفظة الاستلام #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveReceiver(idx)}
                          className="inline-flex items-center gap-1 text-[11px] text-rose-700 hover:text-rose-800 cursor-pointer"
                          title="حذف رقم الاستلام"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          حذف
                        </button>
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        الرقم / الحساب / العنوان الذي سوف تستقبل عليه *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={200}
                        value={row.account}
                        onChange={(e) => handleUpdateReceiver(idx, 'account', e.target.value)}
                        placeholder="مثال: name@instapay أو رقم المحفظة"
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        باسم من (اسم صاحب الحساب المُستقبِل) *
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={120}
                        value={row.partyName}
                        onChange={(e) => handleUpdateReceiver(idx, 'partyName', e.target.value)}
                        placeholder="الاسم الكامل للمستفيد"
                        className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                      />
                    </div>
                    {receivers.length > 1 && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          المبلغ لهذا الرقم ({currency}) — اختياري لتقسيم الصافي
                        </label>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min={0}
                          value={row.amount}
                          onChange={(e) => handleUpdateReceiver(idx, 'amount', e.target.value)}
                          placeholder={`اتركه فارغاً أو أدخل حصة من ${fmtMoney(netAmount)}`}
                          className="w-full h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-mono-num"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {receivers.length > 1 && (
                <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-600">
                      صافي للتوزيع:{' '}
                      <strong className="font-mono-num text-slate-900">
                        {fmtMoney(netAmount)} {currency}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={handleSplitReceiversEqually}
                      className="text-teal-700 hover:underline font-semibold cursor-pointer"
                    >
                      توزيع بالتساوي
                    </button>
                  </div>
                  {anyReceiverAmountEntered && (
                    <div
                      className={`font-semibold font-mono-num ${
                        receiverSplitMatchesNet
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      مجموع الموزّع: {fmtMoney(allocatedReceiversTotal)} / {fmtMoney(netAmount)} {currency}
                      {receiverSplitMatchesNet ? ' — مطابق' : ' — غير مطابق للصافي'}
                    </div>
                  )}
                </div>
              )}

              {receivers.length < MAX_RECEIVER_ACCOUNTS ? (
                <button
                  type="button"
                  onClick={handleAddReceiver}
                  className="w-full h-9 rounded-lg border border-dashed border-teal-600/60 bg-white hover:bg-teal-50/60 dark:hover:bg-teal-950/30 text-teal-800 dark:text-teal-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  إضافة رقم محفظة آخر للاستلام
                </button>
              ) : (
                <p className="text-[11px] text-slate-500 text-center">
                  تم الوصول إلى الحد الأقصى ({MAX_RECEIVER_ACCOUNTS} أرقام استلام).
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                رقم واتساب / هاتف للتواصل (اختياري)
              </label>
              <input
                type="tel"
                maxLength={40}
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                placeholder="01xxxxxxxxx"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                ملاحظات إضافية (اختياري)
              </label>
              <input
                type="text"
                maxLength={400}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="أي تفاصيل أخرى تود إضافتها"
                className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm"
              />
            </div>
          </div>

          {/* Disclaimer & Waiver */}
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-3">
            <div className="flex items-start gap-2.5 text-amber-950 text-xs sm:text-sm leading-relaxed">
              <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <p>{disclaimerText}</p>
            </div>
            <label className="flex items-start gap-2.5 text-xs font-semibold text-amber-950 cursor-pointer pt-1 border-t border-amber-200/80">
              <input
                type="checkbox"
                checked={acceptedDisclaimer}
                onChange={(e) => setAcceptedDisclaimer(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-teal-700 shrink-0"
              />
              <span>
                راجعت جميع الأرقام والأسماء جيداً، وأوافق على إخلاء المسؤولية عن أي خطأ في الأرقام من طرفي.
              </span>
            </label>
          </div>

          <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => goToStep(1)}
              className="h-11 px-5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowRight className="w-4 h-4" />
              رجوع
            </button>
            <button
              type="submit"
              className="flex-1 h-11 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <span>مراجعة الطلب والعمولة</span>
              <ArrowLeft className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {/* ==================== STEP 3: REVIEW & CONFIRM ==================== */}
      {step === 3 && (
        <div key="step-3" className="bg-white border border-slate-200 rounded-xl p-5 sm:p-7 space-y-5 animate-portal-step">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-lg font-bold font-display text-slate-900">مراجعة نهائية قبل الاعتماد</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              تأكد من صحة الأرقام والأسماء والعمولة ووقت التنفيذ قبل اعتماد الطلب.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1">
              <div className="text-xs text-slate-500">سوف تحوّل من</div>
              <div className="font-bold text-slate-900">{fromService?.name}</div>
              <div className="font-mono-num text-xs text-slate-800 break-all">{senderAccount}</div>
              <div className="text-xs text-slate-600">باسم: {senderName}</div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>سوف تستقبل على</span>
                {receivers.length > 1 && (
                  <span className="font-mono-num font-semibold text-teal-800 dark:text-teal-300">
                    {receivers.length} أرقام
                  </span>
                )}
              </div>
              <div className="font-bold text-slate-900">{toService?.name}</div>
              <div className="space-y-1.5">
                {receivers.map((row, idx) => {
                  const amtNum = Number(row.amount);
                  const hasAmt = receivers.length > 1 && row.amount.trim() !== '' && Number.isFinite(amtNum) && amtNum > 0;
                  return (
                    <div
                      key={`rev-row-${idx}`}
                      className={
                        receivers.length > 1
                          ? 'p-2 rounded bg-white border border-slate-200 text-xs space-y-0.5'
                          : 'space-y-0.5'
                      }
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-num text-xs text-slate-900 break-all">
                          {receivers.length > 1 ? `#${idx + 1}: ` : ''}
                          {row.account}
                        </span>
                        {hasAmt && (
                          <span className="font-mono-num font-bold text-teal-800 dark:text-teal-300 shrink-0">
                            {fmtMoney(amtNum)} {currency}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600">باسم: {row.partyName}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-sm">
            <div className="p-3.5 flex items-center justify-between">
              <span className="text-slate-600">المبلغ المُرسل</span>
              <span className="font-mono-num font-bold text-slate-900">
                {fmtMoney(parsedAmount)} {currency}
              </span>
            </div>
            <div className="p-3.5 flex items-start justify-between gap-2">
              <div>
                <span className="text-slate-600">
                  {minFeeApplies
                    ? `العمولة (حد أدنى ${fmtMoney(minCommissionEgp)} ج.م)`
                    : `العمولة (${commissionPercent}%)`}
                </span>
                {minFeeApplies && (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    نسبة {commissionPercent}% أقل من {fmtMoney(minCommissionEgp)} ج.م، فتم تطبيق الحد الأدنى.
                  </div>
                )}
              </div>
              <span className="font-mono-num font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                - {fmtMoney(feeAmount)} {currency}
              </span>
            </div>
            <div className="p-3.5 flex items-center justify-between bg-teal-50/50 dark:bg-teal-950/30">
              <span className="font-bold text-slate-900">صافي المبلغ المستحق لك</span>
              <span className="font-mono-num text-lg font-bold text-teal-800 dark:text-teal-300">
                {fmtMoney(netAmount)} {currency}
              </span>
            </div>
            <div className="p-3.5 flex items-center justify-between">
              <span className="text-slate-600 inline-flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-teal-700" />
                وقت التنفيذ المتوقع
              </span>
              <span className="font-semibold text-slate-900">{executionTimeLabel}</span>
            </div>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 flex items-start gap-2 leading-relaxed">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>{disclaimerText}</span>
          </div>

          {!user && (
            <p className="text-xs text-slate-600 text-center">
              عند الضغط على «اعتماد الطلب» سيُطلب منك تسجيل الدخول بحساب Google لحفظ طلبك ومتابعته فوراً.
            </p>
          )}

          <div className="flex flex-col-reverse sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => goToStep(2)}
              disabled={submittingRequest}
              className="h-11 px-5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <ArrowRight className="w-4 h-4" />
              تعديل البيانات
            </button>
            <button
              type="button"
              onClick={handleConfirmRequest}
              disabled={submittingRequest}
              className="flex-1 h-12 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-60"
            >
              {submittingRequest ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  جارٍ اعتماد الطلب...
                </>
              ) : (
                <>
                  <span>اعتماد الطلب والانتقال لصورة التحويل</span>
                  <ArrowLeft className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ==================== STEP 4: UPLOAD RECEIPT & WAIT ==================== */}
      {step === 4 && createdReq && (
        <div key="step-4" className="bg-white border border-slate-200 rounded-xl p-5 sm:p-7 space-y-5 animate-portal-step">
          {proofSubmitted ? (
            <div className="text-center space-y-4 py-4">
              <div className="w-14 h-14 rounded-full bg-emerald-50 text-emerald-700 mx-auto flex items-center justify-center">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-xl font-bold font-display text-slate-900">
                  تم استلام صورة التحويل بنجاح
                </h2>
                <p className="text-sm font-semibold text-teal-800 dark:text-teal-300">
                  انتظر قليلاً — جاري التأكد من التحويل وإرسال المبلغ إليك
                </p>
                <p className="text-xs text-slate-500">
                  وقت التنفيذ المتوقع: {executionTimeLabel}
                </p>
              </div>

              <div className="max-w-sm mx-auto rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">الرقم المرجعي</span>
                  <span className="font-mono-num font-bold text-slate-900">{createdReq.refCode}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">صافي المبلغ المستحق</span>
                  <span className="font-mono-num font-bold text-teal-800 dark:text-teal-300">
                    {fmtMoney(createdReq.netAmount ?? netAmount)} {createdReq.currency}
                  </span>
                </div>
              </div>

              {proofPreview && (
                <img
                  src={proofPreview}
                  alt="صورة التحويل المرفقة"
                  className="max-h-52 mx-auto rounded-lg border border-slate-200 object-contain"
                />
              )}

              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 text-right leading-relaxed max-w-lg mx-auto">
                {disclaimerText}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onGoToMyRequests}
                  className="px-6 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold cursor-pointer"
                >
                  متابعة طلباتي
                </button>
                <button
                  type="button"
                  onClick={handleReset}
                  className="px-5 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium cursor-pointer"
                >
                  عملية تبديل جديدة
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-lg font-bold font-display text-slate-900">أرسل صورة التحويل</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    تم حفظ طلبك بنجاح. أرفق صورة إيصال التحويل ثم انتظر التأكيد وإرسال المبلغ.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('ref', createdReq.refCode)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-mono-num font-bold text-slate-900 cursor-pointer self-start"
                >
                  <span>{createdReq.refCode}</span>
                  {copiedKey === 'ref' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </button>
              </div>

              {/* Where to transfer */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs sm:text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">
                    المبلغ المطلوب تحويله عبر <strong className="text-slate-900">{fromService?.name}</strong>
                  </span>
                  <span className="font-mono-num font-bold text-slate-900">
                    {fmtMoney(createdReq.amountValue)} {createdReq.currency}
                  </span>
                </div>

                {fromService?.receivingAccount?.trim() ? (
                  <div className="flex items-center justify-between gap-2 p-3 rounded-lg bg-white border border-slate-200">
                    <div>
                      <div className="text-[11px] text-slate-500">حوّل المبلغ إلى حسابنا:</div>
                      <div className="font-mono-num font-bold text-slate-900 text-sm break-all mt-0.5">
                        {fromService.receivingAccount}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy('recv', fromService.receivingAccount || '')}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'recv' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          تم النسخ
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          نسخ
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600 leading-relaxed">
                    حوّل المبلغ إلى الحساب المعتمد من الإدارة (أو انتظر رد المشرف برقم الحساب في «طلباتي»)، ثم أرفق صورة التحويل هنا.
                  </p>
                )}

                <div className="text-xs text-slate-600 space-y-1">
                  <div>
                    ستستلم صافي:{' '}
                    <span className="font-mono-num font-bold text-teal-800 dark:text-teal-300">
                      {fmtMoney(createdReq.netAmount ?? netAmount)} {createdReq.currency}
                    </span>{' '}
                    على <strong className="text-slate-900">{toService?.name}</strong> ({executionTimeLabel})
                  </div>
                  {(() => {
                    const list = getRequestReceivers(createdReq);
                    if (list.length <= 1) return null;
                    return (
                      <div className="pt-1 space-y-1">
                        <div className="font-semibold text-slate-700">
                          أرقام الاستلام المسجلة ({list.length}):
                        </div>
                        {list.map((r, i) => (
                          <div key={`step4-r-${i}`} className="font-mono-num text-[11px] text-slate-700 flex flex-wrap items-center gap-x-2">
                            <span>#{i + 1}: {r.account}</span>
                            <span className="font-sans text-slate-500">({r.partyName})</span>
                            {typeof r.amount === 'number' && r.amount > 0 && (
                              <span className="font-semibold text-teal-800 dark:text-teal-300">
                                {fmtMoney(r.amount)} {createdReq.currency}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Receipt Image Picker */}
              <div className="space-y-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleProofFileChange}
                  className="hidden"
                />

                {proofPreview ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
                    <img
                      src={proofPreview}
                      alt="معاينة صورة التحويل"
                      className="max-h-64 mx-auto rounded-lg object-contain bg-white border border-slate-200"
                    />
                    <div className="flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
                      >
                        تغيير الصورة
                      </button>
                      <button
                        type="button"
                        onClick={() => setProofPreview('')}
                        className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        حذف
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={compressingProof}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full rounded-xl border-2 border-dashed border-slate-300 hover:border-teal-600 bg-slate-50/70 hover:bg-teal-50/30 p-8 flex flex-col items-center justify-center gap-2 text-center transition cursor-pointer disabled:opacity-60"
                  >
                    {compressingProof ? (
                      <>
                        <Loader2 className="w-7 h-7 text-teal-700 animate-spin" />
                        <span className="text-sm font-semibold text-slate-700">جارٍ تجهيز وضغط الصورة...</span>
                      </>
                    ) : (
                      <>
                        <ImagePlus className="w-8 h-8 text-teal-700" />
                        <span className="text-sm font-bold text-slate-900">اضغط لاختيار صورة إيصال التحويل</span>
                        <span className="text-xs text-slate-500">JPG أو PNG أو WebP — يتم ضغطها تلقائياً لسرعة الرفع</span>
                      </>
                    )}
                  </button>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      رقم مرجع العملية (اختياري)
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={proofRefNumber}
                      onChange={(e) => setProofRefNumber(e.target.value)}
                      placeholder="رقم العملية في رسالة التحويل"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      ملاحظة إضافية (اختياري)
                    </label>
                    <input
                      type="text"
                      maxLength={300}
                      value={proofNotes}
                      onChange={(e) => setProofNotes(e.target.value)}
                      placeholder="أي تفاصيل عن التحويل"
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm"
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 leading-relaxed flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>{disclaimerText}</span>
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={onGoToMyRequests}
                  className="h-11 px-4 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  سأرفع الصورة لاحقاً من طلباتي
                </button>
                <button
                  type="button"
                  onClick={handleSubmitProof}
                  disabled={!proofPreview || uploadingProof}
                  className="flex-1 h-12 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
                >
                  {uploadingProof ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      جارٍ إرسال صورة التحويل...
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" />
                      <span>إرسال صورة التحويل وتأكيد العملية</span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
