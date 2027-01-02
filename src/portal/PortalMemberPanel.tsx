import {
  Check,
  Copy,
  Edit3,
  ImagePlus,
  Loader2,
  MessageSquare,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  cancelMyPortalRequest,
  compressReceiptImage,
  submitPortalReview,
  subscribeMyPortalReviews,
  updateMyPendingPortalRequest,
  updateMyPortalProfile,
  uploadPortalRequestProof,
} from './portalService';
import {
  MAX_RECEIVER_ACCOUNTS,
  PORTAL_BOP_METHOD_LABELS,
  PORTAL_DIRECTION_LABELS,
  PORTAL_ROLE_LABELS,
  PORTAL_STATUS_META,
  PORTAL_TRANSFER_TYPE_LABELS,
  getRequestReceivers,
  type PortalReceiverAccount,
  type PortalRequestDoc,
  type PortalRequestStatus,
  type PortalReviewDoc,
  type PortalUserDoc,
} from './types';

interface PortalMemberPanelProps {
  user: PortalUserDoc;
  requests: PortalRequestDoc[];
  loading: boolean;
  onNewRequest: () => void;
}

export const PortalMemberPanel: React.FC<PortalMemberPanelProps> = ({
  user,
  requests,
  loading,
  onNewRequest,
}) => {
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PortalRequestStatus>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [editingReq, setEditingReq] = useState<PortalRequestDoc | null>(null);
  const [editAccount, setEditAccount] = useState('');
  const [editPartyName, setEditPartyName] = useState('');
  const [editReceivers, setEditReceivers] = useState<Array<{ account: string; partyName: string; amount: string }>>([]);
  const [editRef, setEditRef] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editProof, setEditProof] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [proofReq, setProofReq] = useState<PortalRequestDoc | null>(null);
  const [proofImageDraft, setProofImageDraft] = useState('');
  const [proofRefDraft, setProofRefDraft] = useState('');
  const [compressingProof, setCompressingProof] = useState(false);
  const [uploadingProof, setUploadingProof] = useState(false);
  const proofInputRef = useRef<HTMLInputElement | null>(null);

  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  const [myReviews, setMyReviews] = useState<PortalReviewDoc[]>([]);
  const [reviewReq, setReviewReq] = useState<PortalRequestDoc | null>(null);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const [showProfileEdit, setShowProfileEdit] = useState(false);
  const [profileName, setProfileName] = useState(user.displayName);
  const [profilePhone, setProfilePhone] = useState(user.phone);
  const [savingProfile, setSavingProfile] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const unsub = subscribeMyPortalReviews(
      user.uid,
      (list) => setMyReviews(list),
      (err) => console.warn('Could not subscribe my portal reviews:', err)
    );
    return () => unsub();
  }, [user.uid]);

  const myReviewsMap = useMemo(() => {
    const map = new Map<string, PortalReviewDoc>();
    for (const r of myReviews) {
      map.set(r.requestId, r);
    }
    return map;
  }, [myReviews]);

  const stats = useMemo(() => {
    const activeCount = requests.filter(
      (r) => r.status === 'pending' || r.status === 'reviewing' || r.status === 'approved'
    ).length;
    const completedCount = requests.filter((r) => r.status === 'completed').length;
    return { total: requests.length, activeCount, completedCount };
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      const receiverMatch = getRequestReceivers(r).some(
        (rec) =>
          rec.account.toLowerCase().includes(q) ||
          rec.partyName.toLowerCase().includes(q)
      );
      return (
        r.refCode.toLowerCase().includes(q) ||
        r.serviceName.toLowerCase().includes(q) ||
        r.accountOrWallet.toLowerCase().includes(q) ||
        r.referenceNumber.toLowerCase().includes(q) ||
        receiverMatch
      );
    });
  }, [requests, searchText, statusFilter]);

  const handleCopy = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleCancel = async (reqId: string) => {
    setCancellingId(reqId);
    setFeedback(null);
    try {
      await cancelMyPortalRequest(reqId);
      setConfirmCancelId(null);
      setFeedback({ type: 'ok', text: 'تم إلغاء الطلب بنجاح.' });
    } catch {
      setFeedback({ type: 'err', text: 'تعذر إلغاء الطلب حالياً. ربما تم تحديث حالته.' });
    } finally {
      setCancellingId(null);
    }
  };

  const startEdit = (req: PortalRequestDoc) => {
    setEditingReq(req);
    setEditAccount(req.accountOrWallet);
    setEditPartyName(req.partyName);
    const existingReceivers = getRequestReceivers(req);
    setEditReceivers(
      existingReceivers.length > 0
        ? existingReceivers.map((r) => ({
            account: r.account,
            partyName: r.partyName,
            amount: typeof r.amount === 'number' && r.amount > 0 ? String(r.amount) : '',
          }))
        : [{ account: '', partyName: '', amount: '' }]
    );
    setEditRef(req.referenceNumber);
    setEditPhone(req.ownerPhone);
    setEditProof(req.proofSummary);
    setEditNotes(req.notes);
    setFeedback(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingReq) return;
    let builtReceivers: PortalReceiverAccount[] | undefined;
    if (editingReq.direction === 'exchange') {
      const cleaned: PortalReceiverAccount[] = [];
      for (let i = 0; i < editReceivers.length; i++) {
        const row = editReceivers[i];
        const acc = row.account.trim();
        const nm = row.partyName.trim();
        if (!acc || !nm) {
          setFeedback({
            type: 'err',
            text: `يرجى إدخال رقم المحفظة واسم المستفيد${editReceivers.length > 1 ? ` (رقم الاستلام #${i + 1})` : ''}.`,
          });
          return;
        }
        const entry: PortalReceiverAccount = { account: acc.slice(0, 200), partyName: nm.slice(0, 120) };
        if (editReceivers.length > 1 && row.amount.trim() !== '') {
          const val = Number(row.amount);
          if (!Number.isFinite(val) || val <= 0) {
            setFeedback({
              type: 'err',
              text: `يرجى إدخال مبلغ صحيح أكبر من صفر لرقم الاستلام #${i + 1} (أو اترك جميع خانات المبلغ فارغة).`,
            });
            return;
          }
          entry.amount = Math.round(val * 100) / 100;
        }
        cleaned.push(entry);
      }
      if (cleaned.length > 1 && cleaned.some((x) => x.amount !== undefined)) {
        const targetNet = editingReq.netAmount ?? editingReq.amountValue;
        const missingAmt = cleaned.some((x) => x.amount === undefined);
        const totalAmt = Math.round(cleaned.reduce((s, x) => s + (x.amount ?? 0), 0) * 100) / 100;
        if (missingAmt || Math.abs(totalAmt - targetNet) > 0.01) {
          setFeedback({
            type: 'err',
            text: `مجموع المبالغ الموزّعة (${totalAmt.toLocaleString('en-US')}) يجب أن يساوي صافي الطلب (${targetNet.toLocaleString('en-US')} ${editingReq.currency}).`,
          });
          return;
        }
      }
      builtReceivers = cleaned;
    }

    setSavingEdit(true);
    setFeedback(null);
    try {
      await updateMyPendingPortalRequest(editingReq.id, {
        accountOrWallet: editAccount,
        partyName: editPartyName,
        targetAccount: builtReceivers?.[0]?.account ?? editingReq.targetAccount,
        targetPartyName: builtReceivers?.[0]?.partyName ?? editingReq.targetPartyName ?? '',
        ...(builtReceivers ? { targetAccounts: builtReceivers } : {}),
        referenceNumber: editRef,
        ownerPhone: editPhone,
        proofSummary: editProof,
        notes: editNotes,
      });
      setEditingReq(null);
      setFeedback({ type: 'ok', text: 'تم تحديث بيانات الطلب بنجاح.' });
    } catch {
      setFeedback({ type: 'err', text: 'تعذر حفظ التعديلات. تأكد من أن الطلب لا يزال قيد الانتظار.' });
    } finally {
      setSavingEdit(false);
    }
  };

  const openProofUploader = (req: PortalRequestDoc) => {
    setProofReq(req);
    setProofImageDraft(req.proofImageData || '');
    setProofRefDraft(req.referenceNumber || '');
    setFeedback(null);
  };

  const handleProofFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCompressingProof(true);
    try {
      const dataUrl = await compressReceiptImage(file);
      setProofImageDraft(dataUrl);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر قراءة الصورة.',
      });
    } finally {
      setCompressingProof(false);
      if (proofInputRef.current) proofInputRef.current.value = '';
    }
  };

  const handleUploadProof = async () => {
    if (!proofReq || !proofImageDraft) return;
    setUploadingProof(true);
    setFeedback(null);
    try {
      await uploadPortalRequestProof(proofReq.id, {
        proofImageData: proofImageDraft,
        referenceNumber: proofRefDraft,
        proofSummary: proofRefDraft
          ? `تم إرفاق صورة الإيصال · مرجع ${proofRefDraft}`
          : 'تم إرفاق صورة الإيصال',
      });
      setProofReq(null);
      setFeedback({ type: 'ok', text: 'تم استلام صورة التحويل بنجاح — جاري التأكد وإرسال المبلغ.' });
    } catch {
      setFeedback({ type: 'err', text: 'تعذر رفع صورة التحويل. تأكد أن الطلب لا يزال قيد الانتظار.' });
    } finally {
      setUploadingProof(false);
    }
  };

  const openReviewModal = (req: PortalRequestDoc) => {
    setReviewReq(req);
    setReviewRating(5);
    setReviewComment('');
    setFeedback(null);
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewReq) return;
    setSubmittingReview(true);
    setFeedback(null);
    try {
      await submitPortalReview(user, reviewReq, {
        rating: reviewRating,
        comment: reviewComment,
      });
      setReviewReq(null);
      setFeedback({ type: 'ok', text: 'شكراً لك! تم نشر تقييمك وتعليقك بنجاح.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'تعذر حفظ التقييم حالياً. تأكد أن العملية مكتملة.',
      });
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setFeedback(null);
    try {
      await updateMyPortalProfile(user, { displayName: profileName, phone: profilePhone });
      setShowProfileEdit(false);
      setFeedback({ type: 'ok', text: 'تم تحديث بيانات حسابك بنجاح.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error && !err.message.startsWith('{') ? err.message : 'تعذر حفظ البيانات.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Member Header & Account Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName}
              className="w-12 h-12 rounded-full object-cover border border-slate-200 shrink-0"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-12 h-12 rounded-full bg-teal-50 text-teal-800 flex items-center justify-center font-bold text-base shrink-0">
              {user.displayName.slice(0, 1)}
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">{user.displayName}</h2>
            <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-mono-num truncate">{user.email}</span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-slate-700 font-medium">
                <UserCheck className="w-3 h-3 text-teal-700" />
                {PORTAL_ROLE_LABELS[user.role]}
              </span>
              {user.phone && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num">{user.phone}</span>
                </>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setProfileName(user.displayName);
              setProfilePhone(user.phone);
              setShowProfileEdit((v) => !v);
            }}
            className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition cursor-pointer"
          >
            تعديل بياناتي
          </button>
          <button
            type="button"
            onClick={onNewRequest}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            طلب تحويل جديد
          </button>
        </div>
      </div>

      {showProfileEdit && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 items-end"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">الاسم المعروض</label>
            <input
              type="text"
              required
              maxLength={120}
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-900"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">رقم الهاتف / واتساب</label>
            <input
              type="tel"
              maxLength={40}
              value={profilePhone}
              onChange={(e) => setProfilePhone(e.target.value)}
              placeholder="01xxxxxxxxx"
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-mono-num text-slate-900"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={savingProfile}
              className="flex-1 h-10 px-4 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {savingProfile ? 'جارٍ الحفظ...' : 'حفظ التغييرات'}
            </button>
            <button
              type="button"
              onClick={() => setShowProfileEdit(false)}
              className="h-10 px-3 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <div
          className={`p-3.5 rounded-lg border text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Summary KPI strip */}
      <div className="grid grid-cols-3 bg-white border border-slate-200 rounded-xl divide-x divide-x-reverse divide-slate-200">
        <div className="p-4 text-center sm:text-right">
          <div className="text-xs text-slate-500">إجمالي الطلبات</div>
          <div className="text-2xl font-bold text-slate-900 font-mono-num mt-1">{stats.total}</div>
        </div>
        <div className="p-4 text-center sm:text-right">
          <div className="text-xs text-slate-500">قيد المتابعة</div>
          <div className="text-2xl font-bold text-amber-700 dark:text-amber-400 font-mono-num mt-1">
            {stats.activeCount}
          </div>
        </div>
        <div className="p-4 text-center sm:text-right">
          <div className="text-xs text-slate-500">مكتملة</div>
          <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 font-mono-num mt-1">
            {stats.completedCount}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="ابحث بالرقم المرجعي أو القناة أو رقم المحفظة..."
            className="w-full h-10 pr-9 pl-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | PortalRequestStatus)}
          className="h-10 px-3 rounded-lg border border-slate-200 bg-white text-sm text-slate-900"
        >
          <option value="all">جميع الحالات</option>
          {(Object.keys(PORTAL_STATUS_META) as PortalRequestStatus[]).map((st) => (
            <option key={st} value={st}>
              {PORTAL_STATUS_META[st].label}
            </option>
          ))}
        </select>
      </div>

      {/* Request List */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-slate-500 text-sm flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          جارٍ تحميل طلباتك...
        </div>
      ) : filteredRequests.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <p className="text-sm font-medium text-slate-800 mb-1">لا توجد طلبات مطابقة حالياً</p>
          <p className="text-xs text-slate-500 mb-4">
            ابدأ بإرسال طلب تحويل جديد عبر أي قناة متاحة.
          </p>
          <button
            type="button"
            onClick={onNewRequest}
            className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
          >
            إرسال طلب تحويل
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredRequests.map((req) => {
            const st = PORTAL_STATUS_META[req.status];
            return (
              <div key={req.id} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
                    <button
                      type="button"
                      onClick={() => handleCopy(req.id, req.refCode)}
                      className="inline-flex items-center gap-1 font-mono-num font-semibold text-slate-900 hover:text-teal-700 cursor-pointer"
                      title="نسخ الرقم المرجعي"
                    >
                      {req.refCode}
                      {copiedId === req.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-medium text-slate-800">{req.serviceName}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="text-slate-500 text-xs">{PORTAL_DIRECTION_LABELS[req.direction]}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <span className={`w-2 h-2 rounded-full ${st.dotClass}`} />
                    <span className={st.textClass}>{st.label}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                  <div>
                    <div className="text-xs text-slate-500">المبلغ</div>
                    <div className="font-mono-num font-bold text-slate-900 mt-0.5">
                      {req.amountValue.toLocaleString('en-US')} {req.currency}
                    </div>
                    {Boolean(req.feeAmount && req.feeAmount > 0) && (
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        عمولة {req.feePercent ?? 0}%:{' '}
                        <span className="font-mono-num">{req.feeAmount?.toLocaleString('en-US')}</span>{' '}
                        {req.currency}
                        <span aria-hidden="true"> · </span>
                        صافي:{' '}
                        <span className="font-mono-num font-semibold text-teal-800 dark:text-teal-300">
                          {(req.netAmount ?? req.amountValue).toLocaleString('en-US')} {req.currency}
                        </span>
                      </div>
                    )}
                    {req.targetCurrency &&
                      req.targetCurrency !== req.currency &&
                      typeof req.convertedNetAmount === 'number' &&
                      req.convertedNetAmount > 0 && (
                        <div className="text-[11px] text-teal-800 dark:text-teal-300 mt-1 rounded-md border border-teal-200 bg-teal-50/70 px-2 py-1 space-y-0.5">
                          <div className="font-semibold">
                            المبلغ بعد التحويل:{' '}
                            <span className="font-mono-num">
                              {req.convertedNetAmount.toLocaleString('en-US')} {req.targetCurrency}
                            </span>
                          </div>
                          {typeof req.exchangeRate === 'number' && req.exchangeRate > 0 && (
                            <div className="text-[10px] text-slate-600">
                              سعر الصرف الفوري:{' '}
                              <span className="font-mono-num">
                                1 {req.targetCurrency === 'EGP' ? req.currency : req.targetCurrency} ≈{' '}
                                {req.exchangeRate.toLocaleString('en-US', { maximumFractionDigits: 4 })} EGP
                              </span>
                              {req.exchangeRateSource === 'manual'
                                ? ' (سعر محدد من الإدارة)'
                                : req.exchangeRateSource === 'live'
                                  ? ' (سعر فوري مباشر)'
                                  : ''}
                            </div>
                          )}
                        </div>
                      )}
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">الحساب / المحفظة</div>
                    <div className="text-slate-800 font-mono-num text-xs mt-1 break-all">
                      {(req.fromBankName || req.fromBankCurrency || req.fromBankMethod) && (
                        <div className="font-sans text-[11px] font-semibold text-slate-700 mb-1">
                          {req.fromBankName || 'بنك'}
                          {req.fromBankCurrency ? ` (${req.fromBankCurrency})` : ''}
                          {req.fromBankMethod ? ` — ${PORTAL_BOP_METHOD_LABELS[req.fromBankMethod]}` : ''}
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span>{req.accountOrWallet || '-'}</span>
                        {req.accountOrWallet && (
                          <button
                            type="button"
                            onClick={() => handleCopy(`${req.id}-src`, req.accountOrWallet)}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-sans font-medium text-slate-600 cursor-pointer shrink-0"
                            title="نسخ رقم المحفظة أو الحساب"
                          >
                            {copiedId === `${req.id}-src` ? (
                              <>
                                <Check className="w-2.5 h-2.5 text-emerald-600" />
                                تم النسخ
                              </>
                            ) : (
                              <>
                                <Copy className="w-2.5 h-2.5 text-slate-400" />
                                نسخ
                              </>
                            )}
                          </button>
                        )}
                      </div>
                      {req.partyName && (
                        <span className="block text-slate-500 mt-0.5 font-sans">باسم: {req.partyName}</span>
                      )}
                      {req.direction === 'exchange' && req.targetServiceType && (() => {
                        const recvList = getRequestReceivers(req);
                        const receiveCurrency = req.targetCurrency || req.currency;
                        return (
                          <span className="block text-slate-600 mt-1 font-sans space-y-1">
                            <span className="block font-medium text-slate-700">
                              إلى: {req.toBankName || PORTAL_TRANSFER_TYPE_LABELS[req.targetServiceType]}
                              {req.toBankCurrency ? ` (${req.toBankCurrency})` : ''}
                              {req.toBankMethod ? ` — ${PORTAL_BOP_METHOD_LABELS[req.toBankMethod]}` : ''}
                              {recvList.length > 1 ? ` (${recvList.length} أرقام)` : ''}
                            </span>
                            {recvList.map((rec, idx) => {
                              const recCopyKey = `${req.id}-rec-${idx}`;
                              return (
                                <span
                                  key={recCopyKey}
                                  className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600"
                                >
                                  <span>
                                    {recvList.length > 1 ? `#${idx + 1}: ` : ''}
                                    <span className="font-mono-num text-slate-800">{rec.account}</span>
                                    {rec.partyName ? ` — باسم: ${rec.partyName}` : ''}
                                    {typeof rec.amount === 'number' && rec.amount > 0 ? (
                                      <span className="font-mono-num font-semibold text-teal-800 dark:text-teal-300">
                                        {' '}({rec.amount.toLocaleString('en-US')} {receiveCurrency})
                                      </span>
                                    ) : null}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(recCopyKey, rec.account)}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[10px] font-sans font-medium text-slate-600 cursor-pointer shrink-0"
                                    title="نسخ رقم الاستلام"
                                  >
                                    {copiedId === recCopyKey ? (
                                      <>
                                        <Check className="w-2.5 h-2.5 text-emerald-600" />
                                        تم النسخ
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-2.5 h-2.5 text-slate-400" />
                                        نسخ
                                      </>
                                    )}
                                  </button>
                                </span>
                              );
                            })}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">تاريخ الإرسال</div>
                    <div className="text-xs font-mono-num text-slate-700 mt-1">{req.createdAtCairo}</div>
                    {req.proofImageData && (
                      <button
                        type="button"
                        onClick={() => setLightboxImage(req.proofImageData || null)}
                        className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                      >
                        <img
                          src={req.proofImageData}
                          alt="صورة التحويل"
                          className="w-8 h-8 rounded object-cover border border-slate-200"
                        />
                        عرض صورة التحويل
                      </button>
                    )}
                  </div>
                </div>

                {(req.referenceNumber || req.proofSummary || req.notes) && (
                  <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1 pt-1">
                    {req.referenceNumber && (
                      <span>
                        مرجع: <span className="font-mono-num text-slate-800">{req.referenceNumber}</span>
                      </span>
                    )}
                    {req.proofSummary && <span>إثبات: {req.proofSummary}</span>}
                    {req.notes && <span>ملاحظة: {req.notes}</span>}
                  </div>
                )}

                {req.adminReply && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-800 space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold text-teal-800 dark:text-teal-300">
                      <MessageSquare className="w-3.5 h-3.5" />
                      رد المشرف
                      {req.repliedAtCairo && (
                        <span className="font-mono-num font-normal text-slate-500 mr-auto">
                          {req.repliedAtCairo}
                        </span>
                      )}
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap">{req.adminReply}</p>
                  </div>
                )}

                {req.status === 'pending' && (
                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => openProofUploader(req)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-teal-700/40 bg-teal-50/70 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 hover:bg-teal-100/70 text-xs font-semibold cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {req.proofImageData ? 'تحديث صورة التحويل' : 'إرفاق صورة التحويل'}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(req)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      تعديل البيانات
                    </button>
                    {confirmCancelId === req.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <span className="text-xs text-rose-700">تأكيد الإلغاء؟</span>
                        <button
                          type="button"
                          disabled={cancellingId === req.id}
                          onClick={() => handleCancel(req.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          نعم
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmCancelId(null)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600 text-xs cursor-pointer"
                        >
                          لا
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmCancelId(req.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 text-xs font-medium cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        إلغاء الطلب
                      </button>
                    )}
                  </div>
                )}

                {req.status === 'completed' && (() => {
                  const existingReview = myReviewsMap.get(req.id);
                  if (existingReview) {
                    return (
                      <div className="pt-2.5 border-t border-slate-100 flex flex-col gap-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-700 dark:text-amber-400">
                            تقييمك:
                            <span className="inline-flex items-center gap-0.5 mr-1">
                              {[1, 2, 3, 4, 5].map((s) => (
                                <Star
                                  key={s}
                                  className={`w-3.5 h-3.5 ${
                                    s <= existingReview.rating
                                      ? 'fill-amber-400 text-amber-500'
                                      : 'text-slate-200 dark:text-slate-700'
                                  }`}
                                />
                              ))}
                            </span>
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {existingReview.isApproved ? 'منشور على الموقع' : 'مخفي من الإدارة'}
                          </span>
                        </div>
                        <p className="text-slate-600 leading-relaxed whitespace-pre-wrap">
                          {existingReview.comment}
                        </p>
                      </div>
                    );
                  }
                  return (
                    <div className="pt-2 border-t border-slate-100 flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() => openReviewModal(req)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/70 text-xs font-semibold cursor-pointer"
                      >
                        <Star className="w-3.5 h-3.5" />
                        تقييم العملية / إضافة تعليق
                      </button>
                    </div>
                  );
                })()}
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Pending Request Modal */}
      {editingReq && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-bold text-slate-900 text-base">
                تعديل الطلب <span className="font-mono-num">{editingReq.refCode}</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingReq(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">رقم المحفظة / الحساب المُرسَل منه</label>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={editAccount}
                  onChange={(e) => setEditAccount(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">اسم صاحب الحساب المُحول منه</label>
                <input
                  type="text"
                  maxLength={120}
                  value={editPartyName}
                  onChange={(e) => setEditPartyName(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>
            {editingReq.direction === 'exchange' && (
              <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    أرقام الاستلام ({editReceivers.length})
                  </span>
                  {editReceivers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetNet = editingReq.netAmount ?? editingReq.amountValue;
                        const count = editReceivers.length;
                        const totalCents = Math.round(targetNet * 100);
                        const baseCents = Math.floor(totalCents / count);
                        const rem = totalCents - baseCents * count;
                        setEditReceivers((prev) =>
                          prev.map((row, i) => ({
                            ...row,
                            amount: String(Math.round((baseCents + (i === 0 ? rem : 0))) / 100),
                          }))
                        );
                      }}
                      className="text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                    >
                      توزيع الصافي بالتساوي
                    </button>
                  )}
                </div>
                {editReceivers.map((row, idx) => (
                  <div
                    key={`edit-rec-${idx}`}
                    className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2"
                  >
                    {editReceivers.length > 1 && (
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-slate-700 font-mono-num">
                          رقم الاستلام #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditReceivers((prev) =>
                              prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="text-rose-700 hover:text-rose-800 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          حذف
                        </button>
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          رقم / عنوان الاستلام *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={200}
                          value={row.account}
                          onChange={(e) =>
                            setEditReceivers((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, account: e.target.value } : r))
                            )
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs font-mono-num"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          اسم المستفيد *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={120}
                          value={row.partyName}
                          onChange={(e) =>
                            setEditReceivers((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, partyName: e.target.value } : r))
                            )
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs"
                        />
                      </div>
                    </div>
                    {editReceivers.length > 1 && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          المبلغ ({editingReq.currency}) — اختياري
                        </label>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min={0}
                          value={row.amount}
                          onChange={(e) =>
                            setEditReceivers((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, amount: e.target.value } : r))
                            )
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 text-xs font-mono-num"
                        />
                      </div>
                    )}
                  </div>
                ))}
                {editReceivers.length < MAX_RECEIVER_ACCOUNTS && (
                  <button
                    type="button"
                    onClick={() =>
                      setEditReceivers((prev) =>
                        prev.length >= MAX_RECEIVER_ACCOUNTS
                          ? prev
                          : [...prev, { account: '', partyName: '', amount: '' }]
                      )
                    }
                    className="w-full h-8 rounded-lg border border-dashed border-teal-600/60 bg-white hover:bg-teal-50/50 text-teal-800 dark:text-teal-300 text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    إضافة رقم محفظة آخر للاستلام
                  </button>
                )}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">رقم التواصل</label>
                <input
                  type="tel"
                  maxLength={40}
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">الرقم المرجعي</label>
                <input
                  type="text"
                  maxLength={120}
                  value={editRef}
                  onChange={(e) => setEditRef(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ملخص إثبات التحويل</label>
              <input
                type="text"
                maxLength={300}
                value={editProof}
                onChange={(e) => setEditProof(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">ملاحظات</label>
              <textarea
                rows={3}
                maxLength={1000}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full p-3 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingReq(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {savingEdit ? 'جارٍ الحفظ...' : 'حفظ التعديل'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Upload Receipt Proof Modal */}
      {proofReq && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-bold text-slate-900 text-base">
                إرفاق صورة التحويل <span className="font-mono-num">{proofReq.refCode}</span>
              </h3>
              <button
                type="button"
                onClick={() => setProofReq(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              ref={proofInputRef}
              type="file"
              accept="image/*"
              onChange={handleProofFileSelect}
              className="hidden"
            />

            {proofImageDraft ? (
              <div className="space-y-2.5">
                <img
                  src={proofImageDraft}
                  alt="معاينة الإيصال"
                  className="max-h-56 mx-auto rounded-lg border border-slate-200 object-contain"
                />
                <div className="flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => proofInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-700 cursor-pointer"
                  >
                    تغيير الصورة
                  </button>
                  <button
                    type="button"
                    onClick={() => setProofImageDraft('')}
                    className="px-3 py-1.5 rounded-lg border border-rose-200 text-xs text-rose-700 inline-flex items-center gap-1 cursor-pointer"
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
                onClick={() => proofInputRef.current?.click()}
                className="w-full rounded-xl border-2 border-dashed border-slate-300 hover:border-teal-600 p-7 flex flex-col items-center gap-2 text-center cursor-pointer"
              >
                {compressingProof ? (
                  <Loader2 className="w-6 h-6 text-teal-700 animate-spin" />
                ) : (
                  <ImagePlus className="w-7 h-7 text-teal-700" />
                )}
                <span className="text-xs font-semibold text-slate-800">
                  {compressingProof ? 'جارٍ ضغط الصورة...' : 'اضغط لاختيار صورة إيصال التحويل'}
                </span>
              </button>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">رقم مرجع التحويل (اختياري)</label>
              <input
                type="text"
                maxLength={120}
                value={proofRefDraft}
                onChange={(e) => setProofRefDraft(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm font-mono-num"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setProofReq(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={!proofImageDraft || uploadingProof}
                onClick={handleUploadProof}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {uploadingProof ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                إرسال الصورة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-size Image Lightbox Modal */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-w-3xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-3 -left-3 w-8 h-8 rounded-full bg-white text-slate-800 shadow flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={lightboxImage}
              alt="صورة إيصال التحويل"
              className="max-h-[85vh] rounded-xl bg-white object-contain border border-slate-200"
            />
          </div>
        </div>
      )}

      {/* Submit Verified Review Modal */}
      {reviewReq && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitReview}
            className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="font-bold text-slate-900 text-base">تقييم العملية المكتملة</h3>
                <p className="text-xs text-slate-500 mt-0.5 font-mono-num">
                  {reviewReq.refCode} · {reviewReq.serviceName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewReq(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-center">
              <div className="text-xs font-medium text-slate-700">اختر التقييم</div>
              <div className="flex items-center justify-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setReviewRating(star)}
                    aria-label={`${star} نجوم`}
                    className="p-1 cursor-pointer transition-transform hover:scale-110"
                  >
                    <Star
                      className={`w-7 h-7 ${
                        star <= reviewRating
                          ? 'fill-amber-400 text-amber-500'
                          : 'text-slate-300 dark:text-slate-700'
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                تعليقك على التجربة (يظهر باسم مختصر بدون بيانات خاصة)
              </label>
              <textarea
                rows={4}
                required
                minLength={2}
                maxLength={400}
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="مثال: تحويل سريع وتعامل محترم جداً، تم الاستلام في دقائق."
                className="w-full p-3 rounded-lg border border-slate-300 text-sm"
              />
              <div className="text-[11px] text-slate-400 text-left font-mono-num mt-1">
                {reviewComment.length}/400
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReviewReq(null)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-medium cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={submittingReview || reviewComment.trim().length < 2}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {submittingReview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                نشر التعليق
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
