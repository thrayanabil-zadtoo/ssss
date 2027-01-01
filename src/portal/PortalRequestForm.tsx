import {
  ArrowLeftRight,
  ArrowDownLeft,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  Globe,
  Info,
  Loader2,
  Smartphone,
  Wallet,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { createPortalRequest } from './portalService';
import {
  PORTAL_CURRENCIES,
  PORTAL_CURRENCY_LABELS,
  PORTAL_DIRECTION_LABELS,
  PORTAL_TRANSFER_TYPE_LABELS,
  type PortalCurrency,
  type PortalRequestDirection,
  type PortalRequestDoc,
  type PortalServiceDoc,
  type PortalTransferType,
  type PortalUserDoc,
} from './types';

interface PortalRequestFormProps {
  user: PortalUserDoc | null;
  services: PortalServiceDoc[];
  isPortalOpen: boolean;
  preselectedService?: PortalTransferType;
  onRequireSignIn: () => Promise<void>;
  onCreated: (req: PortalRequestDoc) => void;
  onGoToMyRequests: () => void;
}

export function getServiceIcon(type: PortalTransferType) {
  switch (type) {
    case 'vodafone_cash':
    case 'orange_cash':
    case 'etisalat_cash':
      return Smartphone;
    case 'instapay':
      return ArrowLeftRight;
    case 'bank_account':
      return Building2;
    case 'usdt':
      return Globe;
    case 'paypal':
      return CreditCard;
    default:
      return Wallet;
  }
}

export const PortalRequestForm: React.FC<PortalRequestFormProps> = ({
  user,
  services,
  isPortalOpen,
  preselectedService,
  onRequireSignIn,
  onCreated,
  onGoToMyRequests,
}) => {
  const enabledServices = useMemo(() => services.filter((s) => s.isEnabled), [services]);

  const initialServiceType = useMemo<PortalTransferType>(() => {
    if (preselectedService && enabledServices.some((s) => s.shortCode === preselectedService)) {
      return preselectedService;
    }
    return enabledServices[0]?.shortCode || 'vodafone_cash';
  }, [preselectedService, enabledServices]);

  const [serviceType, setServiceType] = useState<PortalTransferType>(initialServiceType);
  const [direction, setDirection] = useState<PortalRequestDirection>('receive');
  const [amountText, setAmountText] = useState('');
  const [currency, setCurrency] = useState<PortalCurrency>('EGP');
  const [accountOrWallet, setAccountOrWallet] = useState('');
  const [partyName, setPartyName] = useState(user?.displayName || '');
  const [ownerPhone, setOwnerPhone] = useState(user?.phone || '');
  const [targetServiceType, setTargetServiceType] = useState<PortalTransferType>('instapay');
  const [targetAccount, setTargetAccount] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [proofSummary, setProofSummary] = useState('');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdRequest, setCreatedRequest] = useState<PortalRequestDoc | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  const activeService = useMemo(
    () =>
      enabledServices.find((s) => s.shortCode === serviceType) ||
      services.find((s) => s.shortCode === serviceType) ||
      enabledServices[0],
    [enabledServices, services, serviceType]
  );

  const availableDirections = activeService?.supportedDirections || ['receive', 'send', 'exchange'];

  const handleSelectService = (next: PortalTransferType) => {
    setServiceType(next);
    const svc = enabledServices.find((s) => s.shortCode === next);
    if (svc && !svc.supportedDirections.includes(direction)) {
      setDirection(svc.supportedDirections[0] || 'receive');
    }
    if (next === 'usdt') setCurrency('USDT');
    else if (next === 'paypal') setCurrency('USD');
    else if (currency === 'USDT' || currency === 'USD') setCurrency('EGP');
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const handleReset = () => {
    setCreatedRequest(null);
    setAmountText('');
    setAccountOrWallet('');
    setTargetAccount('');
    setReferenceNumber('');
    setProofSummary('');
    setNotes('');
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!isPortalOpen) {
      setErrorMsg('استقبال الطلبات الجديدة متوقف مؤقتاً. يرجى المحاولة لاحقاً.');
      return;
    }

    if (!user) {
      setSigningIn(true);
      try {
        await onRequireSignIn();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'تعذر تسجيل الدخول بحساب Google.');
      } finally {
        setSigningIn(false);
      }
      return;
    }

    if (!user.isActive) {
      setErrorMsg('تم إيقاف حسابك مؤقتاً من قبل الإدارة. لا يمكنك إرسال طلبات جديدة حالياً.');
      return;
    }

    const parsedAmount = Number(amountText.replaceAll(',', '').trim());
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg('يرجى إدخال مبلغ صحيح أكبر من صفر.');
      return;
    }
    if (parsedAmount > 100000000) {
      setErrorMsg('المبلغ المدخل يتجاوز الحد الأقصى المسموح به.');
      return;
    }
    if (!accountOrWallet.trim()) {
      setErrorMsg('يرجى إدخال رقم المحفظة أو الحساب أو البريد الخاص بالتحويل.');
      return;
    }
    if (direction === 'exchange' && !targetAccount.trim()) {
      setErrorMsg('في طلبات التبديل يرجى إدخال رقم الحساب أو المحفظة المستلمة للرصيد البديل.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await createPortalRequest(user, {
        serviceType,
        serviceName: activeService?.name || PORTAL_TRANSFER_TYPE_LABELS[serviceType],
        direction,
        amountValue: parsedAmount,
        currency,
        accountOrWallet,
        partyName: partyName || user.displayName,
        ownerPhone: ownerPhone || user.phone,
        targetServiceType: direction === 'exchange' ? targetServiceType : '',
        targetAccount: direction === 'exchange' ? targetAccount : '',
        referenceNumber,
        proofSummary,
        notes,
      });
      setCreatedRequest(created);
      onCreated(created);
    } catch (err) {
      setErrorMsg(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'حدث خطأ أثناء إرسال الطلب. تأكد من اتصالك وصلاحية البيانات ثم أعد المحاولة.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (createdRequest) {
    return (
      <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-xl p-6 sm:p-8 text-center">
        <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto mb-4">
          <CheckCircle2 className="w-6 h-6" />
        </div>
        <h2 className="text-xl font-bold text-slate-900 mb-2">تم إرسال طلب التحويل بنجاح</h2>
        <p className="text-sm text-slate-600 mb-6">
          احتفظ بالرقم المرجعي أدناه لمتابعة حالة الطلب وردود المشرف من قسم طلباتي.
        </p>

        <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 mb-6 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="text-right">
            <div className="text-xs text-slate-500 mb-0.5">الرقم المرجعي للطلب</div>
            <div className="font-mono-num text-lg font-semibold text-slate-900">
              {createdRequest.refCode}
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleCopyCode(createdRequest.refCode)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 transition cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5" />
            {copiedCode ? 'تم النسخ' : 'نسخ الرقم'}
          </button>
        </div>

        <div className="text-sm text-slate-600 mb-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
          <span>{createdRequest.serviceName}</span>
          <span aria-hidden="true">·</span>
          <span>{PORTAL_DIRECTION_LABELS[createdRequest.direction]}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-num font-semibold text-slate-900">
            {createdRequest.amountValue.toLocaleString('en-US')} {createdRequest.currency}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onGoToMyRequests}
            className="px-5 py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium transition cursor-pointer"
          >
            متابعة طلباتي
          </button>
          <button
            type="button"
            onClick={handleReset}
            className="px-5 py-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition cursor-pointer"
          >
            إرسال طلب آخر
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-bold text-slate-900">تقديم طلب تحويل جديد</h2>
            <p className="text-sm text-slate-500 mt-0.5">
              اختر نوع القناة ونوع العملية ثم أكمل البيانات الأساسية.
            </p>
          </div>
          {!user && (
            <button
              type="button"
              onClick={async () => {
                setSigningIn(true);
                setErrorMsg(null);
                try {
                  await onRequireSignIn();
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : 'تعذر تسجيل الدخول.');
                } finally {
                  setSigningIn(false);
                }
              }}
              disabled={signingIn}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium transition cursor-pointer disabled:opacity-60"
            >
              {signingIn && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              دخول بحساب Google أولاً
            </button>
          )}
        </div>

        {!isPortalOpen && (
          <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-sm">
            استقبال الطلبات الجديدة متوقف مؤقتاً من الإدارة. يمكنك متابعة طلباتك السابقة في قسم طلباتي.
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-sm">
            {errorMsg}
          </div>
        )}

        {/* Service selector */}
        <div>
          <label className="block text-sm font-medium text-slate-800 mb-2.5">
            1. اختر وسيلة التحويل
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {enabledServices.map((svc) => {
              const Icon = getServiceIcon(svc.shortCode);
              const selected = svc.shortCode === serviceType;
              return (
                <button
                  key={svc.id}
                  type="button"
                  onClick={() => handleSelectService(svc.shortCode)}
                  className={`flex flex-col items-start gap-1.5 p-3 rounded-lg border text-right transition cursor-pointer ${
                    selected
                      ? 'border-teal-700 bg-teal-50/70 dark:bg-teal-950/35 text-teal-900 dark:text-teal-200'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${selected ? 'text-teal-700 dark:text-teal-300' : 'text-slate-500'}`} />
                  <span className="text-xs font-semibold leading-snug">{svc.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Direction selector */}
        <div>
          <label className="block text-sm font-medium text-slate-800 mb-2.5">
            2. نوع العملية
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {(['receive', 'send', 'exchange'] as PortalRequestDirection[]).map((dir) => {
              const supported = availableDirections.includes(dir);
              const selected = direction === dir;
              const DirIcon =
                dir === 'receive' ? ArrowDownLeft : dir === 'send' ? ArrowUpRight : ArrowLeftRight;
              return (
                <button
                  key={dir}
                  type="button"
                  disabled={!supported}
                  onClick={() => setDirection(dir)}
                  className={`flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border text-sm font-medium transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    selected
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <DirIcon className="w-4 h-4" />
                  {PORTAL_DIRECTION_LABELS[dir]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Amount & currency */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-slate-800 mb-1.5">
              المبلغ المطلوب
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              inputMode="decimal"
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              placeholder="مثال: 1500"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono-num focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">العملة</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value as PortalCurrency)}
              className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            >
              {PORTAL_CURRENCIES.map((cur) => (
                <option key={cur} value={cur}>
                  {PORTAL_CURRENCY_LABELS[cur]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Primary account/wallet & party */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">
              {direction === 'send'
                ? 'رقم المحفظة / الحساب المرسل إليه'
                : direction === 'exchange'
                ? 'المحفظة / الحساب المُرسل منه'
                : 'رقم المحفظة / الحساب المُحول منه'}
            </label>
            <input
              type="text"
              required
              maxLength={200}
              value={accountOrWallet}
              onChange={(e) => setAccountOrWallet(e.target.value)}
              placeholder={
                serviceType === 'instapay'
                  ? 'name@instapay أو رقم الهاتف'
                  : serviceType === 'paypal'
                  ? 'email@example.com'
                  : serviceType === 'usdt'
                  ? 'عنوان المحفظة + الشبكة TRC20/BEP20'
                  : '01xxxxxxxxx أو رقم الحساب / IBAN'
              }
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">
              اسم صاحب الحساب / المستفيد
            </label>
            <input
              type="text"
              maxLength={120}
              value={partyName}
              onChange={(e) => setPartyName(e.target.value)}
              placeholder="الاسم الثنائي أو الثلاثي"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            />
          </div>
        </div>

        {/* Exchange target */}
        {direction === 'exchange' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-lg bg-slate-50 border border-slate-200">
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-1.5">
                إلى قناة (الرصيد المطلوب)
              </label>
              <select
                value={targetServiceType}
                onChange={(e) => setTargetServiceType(e.target.value as PortalTransferType)}
                className="w-full h-11 px-3 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              >
                {enabledServices.map((s) => (
                  <option key={s.id} value={s.shortCode}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-1.5">
                رقم المحفظة / الحساب المستلم
              </label>
              <input
                type="text"
                required
                maxLength={200}
                value={targetAccount}
                onChange={(e) => setTargetAccount(e.target.value)}
                placeholder="أدخل بيانات الاستلام"
                className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
              />
            </div>
          </div>
        )}

        {/* Phone & ref */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">
              رقم التواصل / واتساب (اختياري)
            </label>
            <input
              type="tel"
              maxLength={40}
              value={ownerPhone}
              onChange={(e) => setOwnerPhone(e.target.value)}
              placeholder="01xxxxxxxxx"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-800 mb-1.5">
              الرقم المرجعي للعملية (إن وُجد)
            </label>
            <input
              type="text"
              maxLength={120}
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="رقم إيصال التحويل أو TXID"
              className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm font-mono-num focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-800 mb-1.5">
            ملخص إثبات التحويل أو رابط الإيصال (اختياري)
          </label>
          <input
            type="text"
            maxLength={300}
            value={proofSummary}
            onChange={(e) => setProofSummary(e.target.value)}
            placeholder="مثال: تم التحويل الساعة 4:15 مساءً باسم أحمد محمد"
            className="w-full h-11 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-800 mb-1.5">
            ملاحظات إضافية (اختياري)
          </label>
          <textarea
            rows={3}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="أي تفاصيل تساعد في تنفيذ الطلب بسرعة..."
            className="w-full p-3.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
          />
        </div>

        <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-xs text-slate-500">
            يُراجع الطلب من المشرفين ويظهر لك الرد والتحديث داخل قسم طلباتي.
          </p>
          <button
            type="submit"
            disabled={submitting || signingIn || !isPortalOpen}
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {(submitting || signingIn) && <Loader2 className="w-4 h-4 animate-spin" />}
            {user ? 'إرسال الطلب الآن' : 'الدخول بـ Google وإرسال الطلب'}
          </button>
        </div>
      </form>

      {/* Side helper panel */}
      <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-slate-900 font-semibold">
          <Info className="w-4 h-4 text-teal-700" />
          <span>تفاصيل القناة المختارة</span>
        </div>
        {activeService ? (
          <>
            <div>
              <div className="text-base font-bold text-slate-900">{activeService.name}</div>
              <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                {activeService.description}
              </p>
            </div>
            <dl className="divide-y divide-slate-200 text-sm border-t border-b border-slate-200">
              <div className="py-2.5 flex items-center justify-between gap-2">
                <dt className="text-slate-500">الرسوم</dt>
                <dd className="font-medium text-slate-900">{activeService.feeLabel || 'حسب الاتفاق'}</dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <dt className="text-slate-500">الحد الأدنى</dt>
                <dd className="font-mono-num text-slate-900">{activeService.minAmountText || '-'}</dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <dt className="text-slate-500">الحد الأقصى</dt>
                <dd className="font-mono-num text-slate-900">{activeService.maxAmountText || '-'}</dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-2">
                <dt className="text-slate-500">زمن التنفيذ</dt>
                <dd className="font-medium text-slate-900">{activeService.processingTime || '-'}</dd>
              </div>
            </dl>
            {activeService.instructions && (
              <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
                <div className="font-semibold text-slate-800 mb-1">إرشادات هامة</div>
                {activeService.instructions}
              </div>
            )}
          </>
        ) : (
          <p className="text-sm text-slate-500">لا توجد قنوات متاحة حالياً.</p>
        )}
      </aside>
    </div>
  );
};
