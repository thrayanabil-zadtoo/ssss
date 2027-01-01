import {
  Check,
  GitFork,
  Loader2,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { getServiceIcon } from './PortalRequestForm';
import { savePortalService, seedDefaultPortalServices } from './portalService';
import {
  DEFAULT_COMMISSION_PERCENT,
  isWalletPairAllowed,
  type PortalServiceDoc,
  type PortalTransferType,
} from './types';

interface PortalWalletsManagerProps {
  services: PortalServiceDoc[];
  servicesFromFirestore: boolean;
  defaultCommissionPercent: number;
  defaultMinAmountEgp: number;
  onServicesUpdated: (services: PortalServiceDoc[], fromFirestore: boolean) => void;
  onOpenNewService: () => void;
  onOpenEditService: (svc: PortalServiceDoc) => void;
  onDeleteService: (svcId: string) => void;
  onNotify: (notice: { type: 'ok' | 'err'; text: string }) => void;
}

interface QuickDraft {
  availableAmountText: string;
  availableAmountValue: string;
  minAmountValue: string;
  commissionPercent: string;
}

export const PortalWalletsManager: React.FC<PortalWalletsManagerProps> = ({
  services,
  servicesFromFirestore,
  defaultCommissionPercent,
  defaultMinAmountEgp,
  onServicesUpdated,
  onOpenNewService,
  onOpenEditService,
  onDeleteService,
  onNotify,
}) => {
  const [seeding, setSeeding] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingCell, setSavingCell] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, QuickDraft>>({});

  const stats = useMemo(() => {
    const enabled = services.filter((s) => s.isEnabled).length;
    return { total: services.length, enabled, disabled: services.length - enabled };
  }, [services]);

  const getDraft = (svc: PortalServiceDoc): QuickDraft => {
    if (drafts[svc.id]) return drafts[svc.id];
    return {
      availableAmountText: svc.availableAmountText || '',
      availableAmountValue:
        typeof svc.availableAmountValue === 'number' ? String(svc.availableAmountValue) : '',
      minAmountValue: String(svc.minAmountValue ?? defaultMinAmountEgp ?? 200),
      commissionPercent: String(svc.commissionPercent ?? defaultCommissionPercent ?? DEFAULT_COMMISSION_PERCENT),
    };
  };

  const isDirty = (svc: PortalServiceDoc): boolean => {
    const d = drafts[svc.id];
    if (!d) return false;
    const origAvail = svc.availableAmountText || '';
    const origAvailVal =
      typeof svc.availableAmountValue === 'number' ? String(svc.availableAmountValue) : '';
    const origMinVal = String(svc.minAmountValue ?? defaultMinAmountEgp ?? 200);
    const origComm = String(svc.commissionPercent ?? defaultCommissionPercent ?? DEFAULT_COMMISSION_PERCENT);
    return (
      d.availableAmountText !== origAvail ||
      d.availableAmountValue !== origAvailVal ||
      d.minAmountValue !== origMinVal ||
      d.commissionPercent !== origComm
    );
  };

  const updateDraft = (svc: PortalServiceDoc, patch: Partial<QuickDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [svc.id]: { ...getDraft(svc), ...patch },
    }));
  };

  const handleSeedAll = async () => {
    setSeeding(true);
    try {
      const seeded = await seedDefaultPortalServices();
      onServicesUpdated(seeded, true);
      onNotify({ type: 'ok', text: 'تم حفظ جميع المحافظ والقنوات في قاعدة البيانات.' });
    } catch {
      onNotify({ type: 'err', text: 'تعذر حفظ القنوات الافتراضية.' });
    } finally {
      setSeeding(false);
    }
  };

  const persistSingleService = async (nextSvc: PortalServiceDoc): Promise<PortalServiceDoc[]> => {
    if (!servicesFromFirestore) {
      await seedDefaultPortalServices();
    }
    const saved = await savePortalService(nextSvc);
    const updatedList = services.map((s) => (s.id === saved.id ? saved : s));
    onServicesUpdated(updatedList, true);
    return updatedList;
  };

  const handleToggleEnabled = async (svc: PortalServiceDoc) => {
    setTogglingId(svc.id);
    try {
      await persistSingleService({ ...svc, isEnabled: !svc.isEnabled });
      onNotify({
        type: 'ok',
        text: !svc.isEnabled
          ? `تم تفعيل محفظة «${svc.name}» وإظهارها للزوار.`
          : `تم تعطيل محفظة «${svc.name}» وإخفاؤها عن الزوار.`,
      });
    } catch {
      onNotify({ type: 'err', text: 'تعذر تغيير حالة المحفظة.' });
    } finally {
      setTogglingId(null);
    }
  };

  const handleQuickSave = async (svc: PortalServiceDoc) => {
    const d = getDraft(svc);
    const numComm = Number(d.commissionPercent);
    if (!Number.isFinite(numComm) || numComm < 0 || numComm > 50) {
      onNotify({ type: 'err', text: 'نسبة العمولة يجب أن تكون بين 0% و 50%.' });
      return;
    }
    const numMin = Number(d.minAmountValue);
    if (!Number.isFinite(numMin) || numMin < 0 || numMin > 1000000) {
      onNotify({ type: 'err', text: 'أقل مبلغ للاستلام يجب أن يكون بين 0 و 1,000,000.' });
      return;
    }
    const availTrimmed = d.availableAmountValue.trim();
    let parsedAvailVal: number | undefined = undefined;
    if (availTrimmed !== '') {
      const n = Number(availTrimmed);
      if (!Number.isFinite(n) || n < 0 || n > 100000000) {
        onNotify({ type: 'err', text: 'الرصيد المتوفر الرقمي يجب أن يكون رقماً موجباً صحيحاً.' });
        return;
      }
      parsedAvailVal = Math.round(n * 100) / 100;
    }
    setSavingId(svc.id);
    try {
      const nextSvc: PortalServiceDoc = {
        ...svc,
        availableAmountText: d.availableAmountText.trim(),
        availableAmountValue: parsedAvailVal,
        minAmountValue: Math.round(numMin * 100) / 100,
        commissionPercent: Math.round(numComm * 100) / 100,
      };
      if (parsedAvailVal === undefined) {
        delete nextSvc.availableAmountValue;
      }
      await persistSingleService(nextSvc);
      setDrafts((prev) => {
        const copy = { ...prev };
        delete copy[svc.id];
        return copy;
      });
      onNotify({ type: 'ok', text: `تم حفظ المتوفر والحد الأدنى والعمولة لمحفظة «${svc.name}».` });
    } catch {
      onNotify({ type: 'err', text: 'تعذر حفظ القيمة المالية أو الحدود أو نسبة العمولة.' });
    } finally {
      setSavingId(null);
    }
  };

  const getEffectiveAllowedList = (svc: PortalServiceDoc): PortalTransferType[] => {
    const allOther = services
      .filter((s) => s.shortCode !== svc.shortCode)
      .map((s) => s.shortCode);
    if (!Array.isArray(svc.allowedTargetTypes)) {
      return allOther;
    }
    return svc.allowedTargetTypes.filter((code) => code !== svc.shortCode);
  };

  const handleTogglePair = async (fromSvc: PortalServiceDoc, targetCode: PortalTransferType) => {
    const key = `${fromSvc.id}->${targetCode}`;
    setSavingCell(key);
    try {
      const currentAllowed = getEffectiveAllowedList(fromSvc);
      const exists = currentAllowed.includes(targetCode);
      const nextAllowed = exists
        ? currentAllowed.filter((c) => c !== targetCode)
        : [...currentAllowed, targetCode];
      await persistSingleService({
        ...fromSvc,
        allowedTargetTypes: nextAllowed,
      });
    } catch {
      onNotify({ type: 'err', text: 'تعذر تحديث الربط بين المحافظ.' });
    } finally {
      setSavingCell(null);
    }
  };

  const handleSetRowAll = async (fromSvc: PortalServiceDoc, allowAll: boolean) => {
    setSavingCell(`${fromSvc.id}->*`);
    try {
      const nextAllowed = allowAll
        ? services
            .filter((s) => s.shortCode !== fromSvc.shortCode)
            .map((s) => s.shortCode)
        : [];
      await persistSingleService({
        ...fromSvc,
        allowedTargetTypes: nextAllowed,
      });
      onNotify({
        type: 'ok',
        text: allowAll
          ? `تم ربط «${fromSvc.name}» بجميع المحافظ الأخرى.`
          : `تم فك ارتباط «${fromSvc.name}» بجميع المحافظ الأخرى.`,
      });
    } catch {
      onNotify({ type: 'err', text: 'تعذر تحديث روابط المحفظة.' });
    } finally {
      setSavingCell(null);
    }
  };

  const otherServicesForSummary = (fromSvc: PortalServiceDoc) =>
    services.filter((s) => s.shortCode !== fromSvc.shortCode && s.isEnabled);

  return (
    <div className="space-y-6">
      {/* Header & Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">إدارة المحافظ والقنوات والربط بينها</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            فعّل أو عطّل أي محفظة، وحدد القيمة المالية المتوفرة، ونسبة العمولة لكل محفظة، واربط كل محفظة بالقنوات المسموح التحويل إليها.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          {!servicesFromFirestore && (
            <button
              type="button"
              onClick={handleSeedAll}
              disabled={seeding}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-teal-700 text-teal-800 hover:bg-teal-50 text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {seeding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              حفظ جميع القنوات بالقاعدة
            </button>
          )}
          <button
            type="button"
            onClick={onOpenNewService}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            إضافة محفظة / قناة
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-3 bg-white border border-slate-200 rounded-xl divide-x divide-x-reverse divide-slate-200">
        <div className="p-3.5 sm:p-4">
          <div className="text-xs text-slate-500">إجمالي المحافظ</div>
          <div className="text-xl sm:text-2xl font-bold font-mono-num text-slate-900 mt-1">{stats.total}</div>
        </div>
        <div className="p-3.5 sm:p-4">
          <div className="text-xs text-slate-500">مفعّلة للزوار</div>
          <div className="text-xl sm:text-2xl font-bold font-mono-num text-emerald-700 dark:text-emerald-400 mt-1">
            {stats.enabled}
          </div>
        </div>
        <div className="p-3.5 sm:p-4">
          <div className="text-xs text-slate-500">معطّلة حالياً</div>
          <div className="text-xl sm:text-2xl font-bold font-mono-num text-slate-500 mt-1">{stats.disabled}</div>
        </div>
      </div>

      {/* Per-Wallet Quick Control Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {services.map((svc) => {
          const Icon = getServiceIcon(svc.shortCode);
          const draft = getDraft(svc);
          const dirty = isDirty(svc);
          const activeTargets = otherServicesForSummary(svc);
          const allowedCount = activeTargets.filter((t) => isWalletPairAllowed(svc, t.shortCode)).length;
          const excludedNames = activeTargets
            .filter((t) => !isWalletPairAllowed(svc, t.shortCode))
            .map((t) => t.name);

          return (
            <div
              key={svc.id}
              className={`bg-white border rounded-xl p-4 flex flex-col gap-3.5 transition ${
                svc.isEnabled ? 'border-slate-200' : 'border-slate-200/70 opacity-80 bg-slate-50/50'
              }`}
            >
              {/* Top row */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                      svc.isEnabled
                        ? 'bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300'
                        : 'bg-slate-200/70 text-slate-500'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-bold text-slate-900 text-sm truncate">{svc.name}</h4>
                    <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                      {svc.processingTime || 'زمن تنفيذ مرن'}
                      <span aria-hidden="true"> · </span>
                      ترتيب <span className="font-mono-num">{svc.sortOrder}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={togglingId === svc.id}
                  onClick={() => handleToggleEnabled(svc)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer shrink-0 inline-flex items-center gap-1.5 disabled:opacity-60 ${
                    svc.isEnabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {togglingId === svc.id && <Loader2 className="w-3 h-3 animate-spin" />}
                  {svc.isEnabled ? 'مفعّلة' : 'موقفة'}
                </button>
              </div>

              {/* Inline Available Amount, Max Limit, Min Receive & Commission % */}
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      نص المتوفر للزبون (عرض)
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={draft.availableAmountText}
                      onChange={(e) => updateDraft(svc, { availableAmountText: e.target.value })}
                      placeholder="مثال: 25,000 ج.م متاح"
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      الرصيد المتوفر الرقمي (حد أقصى للتحويل)
                    </label>
                    <input
                      type="number"
                      step="any"
                      min={0}
                      max={100000000}
                      value={draft.availableAmountValue}
                      onChange={(e) => updateDraft(svc, { availableAmountValue: e.target.value })}
                      placeholder="مثال: 25000 (لا يُتجاوز)"
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-num text-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      أقل مبلغ للاستلام
                    </label>
                    <input
                      type="number"
                      step="any"
                      min={0}
                      max={1000000}
                      value={draft.minAmountValue}
                      onChange={(e) => updateDraft(svc, { minAmountValue: e.target.value })}
                      placeholder="مثال: 200"
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-num text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      العمولة (%)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min={0}
                      max={50}
                      value={draft.commissionPercent}
                      onChange={(e) => updateDraft(svc, { commissionPercent: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono-num text-slate-900"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!dirty || savingId === svc.id}
                    onClick={() => handleQuickSave(svc)}
                    className={`col-span-2 sm:col-span-1 h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      dirty
                        ? 'bg-teal-700 hover:bg-teal-800 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-500'
                    }`}
                  >
                    {savingId === svc.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    حفظ
                  </button>
                </div>
              </div>

              {/* Pairing summary + Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 text-xs">
                <div className="text-slate-600 min-w-0">
                  <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                    <GitFork className="w-3.5 h-3.5 text-teal-700" />
                    مرتبطة بـ <span className="font-mono-num">{allowedCount}/{activeTargets.length}</span>
                  </span>
                  {excludedNames.length > 0 && (
                    <span className="text-rose-700 dark:text-rose-300 mr-2">
                      مستثنى: {excludedNames.join('، ')}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenEditService(svc)}
                    className="px-3 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium cursor-pointer"
                  >
                    تعديل كامل والربط
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteService(svc.id)}
                    className="p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                    title="حذف المحفظة"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive Directional Wallet-to-Wallet Pairing Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h4 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <GitFork className="w-4 h-4 text-teal-700" />
              مصفوفة الربط الاتجاهي بين المحافظ
            </h4>
            <p className="text-xs text-slate-500 mt-0.5">
              كل صف يمثل المحفظة التي <strong>يرسل منها الزبون</strong>، وكل عمود يمثل المحفظة التي <strong>يستلم عليها</strong>. يمكنك منع اتجاه معين وترك العكس متاحاً (مثال: فودافون كاش ← USDT ممنوع، وUSDT ← فودافون كاش متاح).
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] shrink-0">
            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
              <span className="w-2.5 h-2.5 rounded bg-emerald-500 inline-block" />
              متاح
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
              <span className="w-2.5 h-2.5 rounded bg-rose-200 border border-rose-300 inline-block" />
              ممنوع
            </span>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs text-center border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 text-right font-bold text-slate-700 sticky right-0 bg-slate-50 z-10 border-l border-slate-200 whitespace-nowrap">
                  من (يرسل) ↓ / إلى (يستلم) ←
                </th>
                {services.map((col) => (
                  <th
                    key={`col-${col.id}`}
                    className={`py-2.5 px-2 font-semibold whitespace-nowrap ${
                      col.isEnabled ? 'text-slate-800' : 'text-slate-400 line-through'
                    }`}
                  >
                    {col.name}
                  </th>
                ))}
                <th className="py-2.5 px-2 font-semibold text-slate-600 whitespace-nowrap border-r border-slate-200">
                  سريع
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {services.map((row) => {
                const rowBusy = savingCell === `${row.id}->*`;
                return (
                  <tr key={`row-${row.id}`} className="hover:bg-slate-50/60">
                    <td
                      className={`py-2 px-3 text-right font-semibold sticky right-0 bg-white z-10 border-l border-slate-200 whitespace-nowrap ${
                        row.isEnabled ? 'text-slate-900' : 'text-slate-400 line-through'
                      }`}
                    >
                      {row.name}
                    </td>
                    {services.map((col) => {
                      if (row.shortCode === col.shortCode) {
                        return (
                          <td key={`${row.id}-${col.id}`} className="py-2 px-2 bg-slate-100/70 text-slate-400">
                            —
                          </td>
                        );
                      }
                      const allowed = isWalletPairAllowed(row, col.shortCode);
                      const cellBusy = savingCell === `${row.id}->${col.shortCode}` || rowBusy;
                      return (
                        <td key={`${row.id}-${col.id}`} className="py-1.5 px-1.5">
                          <button
                            type="button"
                            disabled={cellBusy}
                            onClick={() => handleTogglePair(row, col.shortCode)}
                            title={`${row.name} ← ${col.name}: ${allowed ? 'متاح (اضغط للمنع)' : 'ممنوع (اضغط للسماح)'}`}
                            className={`w-full min-w-[54px] h-8 rounded-md text-[11px] font-semibold inline-flex items-center justify-center gap-1 border transition cursor-pointer disabled:opacity-60 ${
                              allowed
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                : 'border-rose-200 bg-rose-50/70 text-rose-700 hover:bg-rose-100'
                            }`}
                          >
                            {cellBusy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : allowed ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>متاح</span>
                              </>
                            ) : (
                              <>
                                <X className="w-3 h-3" />
                                <span>ممنوع</span>
                              </>
                            )}
                          </button>
                        </td>
                      );
                    })}
                    <td className="py-1.5 px-2 whitespace-nowrap border-r border-slate-200">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => handleSetRowAll(row, true)}
                          className="px-2 py-1 rounded border border-slate-200 hover:bg-emerald-50 hover:text-emerald-800 text-[10px] font-semibold text-slate-600 cursor-pointer"
                        >
                          الكل
                        </button>
                        <button
                          type="button"
                          disabled={rowBusy}
                          onClick={() => handleSetRowAll(row, false)}
                          className="px-2 py-1 rounded border border-slate-200 hover:bg-rose-50 hover:text-rose-700 text-[10px] font-semibold text-slate-600 cursor-pointer"
                        >
                          إلغاء
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
