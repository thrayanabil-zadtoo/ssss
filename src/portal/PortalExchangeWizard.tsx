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
  Landmark,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getServiceIcon } from './PortalRequestForm';
import {
  compressReceiptImage,
  createPortalRequest,
  fetchLiveFxRates,
  uploadPortalRequestProof,
  type LiveFxRates,
} from './portalService';
import {
  BANK_PALESTINE_COMMISSION_PERCENT,
  DEFAULT_COMMISSION_PERCENT,
  DEFAULT_DISCLAIMER_TEXT,
  DEFAULT_ILS_TO_EGP_RATE,
  DEFAULT_MIN_AMOUNT_EGP,
  DEFAULT_MIN_COMMISSION_EGP,
  DEFAULT_USD_TO_EGP_RATE,
  MAX_RECEIVER_ACCOUNTS,
  PORTAL_BANK_CURRENCIES,
  PORTAL_BANK_CURRENCY_LABELS,
  PORTAL_BOP_METHOD_LABELS,
  PORTAL_CURRENCIES,
  PORTAL_CURRENCY_LABELS,
  PORTAL_TRANSFER_TYPE_LABELS,
  USDT_TO_EGP_COMMISSION_PERCENT,
  WALLET_TO_INSTAPAY_COMMISSION_PERCENT,
  WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP,
  WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP,
  getBankCrossCurrencyMode,
  getBankNameForCurrency,
  getRequestReceivers,
  getServiceAvailableLimit,
  isWalletPairAllowed,
  isWalletToInstapayPair,
  type PortalBankCurrency,
  type PortalBopMethod,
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
  const [fromBankCurrency, setFromBankCurrency] = useState<PortalBankCurrency>('EGP');
  const [fromBankMethod, setFromBankMethod] = useState<PortalBopMethod>('account');
  const [toBankCurrency, setToBankCurrency] = useState<PortalBankCurrency>('USD');
  const [toBankMethod, setToBankMethod] = useState<PortalBopMethod>('account');
  const [amountInput, setAmountInput] = useState('');
  const [currency, setCurrency] = useState<PortalCurrency>('EGP');

  // Live FX state
  const [fxRates, setFxRates] = useState<LiveFxRates>({
    usdToEgp: DEFAULT_USD_TO_EGP_RATE,
    ilsToEgp: DEFAULT_ILS_TO_EGP_RATE,
    updatedAtMs: 0,
    isLive: false,
  });
  const [loadingFx, setLoadingFx] = useState(false);

  const loadFxRates = useCallback(async (force = false) => {
    setLoadingFx(true);
    try {
      const data = await fetchLiveFxRates(force);
      setFxRates(data);
    } finally {
      setLoadingFx(false);
    }
  }, []);

  useEffect(() => {
    void loadFxRates(false);
  }, [loadFxRates]);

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
    return enabledServices.filter((svc) => {
      // Allow cross-currency bank-to-bank (ADIB EGP <-> Bank of Palestine ILS/USD)
      if (fromType === 'bank_account' && svc.shortCode === 'bank_account') return true;
      return svc.shortCode !== fromType && isWalletPairAllowed(fromService, svc.shortCode);
    });
  }, [enabledServices, fromService, fromType]);

  // Keep toType valid whenever admin routing rules or fromType change
  useEffect(() => {
    if (allowedTargetServices.length === 0) return;
    if (!allowedTargetServices.some((s) => s.shortCode === toType)) {
      setToType(allowedTargetServices[0].shortCode);
    }
  }, [allowedTargetServices, toType]);

  const isBankToBank = fromType === 'bank_account' && toType === 'bank_account';
  const crossMode = useMemo(
    () =>
      getBankCrossCurrencyMode(
        fromType,
        fromType === 'bank_account' ? fromBankCurrency : '',
        toType,
        toType === 'bank_account' ? toBankCurrency : ''
      ),
    [fromType, fromBankCurrency, toType, toBankCurrency]
  );

  const isWalletToInstapay = useMemo(
    () => isWalletToInstapayPair(fromType, toType),
    [fromType, toType]
  );

  // Auto-sync locked currency when cross-currency or wallet->instapay is active
  useEffect(() => {
    if (crossMode === 'usdt_to_egp' && currency !== 'USDT') {
      setCurrency('USDT');
    } else if (crossMode === 'egp_to_bop' && currency !== 'EGP') {
      setCurrency('EGP');
    } else if (crossMode === 'bop_to_egp' && currency !== fromBankCurrency) {
      setCurrency(fromBankCurrency);
    } else if (isWalletToInstapay && currency !== 'EGP') {
      setCurrency('EGP');
    } else if (fromType === 'bank_account' && toType === 'bank_account' && fromBankCurrency === toBankCurrency) {
      setToBankCurrency(fromBankCurrency === 'EGP' ? 'USD' : 'EGP');
    } else if (fromType === 'bank_account' && crossMode === 'none' && currency !== fromBankCurrency) {
      setCurrency(fromBankCurrency);
    }
  }, [crossMode, fromBankCurrency, toBankCurrency, fromType, toType, isWalletToInstapay, currency]);

  const effectiveSendCurrency: PortalCurrency =
    crossMode === 'usdt_to_egp'
      ? 'USDT'
      : crossMode === 'egp_to_bop'
      ? 'EGP'
      : crossMode === 'bop_to_egp'
      ? fromBankCurrency
      : isWalletToInstapay
      ? 'EGP'
      : currency;

  const effectiveReceiveCurrency: PortalCurrency =
    crossMode === 'usdt_to_egp'
      ? 'EGP'
      : crossMode === 'egp_to_bop'
      ? toBankCurrency
      : crossMode === 'bop_to_egp'
      ? 'EGP'
      : effectiveSendCurrency;

  const bopFeePercent = useMemo(() => {
    const val = settings.bankPalestineCommissionPercent;
    return typeof val === 'number' && Number.isFinite(val) && val >= 0
      ? val
      : BANK_PALESTINE_COMMISSION_PERCENT;
  }, [settings.bankPalestineCommissionPercent]);

  const w2iFeePercent = useMemo(() => {
    const val = settings.walletToInstapayCommissionPercent;
    return typeof val === 'number' && Number.isFinite(val) && val >= 0
      ? val
      : WALLET_TO_INSTAPAY_COMMISSION_PERCENT;
  }, [settings.walletToInstapayCommissionPercent]);

  const w2iMinAmountEgp = useMemo(() => {
    const val = settings.walletToInstapayMinAmountEgp;
    return typeof val === 'number' && Number.isFinite(val) && val > 0
      ? val
      : WALLET_TO_INSTAPAY_MIN_AMOUNT_EGP;
  }, [settings.walletToInstapayMinAmountEgp]);

  const w2iMinCommissionEgp = useMemo(() => {
    const val = settings.walletToInstapayMinCommissionEgp;
    return typeof val === 'number' && Number.isFinite(val) && val >= 0
      ? val
      : WALLET_TO_INSTAPAY_MIN_COMMISSION_EGP;
  }, [settings.walletToInstapayMinCommissionEgp]);

  // Active FX rate for cross-currency transfers (how many EGP per 1 USD/USDT or 1 ILS)
  const fxPairForeignCur: 'USD' | 'ILS' | null =
    crossMode === 'usdt_to_egp'
      ? 'USD'
      : crossMode === 'egp_to_bop'
      ? (toBankCurrency === 'ILS' ? 'ILS' : 'USD')
      : crossMode === 'bop_to_egp'
      ? (fromBankCurrency === 'ILS' ? 'ILS' : 'USD')
      : null;

  const activeFxInfo = useMemo(() => {
    if (!fxPairForeignCur) return { egpPerUnit: 1, sourceLabel: '' };
    const manualRate =
      fxPairForeignCur === 'USD' ? Number(settings.usdToEgpRate || 0) : Number(settings.ilsToEgpRate || 0);
    if (manualRate > 0) {
      return { egpPerUnit: manualRate, sourceLabel: 'سعر معتمد من الإدارة' };
    }
    const liveVal = fxPairForeignCur === 'USD' ? fxRates.usdToEgp : fxRates.ilsToEgp;
    return {
      egpPerUnit: liveVal > 0 ? liveVal : fxPairForeignCur === 'USD' ? DEFAULT_USD_TO_EGP_RATE : DEFAULT_ILS_TO_EGP_RATE,
      sourceLabel: fxRates.isLive ? 'سعر الصرف الفوري' : 'سعر صرف تقديري',
    };
  }, [fxPairForeignCur, settings.usdToEgpRate, settings.ilsToEgpRate, fxRates]);

  const canSwapReverse = useMemo(() => {
    if (isBankToBank) return true;
    return toType !== fromType && isWalletPairAllowed(toService, fromType);
  }, [fromType, toType, toService, isBankToBank]);

  const commissionPercent = useMemo(() => {
    if (crossMode === 'usdt_to_egp') return USDT_TO_EGP_COMMISSION_PERCENT;
    if (crossMode !== 'none') return bopFeePercent;
    if (isWalletToInstapay) return w2iFeePercent;
    const toPct = toService?.commissionPercent;
    const fromPct = fromService?.commissionPercent;
    const globalPct = settings.defaultCommissionPercent;
    if (typeof toPct === 'number' && !Number.isNaN(toPct)) return toPct;
    if (typeof fromPct === 'number' && !Number.isNaN(fromPct)) return fromPct;
    if (typeof globalPct === 'number' && !Number.isNaN(globalPct)) return globalPct;
    return DEFAULT_COMMISSION_PERCENT;
  }, [
    crossMode,
    bopFeePercent,
    isWalletToInstapay,
    w2iFeePercent,
    toService?.commissionPercent,
    fromService?.commissionPercent,
    settings.defaultCommissionPercent,
  ]);

  const minAmount = useMemo(() => {
    if (isWalletToInstapay) return w2iMinAmountEgp;
    if (crossMode === 'bop_to_egp' || crossMode === 'usdt_to_egp') return 1;
    const destMin = toService?.minAmountValue;
    if (typeof destMin === 'number' && Number.isFinite(destMin) && destMin > 0) {
      return destMin;
    }
    if (effectiveSendCurrency !== 'EGP') return 1;
    const globalMin = settings.defaultMinAmountEgp;
    if (typeof globalMin === 'number' && globalMin > 0) return globalMin;
    return DEFAULT_MIN_AMOUNT_EGP;
  }, [isWalletToInstapay, w2iMinAmountEgp, crossMode, effectiveSendCurrency, toService?.minAmountValue, settings.defaultMinAmountEgp]);

  const maxAvailableAmount = useMemo(() => {
    if (crossMode !== 'none') return null;
    if (effectiveSendCurrency !== 'EGP' && toType !== 'usdt') return null;
    return getServiceAvailableLimit(toService);
  }, [toService, crossMode, effectiveSendCurrency, toType]);

  const minCommissionEgp = useMemo(() => {
    if (isWalletToInstapay) return w2iMinCommissionEgp;
    if (crossMode !== 'none') return 0;
    const globalMinFee = settings.defaultMinCommissionEgp;
    if (typeof globalMinFee === 'number' && !Number.isNaN(globalMinFee) && globalMinFee >= 0) {
      return globalMinFee;
    }
    return DEFAULT_MIN_COMMISSION_EGP;
  }, [isWalletToInstapay, w2iMinCommissionEgp, crossMode, settings.defaultMinCommissionEgp]);

  const parsedAmount = Number(amountInput);
  const hasValidAmount = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const isOutOfStock = maxAvailableAmount !== null && maxAvailableAmount <= 0;
  const belowMinAmount = hasValidAmount && parsedAmount < minAmount;
  const rawPercentFee = hasValidAmount ? roundMoney((parsedAmount * commissionPercent) / 100) : 0;
  const minFeeApplies =
    hasValidAmount &&
    crossMode === 'none' &&
    effectiveSendCurrency === 'EGP' &&
    commissionPercent > 0 &&
    minCommissionEgp > 0 &&
    rawPercentFee < minCommissionEgp;
  const feeAmount = minFeeApplies ? roundMoney(minCommissionEgp) : rawPercentFee;
  const netAmount = hasValidAmount ? Math.max(0, roundMoney(parsedAmount - feeAmount)) : 0;

  // Converted net payout in destination currency for cross-currency flows
  const convertedNetAmount = useMemo(() => {
    if (!hasValidAmount || netAmount <= 0) return 0;
    if (crossMode === 'egp_to_bop') {
      return roundMoney(netAmount / activeFxInfo.egpPerUnit);
    }
    if (crossMode === 'bop_to_egp' || crossMode === 'usdt_to_egp') {
      return roundMoney(netAmount * activeFxInfo.egpPerUnit);
    }
    return netAmount;
  }, [hasValidAmount, netAmount, crossMode, activeFxInfo.egpPerUnit]);

  const payoutTotal = crossMode !== 'none' ? convertedNetAmount : netAmount;
  const exceedsAvailable =
    hasValidAmount && maxAvailableAmount !== null && parsedAmount > maxAvailableAmount;
  const sendCurLabel = effectiveSendCurrency === 'EGP' ? 'ج.م' : effectiveSendCurrency;
  const receiveCurLabel = effectiveReceiveCurrency === 'EGP' ? 'ج.م' : effectiveReceiveCurrency;

  const fromDisplayName =
    fromType === 'bank_account'
      ? `${getBankNameForCurrency(fromBankCurrency)} (${fromBankCurrency})`
      : fromService?.name || PORTAL_TRANSFER_TYPE_LABELS[fromType];

  const toDisplayName =
    toType === 'bank_account'
      ? `${getBankNameForCurrency(toBankCurrency)} (${toBankCurrency})`
      : toService?.name || PORTAL_TRANSFER_TYPE_LABELS[toType];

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
        `التحويل العكسي من ${toDisplayName} إلى ${fromDisplayName} غير متاح حالياً.`
      );
      return;
    }
    setErrorMsg(null);
    setFromType(toType);
    setToType(fromType);
    const prevFromCur = fromBankCurrency;
    const prevFromMethod = fromBankMethod;
    setFromBankCurrency(toBankCurrency);
    setFromBankMethod(toBankMethod);
    setToBankCurrency(prevFromCur);
    setToBankMethod(prevFromMethod);
  };

  const handleSelectFrom = (type: PortalTransferType) => {
    setErrorMsg(null);
    setFromType(type);
    const nextFromSvc = enabledServices.find((s) => s.shortCode === type);
    const nextAllowed = enabledServices.filter((s) => {
      if (type === 'bank_account' && s.shortCode === 'bank_account') return true;
      return s.shortCode !== type && isWalletPairAllowed(nextFromSvc, s.shortCode);
    });
    if (nextAllowed.length > 0 && !nextAllowed.some((s) => s.shortCode === toType)) {
      setToType(nextAllowed[0].shortCode);
    }
  };

  const handleSelectTo = (type: PortalTransferType) => {
    if (!(fromType === 'bank_account' && type === 'bank_account') && !isWalletPairAllowed(fromService, type)) {
      setErrorMsg(
        `التبديل من ${fromDisplayName} إلى ${PORTAL_TRANSFER_TYPE_LABELS[type]} غير متاح حالياً.`
      );
      return;
    }
    setErrorMsg(null);
    setToType(type);
    if (fromType === 'bank_account' && type === 'bank_account' && toBankCurrency === fromBankCurrency) {
      setToBankCurrency(fromBankCurrency === 'EGP' ? 'USD' : 'EGP');
    }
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
    if (!isBankToBank && (fromType === toType || !isWalletPairAllowed(fromService, toType))) {
      setErrorMsg('يرجى اختيار قناة استلام متاحة ومرتبطة بقناة الدفع المختارة.');
      return;
    }
    if (!hasValidAmount) {
      setErrorMsg('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    if (isOutOfStock) {
      setErrorMsg(`لا يوجد رصيد متوفر حالياً للاستلام عبر ${toDisplayName}.`);
      return;
    }
    if (exceedsAvailable && maxAvailableAmount !== null) {
      setErrorMsg(
        `لا يمكن تجاوز المبلغ المتوفر في ${toDisplayName} (${fmtMoney(maxAvailableAmount)} ${receiveCurLabel}).`
      );
      return;
    }
    if (parsedAmount < minAmount) {
      setErrorMsg(
        `أقل مبلغ مسموح للتحويل إلى ${toDisplayName} هو ${fmtMoney(minAmount)} ${sendCurLabel}.`
      );
      return;
    }
    if (effectiveSendCurrency === 'EGP' && parsedAmount <= feeAmount) {
      setErrorMsg(`المبلغ يجب أن يكون أكبر من الحد الأدنى للعمولة (${fmtMoney(feeAmount)} ج.م).`);
      return;
    }
    if (crossMode !== 'none' && convertedNetAmount <= 0) {
      setErrorMsg('المبلغ الصافي بعد العمولة وسعر الصرف يجب أن يكون أكبر من صفر.');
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
    () => !anyReceiverAmountEntered || Math.abs(allocatedReceiversTotal - payoutTotal) <= 0.01,
    [anyReceiverAmountEntered, allocatedReceiversTotal, payoutTotal]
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
    if (receivers.length <= 1 || payoutTotal <= 0) return;
    setErrorMsg(null);
    const count = receivers.length;
    const totalCents = Math.round(payoutTotal * 100);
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
    if (fromType !== 'usdt') {
      if (!senderAccount.trim()) {
        setErrorMsg('يرجى إدخال الرقم أو الحساب الذي سوف تحوّل منه.');
        return;
      }
      if (!senderName.trim()) {
        setErrorMsg('يرجى إدخال اسم صاحب الحساب الذي سوف يحوّل منه.');
        return;
      }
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
      if (Math.abs(allocatedReceiversTotal - payoutTotal) > 0.01) {
        setErrorMsg(
          `مجموع المبالغ الموزّعة (${fmtMoney(allocatedReceiversTotal)} ${receiveCurLabel}) لا يساوي صافي المبلغ المستحق (${fmtMoney(payoutTotal)} ${receiveCurLabel}).`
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
        serviceName: fromDisplayName,
        direction: 'exchange',
        amountValue: roundMoney(parsedAmount),
        currency: effectiveSendCurrency,
        accountOrWallet: fromType === 'usdt' ? '' : senderAccount,
        partyName: fromType === 'usdt' ? '' : senderName,
        ownerPhone: ownerPhone || activeUser.phone || '',
        targetServiceType: toType,
        targetAccount: builtTargetAccounts[0]?.account || '',
        targetPartyName: builtTargetAccounts[0]?.partyName || '',
        targetAccounts: builtTargetAccounts,
        feePercent: commissionPercent,
        feeAmount,
        netAmount,
        notes,
        ...(fromType === 'bank_account'
          ? {
              fromBankCurrency,
              fromBankName: getBankNameForCurrency(fromBankCurrency),
              fromBankMethod: fromBankCurrency === 'EGP' ? '' : fromBankMethod,
            }
          : {}),
        ...(toType === 'bank_account'
          ? {
              toBankCurrency,
              toBankName: getBankNameForCurrency(toBankCurrency),
              toBankMethod: toBankCurrency === 'EGP' ? '' : toBankMethod,
            }
          : {}),
        ...(crossMode !== 'none'
          ? {
              targetCurrency: effectiveReceiveCurrency,
              exchangeRate: activeFxInfo.egpPerUnit,
              exchangeRateSource: activeFxInfo.sourceLabel,
              convertedNetAmount,
            }
          : {}),
      });
      setCreatedReq(created);
      setProofSubmitted(false);
      setProofPreview('');
      setProofRefNumber('');
      setProofNotes('');
      goToStep(4);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.startsWith('{')) {
        try {
          const parsed = JSON.parse(msg) as { error?: string; diag?: string; operationType?: string; path?: string };
          const lower = (parsed.error || '').toLowerCase();
          if (lower.includes('permission') || lower.includes('insufficient')) {
            setErrorMsg(
              parsed.diag
                ? `تم رفض حفظ الطلب بسبب صلاحيات قاعدة البيانات. [${parsed.diag}]`
                : 'تم رفض حفظ الطلب بسبب صلاحيات قاعدة البيانات (Missing or insufficient permissions). يرجى تحديث الصفحة وتسجيل الدخول مجدداً ثم إعادة المحاولة.'
            );
          } else if (lower.includes('unauthenticated')) {
            setErrorMsg('انتهت جلسة تسجيل الدخول. يرجى تسجيل الدخول عبر Google ثم إعادة المحاولة.');
          } else if (lower.includes('quota')) {
            setErrorMsg('تم تجاوز الحد اليومي لقاعدة البيانات مؤقتاً. يرجى المحاولة لاحقاً.');
          } else {
            setErrorMsg(
              parsed.error
                ? `تعذر اعتماد الطلب: ${parsed.error}`
                : 'تعذر اعتماد الطلب حالياً. تأكد من اتصالك بالإنترنت وحاول مرة أخرى.'
            );
          }
          return;
        } catch {
          // fall through
        }
      }
      setErrorMsg(
        msg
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
          <div className="min-w-0 flex-1 space-y-1">
            <div>{errorMsg.includes(' [') ? errorMsg.slice(0, errorMsg.indexOf(' [')) : errorMsg}</div>
            {errorMsg.includes(' [') && (
              <div dir="ltr" className="text-[11px] font-mono-num text-rose-700/90 break-all text-left leading-relaxed">
                {errorMsg.slice(errorMsg.indexOf(' [') + 1)}
              </div>
            )}
          </div>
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
              {crossMode !== 'none' ? (
                <span> · تحويل فوري ({effectiveSendCurrency} ← {effectiveReceiveCurrency})</span>
              ) : isWalletToInstapay ? (
                <span>
                  {' '}· حد أدنى مبلغ <span className="font-mono-num font-bold">{fmtMoney(w2iMinAmountEgp)}</span> · أقل عمولة{' '}
                  <span className="font-mono-num font-bold">{fmtMoney(w2iMinCommissionEgp)}</span> ج.م
                </span>
              ) : (
                effectiveSendCurrency === 'EGP' &&
                commissionPercent > 0 &&
                minCommissionEgp > 0 && (
                  <span>
                    {' '}· حد أدنى <span className="font-mono-num font-bold">{fmtMoney(minCommissionEgp)}</span> ج.م
                  </span>
                )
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

              {fromType === 'bank_account' && (
                <div className="rounded-xl border border-teal-200 bg-teal-50/40 dark:bg-teal-950/30 p-3 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Landmark className="w-3.5 h-3.5 text-teal-700" />
                    <span>اختر عملة البنك (الدفع من)</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PORTAL_BANK_CURRENCIES.map((cur) => {
                      const selected = fromBankCurrency === cur;
                      return (
                        <button
                          key={`from-bcur-${cur}`}
                          type="button"
                          onClick={() => {
                            setErrorMsg(null);
                            setFromBankCurrency(cur);
                          }}
                          className={`py-2 px-2 rounded-lg border text-xs font-semibold transition cursor-pointer ${
                            selected
                              ? 'border-teal-700 bg-teal-700 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {PORTAL_BANK_CURRENCY_LABELS[cur]}
                        </button>
                      );
                    })}
                  </div>
                  {fromBankCurrency === 'EGP' ? (
                    <div className="rounded-lg bg-white border border-slate-200 p-2.5 text-xs space-y-1">
                      <div className="font-bold text-slate-900">
                        {getBankNameForCurrency('EGP')}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        التحويل بالجنيه المصري عبر رقم <strong>IBAN (آيبان)</strong>.
                      </div>
                      {settings.adibIban && (
                        <div className="pt-1 flex items-center justify-between gap-2">
                          <span className="font-mono-num text-[11px] text-slate-800 break-all" dir="ltr">
                            {settings.adibIban}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy('adib-s1', settings.adibIban || '')}
                            className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            {copiedKey === 'adib-s1' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                            {copiedKey === 'adib-s1' ? 'تم' : 'نسخ'}
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-lg bg-white border border-slate-200 p-2.5 text-xs space-y-2">
                      <div className="font-bold text-slate-900">
                        {getBankNameForCurrency(fromBankCurrency)} — {fromBankCurrency === 'ILS' ? 'شيكل' : 'دولار'}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(['account', 'phone'] as PortalBopMethod[]).map((m) => (
                          <button
                            key={`from-bmeth-${m}`}
                            type="button"
                            onClick={() => setFromBankMethod(m)}
                            className={`py-1.5 px-2 rounded-md border text-[11px] font-semibold cursor-pointer ${
                              fromBankMethod === m
                                ? 'border-teal-700 bg-teal-50 text-teal-800'
                                : 'border-slate-200 bg-white text-slate-600'
                            }`}
                          >
                            {m === 'account'
                              ? `رقم حساب (${fromBankCurrency === 'ILS' ? 'شيكل' : 'دولار'})`
                              : 'رقم هاتف للتحويل'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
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
                  const isBankCross = fromType === 'bank_account' && svc.shortCode === 'bank_account';
                  const allowed = isBankCross || (svc.shortCode !== fromType && isWalletPairAllowed(fromService, svc.shortCode));
                  const active = allowed && toType === svc.shortCode;
                  return (
                    <button
                      key={`to-${svc.id}`}
                      type="button"
                      disabled={!allowed}
                      onClick={() => handleSelectTo(svc.shortCode)}
                      title={
                        !isBankCross && svc.shortCode === fromType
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

              {toType === 'bank_account' && (
                <div className="rounded-xl border border-teal-200 bg-teal-50/40 dark:bg-teal-950/30 p-3 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <Landmark className="w-3.5 h-3.5 text-teal-700" />
                    <span>اختر عملة البنك (الاستلام على)</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {PORTAL_BANK_CURRENCIES.map((cur) => {
                      const disabledSame = isBankToBank && fromBankCurrency === cur;
                      const selected = toBankCurrency === cur;
                      return (
                        <button
                          key={`to-bcur-${cur}`}
                          type="button"
                          disabled={disabledSame}
                          onClick={() => {
                            setErrorMsg(null);
                            setToBankCurrency(cur);
                          }}
                          className={`py-2 px-2 rounded-lg border text-xs font-semibold transition ${
                            disabledSame
                              ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed opacity-60'
                              : selected
                              ? 'border-teal-700 bg-teal-700 text-white cursor-pointer'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer'
                          }`}
                        >
                          {PORTAL_BANK_CURRENCY_LABELS[cur]}
                        </button>
                      );
                    })}
                  </div>
                  {toBankCurrency === 'EGP' ? (
                    <div className="rounded-lg bg-white border border-slate-200 p-2.5 text-xs space-y-1">
                      <div className="font-bold text-slate-900">
                        {getBankNameForCurrency('EGP')}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        الاستلام بالجنيه المصري عبر رقم <strong>IBAN (آيبان)</strong> الخاص بك.
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg bg-white border border-slate-200 p-2.5 text-xs space-y-2">
                      <div className="font-bold text-slate-900">
                        {getBankNameForCurrency(toBankCurrency)} — {toBankCurrency === 'ILS' ? 'شيكل' : 'دولار'}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(['account', 'phone'] as PortalBopMethod[]).map((m) => (
                          <button
                            key={`to-bmeth-${m}`}
                            type="button"
                            onClick={() => setToBankMethod(m)}
                            className={`py-1.5 px-2 rounded-md border text-[11px] font-semibold cursor-pointer ${
                              toBankMethod === m
                                ? 'border-teal-700 bg-teal-50 text-teal-800'
                                : 'border-slate-200 bg-white text-slate-600'
                            }`}
                          >
                            {m === 'account'
                              ? `رقم حساب (${toBankCurrency === 'ILS' ? 'شيكل' : 'دولار'})`
                              : 'رقم هاتف للتحويل'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Live Availability & Limit Panel for Selected Destination Channel */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <ToIcon className="w-4 h-4 text-teal-700" />
              <span>تفاصيل التوفر لـ {toDisplayName}</span>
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
                  {commissionPercent}% · {fmtMoney(minAmount)} {sendCurLabel}
                </div>
                {crossMode === 'none' &&
                  effectiveSendCurrency === 'EGP' &&
                  commissionPercent > 0 &&
                  minCommissionEgp > 0 && (
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      الحد الأدنى للعمولة: <span className="font-mono-num font-semibold">{fmtMoney(minCommissionEgp)} ج.م</span>
                    </div>
                  )}
                {crossMode === 'usdt_to_egp' && (
                  <div className="text-[11px] text-teal-700 mt-0.5">
                    عمولة ثابتة عند الدفع بـ USDT تُخصم بالدولار ويُحوّل الصافي للجنيه المصري
                  </div>
                )}
                {(crossMode === 'egp_to_bop' || crossMode === 'bop_to_egp') && (
                  <div className="text-[11px] text-teal-700 mt-0.5">
                    عمولة ثابتة لبنك فلسطين تُخصم من ({sendCurLabel})
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Amount + Currency + Live Commission & FX Calculation */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-sm font-bold text-slate-900 mb-1.5">
                المبلغ المراد تحويله ({sendCurLabel})
                <span className="text-xs font-normal text-slate-500 mr-2">
                  (أقل مبلغ {fmtMoney(minAmount)} {sendCurLabel})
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
                placeholder={`أدخل المبلغ بعملة ${sendCurLabel} (الحد الأدنى ${fmtMoney(minAmount)}${maxAvailableAmount !== null && crossMode !== 'usdt_to_egp' ? ` — المتاح ${fmtMoney(maxAvailableAmount)}` : ''})`}
                className={`w-full h-12 px-4 rounded-lg border bg-white text-base font-bold font-mono-num text-slate-900 ${
                  exceedsAvailable || isOutOfStock || belowMinAmount
                    ? 'border-rose-400 focus:ring-rose-200'
                    : 'border-slate-300'
                }`}
              />
              {maxAvailableAmount !== null && !isOutOfStock && !exceedsAvailable && (
                <div className="text-[11px] text-slate-500 mt-1">
                  الحد الأقصى المتوفر الآن في {toDisplayName}:{' '}
                  <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">
                    {fmtMoney(maxAvailableAmount)} {receiveCurLabel}
                  </span>
                </div>
              )}
              {isOutOfStock && (
                <div className="text-xs font-semibold text-rose-700 dark:text-rose-400 mt-1">
                  لا يوجد رصيد متوفر حالياً للاستلام عبر {toDisplayName}. يرجى اختيار محفظة أخرى.
                </div>
              )}
              {exceedsAvailable && maxAvailableAmount !== null && !isOutOfStock && (
                <div className="text-xs font-semibold text-rose-700 dark:text-rose-400 mt-1">
                  تجاوزت المبلغ المتوفر ({fmtMoney(maxAvailableAmount)} {receiveCurLabel}). لا يمكن المتابعة بمبلغ أكبر.
                </div>
              )}
              {belowMinAmount && !exceedsAvailable && !isOutOfStock && (
                <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 mt-1">
                  أقل مبلغ للتحويل إلى {toDisplayName} هو {fmtMoney(minAmount)} {sendCurLabel}.
                </div>
              )}
            </div>
            <div>
              <label className="block text-sm font-bold text-slate-900 mb-1.5">عملة الإرسال</label>
              <select
                value={effectiveSendCurrency}
                disabled={crossMode !== 'none' || isWalletToInstapay || fromType === 'bank_account'}
                onChange={(e) => {
                  setErrorMsg(null);
                  setCurrency(e.target.value as PortalCurrency);
                }}
                className="w-full h-12 px-3 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 disabled:bg-slate-100 disabled:text-slate-600"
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
              <span>المبلغ الذي ستدفعه ({fromDisplayName})</span>
              <span className="font-mono-num font-semibold text-slate-900">
                {hasValidAmount ? `${fmtMoney(parsedAmount)} ${effectiveSendCurrency}` : `0 ${effectiveSendCurrency}`}
              </span>
            </div>
            <div className="flex items-start justify-between gap-2 text-slate-700">
              <div>
                <span>
                  {minFeeApplies
                    ? `العمولة (حد أدنى ${fmtMoney(minCommissionEgp)} ج.م)`
                    : crossMode === 'usdt_to_egp'
                    ? `عمولة تحويل USDT إلى جنيه مصري (${commissionPercent}%)`
                    : crossMode !== 'none'
                    ? `عمولة بنك فلسطين الثابتة (${commissionPercent}%)`
                    : `العمولة (${commissionPercent}%)`}
                </span>
                {minFeeApplies ? (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    نسبة {commissionPercent}% = <span className="font-mono-num">{fmtMoney(rawPercentFee)}</span> ج.م، ويُطبّق الحد الأدنى{' '}
                    <span className="font-mono-num font-semibold">{fmtMoney(minCommissionEgp)}</span> ج.م
                  </div>
                ) : (
                  crossMode === 'none' &&
                  effectiveSendCurrency === 'EGP' &&
                  commissionPercent > 0 &&
                  minCommissionEgp > 0 && (
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      الحد الأدنى للعمولة <span className="font-mono-num">{fmtMoney(minCommissionEgp)}</span> ج.م
                    </div>
                  )
                )}
              </div>
              <span className="font-mono-num font-semibold text-amber-800 dark:text-amber-300 shrink-0">
                {hasValidAmount ? `- ${fmtMoney(feeAmount)} ${effectiveSendCurrency}` : `0 ${effectiveSendCurrency}`}
              </span>
            </div>

            {crossMode !== 'none' && fxPairForeignCur && (
              <>
                <div className="flex items-center justify-between text-slate-700">
                  <span>الصافي بعد خصم العمولة ({effectiveSendCurrency})</span>
                  <span className="font-mono-num font-semibold text-slate-900">
                    {hasValidAmount ? `${fmtMoney(netAmount)} ${effectiveSendCurrency}` : `0 ${effectiveSendCurrency}`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-white border border-teal-200/80 text-xs">
                  <div className="text-slate-700">
                    <span className="font-semibold">{activeFxInfo.sourceLabel}:</span>{' '}
                    <span className="font-mono-num font-bold text-slate-900" dir="ltr">
                      1 {fxPairForeignCur} = {activeFxInfo.egpPerUnit.toLocaleString('en-US', { maximumFractionDigits: 4 })} EGP
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadFxRates(true)}
                    disabled={loadingFx}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingFx ? 'animate-spin' : ''}`} />
                    تحديث السعر
                  </button>
                </div>
              </>
            )}

            <div className="pt-2 border-t border-teal-200/80 dark:border-teal-800/50 flex items-center justify-between">
              <span className="font-bold text-slate-900">صافي المبلغ الذي ستستلمه ({toDisplayName})</span>
              <span className="font-mono-num text-lg font-bold text-teal-800 dark:text-teal-300">
                {hasValidAmount ? `${fmtMoney(payoutTotal)} ${effectiveReceiveCurrency}` : `0 ${effectiveReceiveCurrency}`}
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
              <span className="font-bold">{fromDisplayName}</span>
              <ArrowLeft className="w-3.5 h-3.5 text-teal-700" />
              <span className="font-bold">{toDisplayName}</span>
              <span aria-hidden="true" className="text-slate-300">|</span>
              <span className="font-mono-num font-bold text-slate-900">
                {fmtMoney(parsedAmount)} {effectiveSendCurrency}
              </span>
              <span className="text-slate-500">
                (صافي: <span className="font-mono-num font-bold text-teal-800 dark:text-teal-300">{fmtMoney(payoutTotal)} {effectiveReceiveCurrency}</span>)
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
              {fromType === 'usdt'
                ? 'أدخل بيانات الرقم والاسم للحساب أو المحفظة التي ستستقبل عليها المبلغ.'
                : 'بيانات الرقم والاسم لكل من الحساب الذي ستحول منه والحساب الذي ستستقبل عليه.'}
            </p>
          </div>

          <div
            className={
              fromType === 'usdt'
                ? 'grid grid-cols-1 gap-4 items-start'
                : 'grid grid-cols-1 md:grid-cols-2 gap-4 items-start'
            }
          >
            {/* Sender Party */}
            {fromType !== 'usdt' && (
            <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <FromIcon className="w-4 h-4 text-teal-700" />
                <span>سوف تحوّل من ({fromDisplayName})</span>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {fromType === 'bank_account'
                    ? fromBankCurrency === 'EGP'
                      ? 'رقم IBAN (آيبان بنك أبوظبي الإسلامي) الذي سوف تحوّل منه *'
                      : fromBankMethod === 'phone'
                      ? `رقم الهاتف المسجل في بنك فلسطين (${fromBankCurrency === 'ILS' ? 'شيكل' : 'دولار'}) *`
                      : `رقم حسابك في بنك فلسطين (${fromBankCurrency === 'ILS' ? 'شيكل' : 'دولار'}) *`
                    : 'الرقم / المحفظة / الحساب الذي سوف تحوّل منه *'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={senderAccount}
                  onChange={(e) => setSenderAccount(e.target.value)}
                  placeholder={
                    fromType === 'bank_account'
                      ? fromBankCurrency === 'EGP'
                        ? 'مثال: EGxxxxxxxxxxxxxxxxxxxxxxxxxxx'
                        : fromBankMethod === 'phone'
                        ? 'مثال: 059xxxxxxx أو +97059xxxxxxx'
                        : 'أدخل رقم حساب بنك فلسطين'
                      : 'مثال: 010xxxxxxxx أو عنوان المحفظة'
                  }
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
            )}

            {/* Receiver Party (supports multiple wallets) */}
            <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/50">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <ToIcon className="w-4 h-4 text-teal-700 shrink-0" />
                  <span>سوف تستقبل على ({toDisplayName})</span>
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
                        {toType === 'bank_account'
                          ? toBankCurrency === 'EGP'
                            ? 'رقم IBAN (آيبان بنك أبوظبي الإسلامي) الذي سوف تستقبل عليه *'
                            : toBankMethod === 'phone'
                            ? `رقم الهاتف للتحويل لبنك فلسطين (${toBankCurrency === 'ILS' ? 'شيكل' : 'دولار'}) *`
                            : `رقم حساب بنك فلسطين (${toBankCurrency === 'ILS' ? 'شيكل' : 'دولار'}) *`
                          : 'الرقم / الحساب / العنوان الذي سوف تستقبل عليه *'}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={200}
                        value={row.account}
                        onChange={(e) => handleUpdateReceiver(idx, 'account', e.target.value)}
                        placeholder={
                          toType === 'bank_account'
                            ? toBankCurrency === 'EGP'
                              ? 'مثال: EGxxxxxxxxxxxxxxxxxxxxxxxxxxx'
                              : toBankMethod === 'phone'
                              ? 'مثال: 059xxxxxxx أو +97059xxxxxxx'
                              : 'أدخل رقم حساب بنك فلسطين'
                            : 'مثال: name@instapay أو رقم المحفظة'
                        }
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
                          المبلغ لهذا الرقم ({effectiveReceiveCurrency}) — اختياري لتقسيم الصافي
                        </label>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min={0}
                          value={row.amount}
                          onChange={(e) => handleUpdateReceiver(idx, 'amount', e.target.value)}
                          placeholder={`اتركه فارغاً أو أدخل حصة من ${fmtMoney(payoutTotal)}`}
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
                        {fmtMoney(payoutTotal)} {effectiveReceiveCurrency}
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
                      مجموع الموزّع: {fmtMoney(allocatedReceiversTotal)} / {fmtMoney(payoutTotal)} {effectiveReceiveCurrency}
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
              <div className="font-bold text-slate-900">{fromDisplayName}</div>
              {fromType === 'bank_account' && fromBankCurrency !== 'EGP' && (
                <div className="text-[11px] text-teal-800 font-medium">
                  الطريقة: {PORTAL_BOP_METHOD_LABELS[fromBankMethod]}
                </div>
              )}
              {fromType === 'usdt' ? (
                <div className="text-xs text-slate-500">
                  سيتم تأكيد التحويل عبر صورة الإيصال في الخطوة التالية.
                </div>
              ) : (
                <>
                  <div className="font-mono-num text-xs text-slate-800 break-all">{senderAccount}</div>
                  <div className="text-xs text-slate-600">باسم: {senderName}</div>
                </>
              )}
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
              <div className="font-bold text-slate-900">{toDisplayName}</div>
              {toType === 'bank_account' && toBankCurrency !== 'EGP' && (
                <div className="text-[11px] text-teal-800 font-medium">
                  الطريقة: {PORTAL_BOP_METHOD_LABELS[toBankMethod]}
                </div>
              )}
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
                            {fmtMoney(amtNum)} {effectiveReceiveCurrency}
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
                {fmtMoney(parsedAmount)} {effectiveSendCurrency}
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
                - {fmtMoney(feeAmount)} {effectiveSendCurrency}
              </span>
            </div>
            {crossMode !== 'none' && fxPairForeignCur && (
              <div className="p-3.5 flex items-center justify-between text-xs bg-slate-50/70">
                <span className="text-slate-600">{activeFxInfo.sourceLabel}</span>
                <span className="font-mono-num font-bold text-slate-900" dir="ltr">
                  1 {fxPairForeignCur} = {activeFxInfo.egpPerUnit.toLocaleString('en-US', { maximumFractionDigits: 4 })} EGP
                </span>
              </div>
            )}
            <div className="p-3.5 flex items-center justify-between bg-teal-50/50 dark:bg-teal-950/30">
              <span className="font-bold text-slate-900">صافي المبلغ المستحق لك</span>
              <span className="font-mono-num text-lg font-bold text-teal-800 dark:text-teal-300">
                {fmtMoney(payoutTotal)} {effectiveReceiveCurrency}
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
                    المبلغ المطلوب تحويله عبر <strong className="text-slate-900">{fromDisplayName}</strong>
                  </span>
                  <span className="font-mono-num font-bold text-slate-900">
                    {fmtMoney(createdReq.amountValue)} {createdReq.currency}
                  </span>
                </div>

                {(() => {
                  let payAccount = fromService?.receivingAccount?.trim() || '';
                  let payLabel = 'حوّل المبلغ إلى حسابنا:';
                  let payBeneficiary = '';
                  if (fromType === 'bank_account') {
                    if (fromBankCurrency === 'EGP' && settings.adibIban?.trim()) {
                      payAccount = settings.adibIban.trim();
                      payLabel = 'حوّل إلى رقم IBAN (بنك أبوظبي الإسلامي):';
                      payBeneficiary = settings.adibBeneficiaryName?.trim() || '';
                    } else if (fromBankCurrency === 'ILS') {
                      if (fromBankMethod === 'phone' && settings.bopPhone?.trim()) {
                        payAccount = settings.bopPhone.trim();
                        payLabel = 'حوّل إلى رقم هاتف بنك فلسطين (شيكل):';
                        payBeneficiary = settings.bopBeneficiaryName?.trim() || '';
                      } else if (settings.bopAccountIls?.trim()) {
                        payAccount = settings.bopAccountIls.trim();
                        payLabel = 'حوّل إلى حساب بنك فلسطين (شيكل):';
                        payBeneficiary = settings.bopBeneficiaryName?.trim() || '';
                      }
                    } else if (fromBankCurrency === 'USD') {
                      if (fromBankMethod === 'phone' && settings.bopPhone?.trim()) {
                        payAccount = settings.bopPhone.trim();
                        payLabel = 'حوّل إلى رقم هاتف بنك فلسطين (دولار):';
                        payBeneficiary = settings.bopBeneficiaryName?.trim() || '';
                      } else if (settings.bopAccountUsd?.trim()) {
                        payAccount = settings.bopAccountUsd.trim();
                        payLabel = 'حوّل إلى حساب بنك فلسطين (دولار):';
                        payBeneficiary = settings.bopBeneficiaryName?.trim() || '';
                      }
                    }
                  }
                  if (!payAccount) {
                    return (
                      <p className="text-xs text-slate-600 leading-relaxed">
                        حوّل المبلغ إلى الحساب المعتمد من الإدارة (أو انتظر رد المشرف برقم الحساب في «طلباتي»)، ثم أرفق صورة التحويل هنا.
                      </p>
                    );
                  }
                  return (
                    <div className="flex items-center justify-between gap-2 p-3 rounded-lg bg-white border border-slate-200">
                      <div className="min-w-0">
                        <div className="text-[11px] text-slate-500">{payLabel}</div>
                        <div className="font-mono-num font-bold text-slate-900 text-sm break-all mt-0.5" dir="ltr">
                          {payAccount}
                        </div>
                        {payBeneficiary && (
                          <div className="text-[11px] text-slate-600 mt-0.5">
                            باسم: <strong>{payBeneficiary}</strong>
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopy('recv', payAccount)}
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
                  );
                })()}

                <div className="text-xs text-slate-600 space-y-1">
                  <div>
                    ستستلم صافي:{' '}
                    <span className="font-mono-num font-bold text-teal-800 dark:text-teal-300">
                      {fmtMoney(createdReq.convertedNetAmount ?? createdReq.netAmount ?? payoutTotal)}{' '}
                      {createdReq.targetCurrency || createdReq.currency}
                    </span>{' '}
                    على <strong className="text-slate-900">{toDisplayName}</strong> ({executionTimeLabel})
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
                                {fmtMoney(r.amount)} {createdReq.targetCurrency || createdReq.currency}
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
