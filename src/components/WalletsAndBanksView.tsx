import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Coins,
  Copy,
  Landmark,
  Pencil,
  Plus,
  RefreshCw,
  Smartphone,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { computeDirectionLimitReport, isLimitChannel, normalizeWalletNumberKey } from '../shared/limits.ts';
import { formatPiasters, getCairoNow, parseEgpToPiasters } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import type {
  AuthUser,
  IncomingTransaction,
  OutgoingTransaction,
  TransferChannel,
  WalletBankLimitCard,
  WalletBankLimitUnit,
  WalletBankTrackingMode,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';

interface WalletsAndBanksViewProps {
  user: AuthUser;
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
}

type ChannelFilter = 'all' | TransferChannel;

const CHANNEL_OPTIONS: { value: TransferChannel; label: string; shortLabel: string; defaultUnit: WalletBankLimitUnit }[] = [
  { value: 'vodafone_cash', label: 'فودافون كاش', shortLabel: 'فودافون كاش', defaultUnit: 'EGP' },
  { value: 'orange_cash', label: 'أورنج كاش', shortLabel: 'أورنج كاش', defaultUnit: 'EGP' },
  { value: 'etisalat_cash', label: 'اتصالات كاش', shortLabel: 'اتصالات كاش', defaultUnit: 'EGP' },
  { value: 'instapay', label: 'إنستاباي (InstaPay)', shortLabel: 'إنستاباي', defaultUnit: 'EGP' },
  { value: 'usdt', label: 'USDT', shortLabel: 'USDT', defaultUnit: 'USDT' },
  { value: 'bank_account', label: 'حساب بنكي', shortLabel: 'بنك', defaultUnit: 'EGP' },
  { value: 'other', label: 'أخرى', shortLabel: 'أخرى', defaultUnit: 'EGP' },
];

const CHANNEL_META: Record<TransferChannel, { label: string; badgeClass: string }> = {
  vodafone_cash: { label: 'فودافون كاش', badgeClass: 'bg-red-50 text-red-700 border-red-200' },
  orange_cash: { label: 'أورنج كاش', badgeClass: 'bg-orange-50 text-orange-700 border-orange-200' },
  etisalat_cash: { label: 'اتصالات كاش', badgeClass: 'bg-lime-50 text-lime-800 border-lime-200' },
  instapay: { label: 'إنستاباي', badgeClass: 'bg-purple-50 text-purple-700 border-purple-200' },
  usdt: { label: 'USDT', badgeClass: 'bg-teal-50 text-teal-700 border-teal-200' },
  bank_account: { label: 'بنك', badgeClass: 'bg-sky-50 text-sky-700 border-sky-200' },
  other: { label: 'أخرى', badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' },
};

const FILTER_TABS: { key: ChannelFilter; label: string }[] = [
  { key: 'all', label: 'الكل' },
  { key: 'vodafone_cash', label: 'فودافون كاش' },
  { key: 'orange_cash', label: 'أورنج كاش' },
  { key: 'etisalat_cash', label: 'اتصالات كاش' },
  { key: 'instapay', label: 'إنستاباي' },
  { key: 'usdt', label: 'USDT' },
  { key: 'bank_account', label: 'البنوك' },
];

type LimitHealth = 'safe' | 'warning' | 'danger';

function formatLimitAmount(piasters: number, unit: WalletBankLimitUnit): string {
  const safe = Math.max(0, Math.round(piasters));
  if (unit === 'USDT') {
    const val = safe / 100;
    const formatted = val.toLocaleString('en-US', {
      minimumFractionDigits: safe % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
    return `${formatted} USDT`;
  }
  return formatPiasters(safe);
}

function piastersToInput(piasters: number): string {
  if (!piasters || piasters <= 0) return '0';
  return piasters % 100 === 0 ? String(piasters / 100) : (piasters / 100).toFixed(2);
}

function parseNonNegativeToPiasters(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return 0;
  const parsed = parseEgpToPiasters(cleaned);
  if (Number.isNaN(parsed) || parsed < 0) return null;
  return parsed;
}

function computeMeter(limitPiasters: number, remainingPiasters: number): {
  remainingPiasters: number;
  usedPercent: number;
  remainingPercent: number;
  health: LimitHealth;
  hasLimit: boolean;
} {
  const safeRemaining = Math.max(0, remainingPiasters);
  if (limitPiasters <= 0) {
    return {
      remainingPiasters: safeRemaining,
      usedPercent: 0,
      remainingPercent: 100,
      health: 'safe',
      hasLimit: false,
    };
  }
  const clampedRemaining = Math.min(safeRemaining, limitPiasters);
  const remainingPercent = (clampedRemaining / limitPiasters) * 100;
  const usedPercent = Math.min(100, Math.max(0, Math.round(((limitPiasters - clampedRemaining) / limitPiasters) * 100)));
  const health: LimitHealth =
    clampedRemaining <= 0 ? 'danger' : remainingPercent <= 20 ? 'warning' : 'safe';
  return {
    remainingPiasters: safeRemaining,
    usedPercent,
    remainingPercent,
    health,
    hasLimit: true,
  };
}

function worstHealth(a: LimitHealth, b: LimitHealth): LimitHealth {
  if (a === 'danger' || b === 'danger') return 'danger';
  if (a === 'warning' || b === 'warning') return 'warning';
  return 'safe';
}

const HEALTH_STYLE: Record<
  LimitHealth,
  {
    label: string;
    cardBorder: string;
    topBar: string;
    badge: string;
    dot: string;
  }
> = {
  safe: {
    label: 'متاح',
    cardBorder: 'border-emerald-200 hover:border-emerald-300',
    topBar: 'bg-emerald-500',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dot: 'bg-emerald-500',
  },
  warning: {
    label: 'قريب من الانتهاء',
    cardBorder: 'border-orange-300 hover:border-orange-400',
    topBar: 'bg-orange-500',
    badge: 'bg-orange-50 text-orange-700 border-orange-200',
    dot: 'bg-orange-500',
  },
  danger: {
    label: 'منتهي الحد',
    cardBorder: 'border-rose-300 hover:border-rose-400',
    topBar: 'bg-rose-600',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    dot: 'bg-rose-600',
  },
};

const CardChannelIcon: React.FC<{ channel: TransferChannel }> = ({ channel }) => {
  if (isLimitChannel(channel)) {
    return <ChannelBrandIcon channel={channel} size="md" framed />;
  }
  if (channel === 'orange_cash') {
    return (
      <span className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-orange-50 border border-orange-200 text-orange-600 shrink-0">
        <Smartphone className="w-5 h-5" />
      </span>
    );
  }
  if (channel === 'etisalat_cash') {
    return (
      <span className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-lime-50 border border-lime-200 text-lime-700 shrink-0">
        <Smartphone className="w-5 h-5" />
      </span>
    );
  }
  if (channel === 'usdt') {
    return (
      <span className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-teal-50 border border-teal-200 text-teal-700 shrink-0">
        <Coins className="w-5 h-5" />
      </span>
    );
  }
  if (channel === 'bank_account') {
    return (
      <span className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 shrink-0">
        <Landmark className="w-5 h-5" />
      </span>
    );
  }
  return (
    <span className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 text-slate-600 shrink-0">
      <Wallet className="w-5 h-5" />
    </span>
  );
};

interface FormState {
  name: string;
  channel: TransferChannel;
  accountNumber: string;
  unit: WalletBankLimitUnit;
  trackingMode: WalletBankTrackingMode;
  dailyLimit: string;
  monthlyLimit: string;
  dailyRemaining: string;
  monthlyRemaining: string;
}

const DEFAULT_FORM: FormState = {
  name: '',
  channel: 'vodafone_cash',
  accountNumber: '',
  unit: 'EGP',
  trackingMode: 'manual',
  dailyLimit: '60000',
  monthlyLimit: '200000',
  dailyRemaining: '60000',
  monthlyRemaining: '200000',
};

export const WalletsAndBanksView: React.FC<WalletsAndBanksViewProps> = ({
  user,
  incoming,
  outgoing,
}) => {
  const canManage = userHasPermission(user, 'fin.wallets_banks.manage');

  const [cards, setCards] = useState<WalletBankLimitCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ChannelFilter>('all');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<WalletBankLimitCard | null>(null);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [busy, setBusy] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<WalletBankLimitCard | null>(null);
  const [copiedCardId, setCopiedCardId] = useState<string | null>(null);

  const handleCopyAccountNumber = useCallback(async (card: WalletBankLimitCard) => {
    const value = (card.accountNumber || '').trim();
    if (!value) return;
    let copied = false;
    try {
      await navigator.clipboard.writeText(value);
      copied = true;
    } catch {
      try {
        const el = document.createElement('textarea');
        el.value = value;
        el.setAttribute('readonly', '');
        el.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(el);
        el.select();
        copied = document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedCardId(card.id);
      const label =
        card.channel === 'usdt'
          ? 'عنوان USDT'
          : card.channel === 'instapay'
          ? 'معرف إنستاباي'
          : card.channel === 'bank_account'
          ? 'رقم الحساب البنكي'
          : 'رقم المحفظة';
      setNotice(`تم نسخ ${label}: ${value}`);
      window.setTimeout(() => {
        setCopiedCardId((prev) => (prev === card.id ? null : prev));
      }, 2000);
    } else {
      setError('تعذر النسخ تلقائياً، يرجى تحديد الرقم ونسخه يدوياً');
    }
  }, []);

  const loadCards = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listWalletBankLimits();
      setCards(res.cards);
    } catch (err: any) {
      setError(err.message || 'تعذر تحميل بيانات المحافظ والبنوك');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCards();
  }, [loadCards, user.workspaceId]);

  const sendReport = useMemo(
    () =>
      computeDirectionLimitReport({
        direction: 'send',
        incoming,
        outgoing,
        wallets: [],
        targetDateCairo: getCairoNow().cairoDate,
      }),
    [incoming, outgoing]
  );

  const liveLookup = useMemo(() => {
    const map = new Map<
      string,
      {
        dailyLimit: number | null;
        monthlyLimit: number | null;
        dailyRemaining: number | null;
        monthlyRemaining: number | null;
      }
    >();
    for (const item of sendReport.wallets) {
      const key = `${item.channel}:${item.walletNumberNormalized}`;
      map.set(key, {
        dailyLimit: item.dailyLimitPiasters,
        monthlyLimit: item.monthlyLimitPiasters,
        dailyRemaining: item.dailyRemainingPiasters,
        monthlyRemaining: item.monthlyRemainingPiasters,
      });
    }
    return map;
  }, [sendReport]);

  const enrichedCards = useMemo(() => {
    return cards.map((card) => {
      let dailyLimit = card.dailyLimitPiasters;
      let monthlyLimit = card.monthlyLimitPiasters;
      let dailyRemaining = card.dailyRemainingPiasters;
      let monthlyRemaining = card.monthlyRemainingPiasters;

      if (card.trackingMode === 'auto_outgoing' && isLimitChannel(card.channel) && card.accountNumber.trim()) {
        const key = `${card.channel}:${normalizeWalletNumberKey(card.accountNumber)}`;
        const found = liveLookup.get(key);
        if (found) {
          if (found.dailyLimit !== null && found.dailyRemaining !== null) {
            dailyLimit = found.dailyLimit;
            dailyRemaining = Math.max(0, found.dailyRemaining);
          }
          if (found.monthlyLimit !== null && found.monthlyRemaining !== null) {
            monthlyLimit = found.monthlyLimit;
            monthlyRemaining = Math.max(0, found.monthlyRemaining);
          }
        }
      }

      const daily = computeMeter(dailyLimit, dailyRemaining);
      const monthly = computeMeter(monthlyLimit, monthlyRemaining);
      const overallHealth = worstHealth(daily.health, monthly.health);
      return {
        card,
        daily,
        monthly,
        overallHealth,
      };
    });
  }, [cards, liveLookup]);

  const filteredCards = useMemo(() => {
    if (filter === 'all') return enrichedCards;
    return enrichedCards.filter((item) => item.card.channel === filter);
  }, [enrichedCards, filter]);

  const counts = useMemo(() => {
    let safe = 0;
    let warning = 0;
    let danger = 0;
    for (const item of enrichedCards) {
      if (item.overallHealth === 'danger') danger += 1;
      else if (item.overallHealth === 'warning') warning += 1;
      else safe += 1;
    }
    return { total: enrichedCards.length, safe, warning, danger };
  }, [enrichedCards]);

  const openCreateModal = () => {
    setEditingCard(null);
    setForm(DEFAULT_FORM);
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (card: WalletBankLimitCard) => {
    setEditingCard(card);
    setForm({
      name: card.name,
      channel: card.channel,
      accountNumber: card.accountNumber,
      unit: card.unit,
      trackingMode: card.trackingMode,
      dailyLimit: piastersToInput(card.dailyLimitPiasters),
      monthlyLimit: piastersToInput(card.monthlyLimitPiasters),
      dailyRemaining: piastersToInput(card.dailyRemainingPiasters),
      monthlyRemaining: piastersToInput(card.monthlyRemainingPiasters),
    });
    setError(null);
    setModalOpen(true);
  };

  const handleChannelChange = (ch: TransferChannel) => {
    const opt = CHANNEL_OPTIONS.find((o) => o.value === ch);
    const nextUnit: WalletBankLimitUnit = opt?.defaultUnit ?? 'EGP';
    const nextMode: WalletBankTrackingMode =
      isLimitChannel(ch) ? form.trackingMode : 'manual';
    if (!editingCard && ch === 'instapay') {
      setForm((prev) => ({
        ...prev,
        channel: ch,
        unit: nextUnit,
        trackingMode: nextMode,
        dailyLimit: '120000',
        monthlyLimit: '400000',
        dailyRemaining: '120000',
        monthlyRemaining: '400000',
      }));
      return;
    }
    if (!editingCard && ch === 'vodafone_cash') {
      setForm((prev) => ({
        ...prev,
        channel: ch,
        unit: nextUnit,
        trackingMode: nextMode,
        dailyLimit: '60000',
        monthlyLimit: '200000',
        dailyRemaining: '60000',
        monthlyRemaining: '200000',
      }));
      return;
    }
    setForm((prev) => ({ ...prev, channel: ch, unit: nextUnit, trackingMode: nextMode }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const dailyLimitPiasters = parseNonNegativeToPiasters(form.dailyLimit);
    const monthlyLimitPiasters = parseNonNegativeToPiasters(form.monthlyLimit);
    const dailyRemainingPiasters = parseNonNegativeToPiasters(form.dailyRemaining);
    const monthlyRemainingPiasters = parseNonNegativeToPiasters(form.monthlyRemaining);

    if (
      dailyLimitPiasters === null ||
      monthlyLimitPiasters === null ||
      dailyRemainingPiasters === null ||
      monthlyRemainingPiasters === null
    ) {
      setError('يرجى إدخال أرقام صحيحة للحدود اليومية والشهرية');
      return;
    }

    if (!form.name.trim()) {
      setError('يرجى إدخال اسم المحفظة أو البنك');
      return;
    }

    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        channel: form.channel,
        accountNumber: form.accountNumber.trim(),
        unit: form.unit,
        dailyLimitPiasters,
        monthlyLimitPiasters,
        dailyRemainingPiasters,
        monthlyRemainingPiasters,
        trackingMode: isLimitChannel(form.channel) ? form.trackingMode : ('manual' as WalletBankTrackingMode),
      };
      if (editingCard) {
        await api.updateWalletBankLimit(editingCard.id, payload);
        setNotice(`تم تحديث بيانات «${payload.name}» بنجاح`);
      } else {
        await api.createWalletBankLimit(payload);
        setNotice(`تم إضافة «${payload.name}» بنجاح`);
      }
      setModalOpen(false);
      await loadCards();
    } catch (err: any) {
      setError(err.message || 'تعذر حفظ البيانات');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.deleteWalletBankLimit(deleteTarget.id);
      const removed = deleteTarget.name;
      setDeleteTarget(null);
      setNotice(`تم حذف «${removed}» بنجاح`);
      await loadCards();
    } catch (err: any) {
      setError(err.message || 'تعذر حذف البطاقة');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">المحافظ والبنوك</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            عرض المتبقي من الحد اليومي والحد الشهري لكل محفظة إلكترونية وإنستاباي وUSDT وبنك مع مؤشر حالة اللون ونسبة الاستهلاك
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadCards()}
            disabled={loading}
            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>

          {canManage && (
            <button
              type="button"
              onClick={openCreateModal}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة محفظة / بنك</span>
            </button>
          )}
        </div>
      </div>

      {/* Status Legend / Quick Summary */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 font-medium">
          الإجمالي: <strong className="font-mono-num text-slate-900">{counts.total}</strong>
        </span>
        <span className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          متاح: <strong className="font-mono-num">{counts.safe}</strong>
        </span>
        <span className="px-3 py-1.5 rounded-lg bg-orange-50 border border-orange-200 text-orange-800 font-medium inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-orange-500" />
          قريب من الانتهاء: <strong className="font-mono-num">{counts.warning}</strong>
        </span>
        <span className="px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-medium inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-rose-600" />
          منتهي: <strong className="font-mono-num">{counts.danger}</strong>
        </span>
      </div>

      {/* Channel Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {FILTER_TABS.map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs sm:text-sm">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm">
          {notice}
        </div>
      )}

      {/* Cards Grid */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-sm text-slate-500">
          جارٍ تحميل المحافظ والبنوك...
        </div>
      ) : filteredCards.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <Landmark className="w-6 h-6" />
          </div>
          <div className="text-sm font-bold text-slate-800">
            {cards.length === 0 ? 'لا توجد محافظ أو بنوك مضافة بعد' : 'لا توجد عناصر ضمن هذا التصنيف'}
          </div>
          <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
            {canManage
              ? 'اضغط على «إضافة محفظة / بنك» لإضافة محافظك الإلكترونية وحسابات إنستاباي وUSDT ومتابعة المتبقي من الحد اليومي والشهري فقط.'
              : 'لم يتم إضافة أي محافظ أو بنوك للمتابعة بعد.'}
          </p>
          {canManage && cards.length === 0 && (
            <button
              type="button"
              onClick={openCreateModal}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة أول محفظة / بنك</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredCards.map(({ card, daily, monthly, overallHealth }) => {
            const style = HEALTH_STYLE[overallHealth];
            const channelMeta = CHANNEL_META[card.channel] ?? CHANNEL_META.other;
            return (
              <div
                key={card.id}
                className={`bg-white border rounded-2xl overflow-hidden shadow-xs transition-colors ${style.cardBorder}`}
              >
                {/* Status Accent Bar */}
                <div className={`h-1.5 w-full ${style.topBar}`} />

                <div className="p-4 space-y-4">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <CardChannelIcon channel={card.channel} />
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 truncate">{card.name}</h3>
                        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                          <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${channelMeta.badgeClass}`}>
                            {channelMeta.label}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1.5 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${style.badge}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
                        {style.label}
                      </span>
                      {canManage && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(card)}
                            title="تعديل"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(card)}
                            title="حذف"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Copyable Wallet Number / InstaPay Handle / Bank Account / USDT Address */}
                  {card.accountNumber && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/90">
                      <span
                        className="text-xs font-mono-num font-semibold text-slate-700 truncate select-all min-w-0"
                        dir="ltr"
                        title={card.accountNumber}
                      >
                        {card.accountNumber}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyAccountNumber(card)}
                        aria-label={
                          card.channel === 'usdt'
                            ? 'نسخ عنوان USDT'
                            : card.channel === 'instapay'
                            ? 'نسخ معرف إنستاباي'
                            : card.channel === 'bank_account'
                            ? 'نسخ رقم الحساب البنكي'
                            : 'نسخ رقم المحفظة'
                        }
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer ${
                          copiedCardId === card.id
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        {copiedCardId === card.id ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>تم النسخ</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>{card.channel === 'usdt' ? 'نسخ USDT' : 'نسخ'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {/* Two Side-by-Side Boxes: Daily Limit | Monthly Limit (REMAINING ONLY + Blue Progress Bar) */}
                  <div className="grid grid-cols-2 gap-3">
                    {/* Box 1: Daily Remaining */}
                    <div
                      className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 ${
                        daily.health === 'danger'
                          ? 'bg-rose-50/70 border-rose-200'
                          : daily.health === 'warning'
                          ? 'bg-orange-50/70 border-orange-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-slate-600">الحد اليومي</span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${HEALTH_STYLE[daily.health].dot}`}
                          title={HEALTH_STYLE[daily.health].label}
                        />
                      </div>

                      <div className="text-center py-0.5">
                        <div className="text-[10px] text-slate-500 mb-0.5">المتبقي</div>
                        <div
                          className={`text-sm sm:text-base font-bold font-mono-num leading-tight ${
                            daily.health === 'danger'
                              ? 'text-rose-700'
                              : daily.health === 'warning'
                              ? 'text-orange-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {daily.hasLimit ? formatLimitAmount(daily.remainingPiasters, card.unit) : 'مفتوح'}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-blue-600 rounded-full transition-all duration-300"
                            style={{ width: `${daily.hasLimit ? daily.usedPercent : 0}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-500">
                          <span>نسبة الانتهاء</span>
                          <span className="font-semibold text-blue-700">
                            {daily.hasLimit ? `${daily.usedPercent}%` : '0%'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Box 2: Monthly Remaining */}
                    <div
                      className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 ${
                        monthly.health === 'danger'
                          ? 'bg-rose-50/70 border-rose-200'
                          : monthly.health === 'warning'
                          ? 'bg-orange-50/70 border-orange-200'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-slate-600">الحد الشهري</span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${HEALTH_STYLE[monthly.health].dot}`}
                          title={HEALTH_STYLE[monthly.health].label}
                        />
                      </div>

                      <div className="text-center py-0.5">
                        <div className="text-[10px] text-slate-500 mb-0.5">المتبقي</div>
                        <div
                          className={`text-sm sm:text-base font-bold font-mono-num leading-tight ${
                            monthly.health === 'danger'
                              ? 'text-rose-700'
                              : monthly.health === 'warning'
                              ? 'text-orange-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {monthly.hasLimit ? formatLimitAmount(monthly.remainingPiasters, card.unit) : 'مفتوح'}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-blue-600 rounded-full transition-all duration-300"
                            style={{ width: `${monthly.hasLimit ? monthly.usedPercent : 0}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10px] font-mono-num text-slate-500">
                          <span>نسبة الانتهاء</span>
                          <span className="font-semibold text-blue-700">
                            {monthly.hasLimit ? `${monthly.usedPercent}%` : '0%'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSubmit}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editingCard ? 'تعديل المحفظة / البنك' : 'إضافة محفظة / بنك جديد'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">النوع *</label>
                <select
                  value={form.channel}
                  onChange={(e) => handleChannelChange(e.target.value as TransferChannel)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  {CHANNEL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">العملة *</label>
                <select
                  value={form.unit}
                  onChange={(e) => setForm((p) => ({ ...p, unit: e.target.value as WalletBankLimitUnit }))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="EGP">جنيه مصري (ج.م)</option>
                  <option value="USDT">USDT</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">الاسم الظاهر *</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="مثال: فودافون كاش 1 أو إنستاباي الأهلي أو USDT Binance"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  رقم المحفظة / المعرف / العنوان (اختياري)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  dir="ltr"
                  value={form.accountNumber}
                  onChange={(e) => setForm((p) => ({ ...p, accountNumber: e.target.value }))}
                  placeholder="010... أو name@instapay"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono-num"
                />
              </div>
            </div>

            {isLimitChannel(form.channel) && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-xs font-semibold text-slate-800">طريقة تحديث المتبقي</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, trackingMode: 'manual' }))}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer ${
                      form.trackingMode === 'manual'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    إدخال يدوي
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, trackingMode: 'auto_outgoing' }))}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer ${
                      form.trackingMode === 'auto_outgoing'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    مزامنة من الصادر تلقائياً
                  </button>
                </div>
                {form.trackingMode === 'auto_outgoing' && (
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    يُحسب المتبقي تلقائياً عند تطابق رقم المحفظة أو إنستاباي مع الحركات المسجلة، وتُستخدم القيم أدناه كاحتياطي إذا لم تُوجد حركات.
                  </p>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="p-3 rounded-xl border border-slate-200 space-y-2.5">
                <div className="text-xs font-bold text-slate-800">الحد اليومي</div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">الحد الكلي (0 = مفتوح)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    dir="ltr"
                    value={form.dailyLimit}
                    onChange={(e) => setForm((p) => ({ ...p, dailyLimit: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] text-slate-600">المتبقي الحالي</label>
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, dailyRemaining: p.dailyLimit }))}
                      className="text-[10px] text-blue-600 hover:underline cursor-pointer"
                    >
                      تصفير الاستهلاك
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    dir="ltr"
                    value={form.dailyRemaining}
                    onChange={(e) => setForm((p) => ({ ...p, dailyRemaining: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg font-mono-num"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 space-y-2.5">
                <div className="text-xs font-bold text-slate-800">الحد الشهري</div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">الحد الكلي (0 = مفتوح)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    dir="ltr"
                    value={form.monthlyLimit}
                    onChange={(e) => setForm((p) => ({ ...p, monthlyLimit: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] text-slate-600">المتبقي الحالي</label>
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, monthlyRemaining: p.monthlyLimit }))}
                      className="text-[10px] text-blue-600 hover:underline cursor-pointer"
                    >
                      تصفير الاستهلاك
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    dir="ltr"
                    value={form.monthlyRemaining}
                    onChange={(e) => setForm((p) => ({ ...p, monthlyRemaining: e.target.value }))}
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg font-mono-num"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {busy ? 'جارٍ الحفظ...' : editingCard ? 'حفظ التعديلات' : 'إضافة'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-sm p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-rose-700">تأكيد الحذف</h3>
            <p className="text-sm text-slate-700 leading-relaxed">
              هل أنت متأكد من حذف <strong>{deleteTarget.name}</strong> من قسم المحافظ والبنوك؟
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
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
