import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Camera, CheckCircle2, Image as ImageIcon, Trash2, UploadCloud, UserPlus } from 'lucide-react';
import {
  CHANNEL_LIMIT_RULES,
  cleanWalletNumberInput,
  collectKnownWalletNumbers,
  computeDirectionLimitReport,
  computeWalletNumberNetBalances,
  isLimitChannel,
  makeWalletGroupKey,
  normalizeWalletNumberKey,
  type LimitChannel,
  type LimitDirection,
  type WalletNumberNetBalance,
} from '../shared/limits.ts';
import { formatPiasters } from '../shared/money.ts';
import {
  CHANNEL_LABELS,
  type IncomingTransaction,
  type OutgoingTransaction,
  type ProfitMethod,
  type RecipientRecord,
  type TransferChannel,
  type WalletBankLimitCard,
  type WalletRecord,
} from '../shared/types.ts';
import { ChannelBrandIcon } from './ChannelBrandIcon.tsx';

export interface WalletReferenceOption {
  value: string;
  normalized: string;
  label: string;
  sublabel: string;
  channel: TransferChannel;
  walletId?: number;
}

/**
 * Collects all reference-number choices from the user's own wallets and known numbers.
 */
export function buildReferenceWalletOptions(
  wallets: WalletRecord[],
  incoming: IncomingTransaction[] = [],
  outgoing: OutgoingTransaction[] = [],
  limitCards: WalletBankLimitCard[] = []
): WalletReferenceOption[] {
  const seen = new Set<string>();
  const options: WalletReferenceOption[] = [];

  for (const w of sortWalletsPrefer2027(wallets)) {
    if (!w.isActive) continue;
    const rawId = cleanWalletNumberInput(w.accountIdentifier);
    const val = rawId || w.name.trim();
    if (!val) continue;
    const norm = normalizeWalletNumberKey(val) || val.toLowerCase();
    const key = `${w.walletType}::${norm}`;
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({
      value: val,
      normalized: norm,
      label: w.name,
      sublabel: rawId ? `${CHANNEL_LABELS[w.walletType]} · ${rawId}` : CHANNEL_LABELS[w.walletType],
      channel: w.walletType,
      walletId: w.id,
    });
  }

  for (const card of limitCards) {
    const rawNum = cleanWalletNumberInput(card.accountNumber || '');
    const displayName = (card.name || '').trim();
    const val = rawNum || displayName;
    if (!val) continue;
    const norm = normalizeWalletNumberKey(val) || val.toLowerCase();
    const key = `${card.channel}::${norm}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = displayName || rawNum;
    options.push({
      value: val,
      normalized: norm,
      label,
      sublabel:
        rawNum && label !== rawNum
          ? `${CHANNEL_LABELS[card.channel]} · ${rawNum}`
          : CHANNEL_LABELS[card.channel],
      channel: card.channel,
    });
  }

  const known = collectKnownWalletNumbers(wallets, incoming, outgoing);
  for (const k of known) {
    const key = `${k.channel}::${k.normalized}`;
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({
      value: k.number,
      normalized: k.normalized,
      label: k.number,
      sublabel: k.label,
      channel: k.channel,
    });
  }

  return options;
}

export function isKnownWalletReference(
  refValue: string,
  options: WalletReferenceOption[]
): boolean {
  const cleaned = cleanWalletNumberInput(refValue);
  if (!cleaned) return false;
  const norm = normalizeWalletNumberKey(cleaned) || cleaned.toLowerCase();
  return options.some((o) => o.normalized === norm || o.value.trim().toLowerCase() === cleaned.toLowerCase());
}

interface ReferenceWalletSelectProps {
  value: string;
  onChange: (nextValue: string) => void;
  options: WalletReferenceOption[];
  preferredChannel?: TransferChannel;
  label?: string;
  placeholder?: string;
}

const MANUAL_OPTION = '__manual__';

function getWalletYearPriority(text: string): number {
  if (text.includes('2027')) return 0;
  if (text.includes('2026')) return 2;
  return 1;
}

export function sortWalletsPrefer2027(wallets: WalletRecord[]): WalletRecord[] {
  return [...wallets].sort((a, b) => {
    const pa = getWalletYearPriority(`${a.name} ${a.bankOrNetwork || ''}`);
    const pb = getWalletYearPriority(`${b.name} ${b.bankOrNetwork || ''}`);
    return pa - pb;
  });
}

function getReferenceOptionKey(opt: WalletReferenceOption): string {
  return `${opt.channel}::${opt.normalized}::${opt.walletId ?? 'k'}`;
}

export const ReferenceWalletSelect: React.FC<ReferenceWalletSelectProps> = ({
  value,
  onChange,
  options,
  preferredChannel,
  label = 'الرقم المرجعي (من محافظك أو يدوي)',
  placeholder = 'أدخل الرقم المرجعي يدوياً',
}) => {
  const visibleOptions = useMemo(() => {
    return options
      .filter((opt) => !opt.label.includes('2026') && !opt.sublabel.includes('2026'))
      .sort((a, b) => {
        const pa = getWalletYearPriority(`${a.label} ${a.sublabel}`);
        const pb = getWalletYearPriority(`${b.label} ${b.sublabel}`);
        return pa - pb;
      });
  }, [options]);

  const findBestMatch = (val: string) => {
    if (!val) return undefined;
    if (preferredChannel) {
      const channelMatch = visibleOptions.find((o) => o.value === val && o.channel === preferredChannel);
      if (channelMatch) return channelMatch;
    }
    return visibleOptions.find((o) => o.value === val);
  };

  const [selectedKey, setSelectedKey] = useState<string>(() => {
    const m = findBestMatch(value);
    return m ? getReferenceOptionKey(m) : '';
  });
  const matchedOption = useMemo(() => {
    if (!value) return undefined;
    if (selectedKey) {
      const byKey = visibleOptions.find((o) => getReferenceOptionKey(o) === selectedKey && o.value === value);
      if (byKey) return byKey;
    }
    return findBestMatch(value);
  }, [value, selectedKey, visibleOptions, preferredChannel]);

  const [manualMode, setManualMode] = useState<boolean>(() => Boolean(value) && !matchedOption);

  const selectValue = manualMode
    ? MANUAL_OPTION
    : matchedOption
    ? getReferenceOptionKey(matchedOption)
    : '';

  return (
    <div className="space-y-1.5">
      <label className="block text-sm font-medium text-slate-700">{label}</label>
      <select
        value={selectValue}
        onChange={(e) => {
          const pickedKey = e.target.value;
          if (pickedKey === MANUAL_OPTION) {
            setManualMode(true);
            setSelectedKey('');
            if (matchedOption) onChange('');
          } else if (!pickedKey) {
            setManualMode(false);
            setSelectedKey('');
            onChange('');
          } else {
            const opt = visibleOptions.find((o) => getReferenceOptionKey(o) === pickedKey);
            setManualMode(false);
            setSelectedKey(pickedKey);
            onChange(opt ? opt.value : '');
          }
        }}
        className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-slate-900/15"
      >
        <option value="">-- بدون رقم مرجعي / اختر محفظة --</option>
        {visibleOptions.map((opt) => {
          const optKey = getReferenceOptionKey(opt);
          return (
            <option key={optKey} value={optKey}>
              {opt.label} — {opt.sublabel}
            </option>
          );
        })}
        <option value={MANUAL_OPTION}>رقم مرجعي يدوي آخر...</option>
      </select>
      {manualMode && (
        <input
          type="text"
          dir="ltr"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full px-3.5 py-2 text-sm font-mono-num text-right border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15"
        />
      )}
      <p className="text-[11px] text-slate-500">
        اختياري للتوثيق والبحث فقط — لا يؤثر على الأرصدة أو الأرباح أو حدود المحافظ.
      </p>
    </div>
  );
};

export interface AlternativeNumberSuggestion {
  channel: LimitChannel;
  walletNumberDisplay: string;
  walletId: number | null;
  walletName: string;
  dailyRemainingPiasters: number | null;
  monthlyRemainingPiasters: number | null;
  dailyPercent: number | null;
  monthlyPercent: number | null;
  actualRemainingPiasters: number | null;
}

export function findLeastUsedAlternative(params: {
  channel: TransferChannel;
  direction: LimitDirection;
  currentNormalized: string;
  txDateCairo: string;
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
  minActualBalanceNeeded?: number;
}): AlternativeNumberSuggestion | null {
  const {
    channel,
    direction,
    currentNormalized,
    txDateCairo,
    incoming,
    outgoing,
    wallets,
    minActualBalanceNeeded = 0,
  } = params;
  if (!isLimitChannel(channel)) return null;

  const report = computeDirectionLimitReport({
    direction,
    incoming,
    outgoing,
    wallets,
    targetDateCairo: txDateCairo,
    channelFilter: channel,
  });

  const balances = computeWalletNumberNetBalances({ incoming, outgoing, wallets });
  const balMap = new Map<string, WalletNumberNetBalance>();
  for (const b of balances) balMap.set(b.key, b);

  const candidates = report.wallets.filter((w) => {
    if (currentNormalized && w.walletNumberNormalized === currentNormalized) return false;
    if (w.status === 'exceeded') return false;
    if (direction === 'send' && minActualBalanceNeeded > 0) {
      const bal = balMap.get(w.key);
      if (bal && bal.netRemainingPiasters < minActualBalanceNeeded) return false;
    }
    return true;
  });

  if (candidates.length === 0) return null;

  // Sort by lowest max usage percentage (daily vs monthly), then highest monthly remaining
  candidates.sort((a, b) => {
    const maxA = a.isUnlimited ? -1 : Math.max(a.dailyPercent ?? 0, a.monthlyPercent ?? 0);
    const maxB = b.isUnlimited ? -1 : Math.max(b.dailyPercent ?? 0, b.monthlyPercent ?? 0);
    if (maxA !== maxB) return maxA - maxB;
    return (b.monthlyRemainingPiasters ?? Number.MAX_SAFE_INTEGER) - (a.monthlyRemainingPiasters ?? Number.MAX_SAFE_INTEGER);
  });

  const best = candidates[0];
  const bal = balMap.get(best.key);
  return {
    channel: best.channel,
    walletNumberDisplay: best.walletNumberDisplay,
    walletId: best.linkedWallet?.id ?? null,
    walletName: best.linkedWalletNames[0] || CHANNEL_LIMIT_RULES[best.channel].shortLabel,
    dailyRemainingPiasters: best.dailyRemainingPiasters,
    monthlyRemainingPiasters: best.monthlyRemainingPiasters,
    dailyPercent: best.dailyPercent,
    monthlyPercent: best.monthlyPercent,
    actualRemainingPiasters: bal ? bal.netRemainingPiasters : null,
  };
}

export function getWalletNumberBalanceMap(
  incoming: IncomingTransaction[],
  outgoing: OutgoingTransaction[],
  wallets: WalletRecord[]
): Map<string, WalletNumberNetBalance> {
  const balances = computeWalletNumberNetBalances({ incoming, outgoing, wallets });
  const map = new Map<string, WalletNumberNetBalance>();
  for (const b of balances) map.set(b.key, b);
  return map;
}

export function lookupActualRemainingForWallet(
  wallet: WalletRecord,
  balMap: Map<string, WalletNumberNetBalance>
): WalletNumberNetBalance | null {
  if (!isLimitChannel(wallet.walletType)) return null;
  const norm = normalizeWalletNumberKey(wallet.accountIdentifier);
  if (!norm) return null;
  return balMap.get(makeWalletGroupKey(wallet.walletType, norm)) ?? null;
}

export interface DuplicateMatch {
  id: number;
  txCode: string;
  txDateCairo: string;
  amountPiasters: number;
  counterparty: string;
  reason: string;
  within30Min: boolean;
}

function parseCairoDisplayToMs(dateStr: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:\s+|T)(\d{2}):(\d{2})(?::(\d{2}))?/.exec((dateStr || '').trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s || 0));
}

/**
 * Detects probable duplicate incoming/outgoing entries before saving.
 * Never flags a duplicate based on referenceNumber alone when referenceNumber matches one of the user's own wallet numbers.
 */
export function findPotentialDuplicates(params: {
  direction: 'incoming' | 'outgoing';
  amountPiasters: number;
  txDateCairo: string;
  counterpartyName: string;
  counterpartyPhone: string;
  referenceNumber: string;
  referenceOptions: WalletReferenceOption[];
  existingIncoming: IncomingTransaction[];
  existingOutgoing: OutgoingTransaction[];
}): DuplicateMatch[] {
  const {
    direction,
    amountPiasters,
    txDateCairo,
    counterpartyName,
    counterpartyPhone,
    referenceNumber,
    referenceOptions,
    existingIncoming,
    existingOutgoing,
  } = params;

  if (!Number.isInteger(amountPiasters) || amountPiasters <= 0) return [];
  const targetDay = (txDateCairo || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDay)) return [];

  const targetMs = parseCairoDisplayToMs(txDateCairo);
  const normName = counterpartyName.trim().toLowerCase();
  const normPhone = normalizeWalletNumberKey(counterpartyPhone);
  const cleanRef = referenceNumber.trim().toLowerCase();
  const isOwnWalletRef = isKnownWalletReference(referenceNumber, referenceOptions);
  const checkCustomRef = Boolean(cleanRef) && !isOwnWalletRef;

  if (!normName && !normPhone && !checkCustomRef) return [];

  const matches: DuplicateMatch[] = [];
  const list = direction === 'incoming' ? existingIncoming : existingOutgoing;

  for (const tx of list) {
    if (tx.entryKind === 'reversal' || tx.hasReversal) continue;
    if (tx.amountPiasters !== amountPiasters) continue;
    const txDay = (tx.txDateCairo || '').slice(0, 10);
    if (txDay !== targetDay) continue;

    const txName =
      direction === 'incoming'
        ? ((tx as IncomingTransaction).senderName || '').trim().toLowerCase()
        : ((tx as OutgoingTransaction).recipientName || '').trim().toLowerCase();
    const txPhone = normalizeWalletNumberKey(
      direction === 'incoming'
        ? (tx as IncomingTransaction).senderPhone
        : (tx as OutgoingTransaction).recipientPhone
    );
    const txRef = (tx.referenceNumber || '').trim().toLowerCase();

    const phoneMatch = Boolean(normPhone && txPhone && normPhone === txPhone);
    const nameMatch = Boolean(normName && txName && normName === txName);
    const refMatch = Boolean(checkCustomRef && txRef && txRef === cleanRef);

    if (!phoneMatch && !nameMatch && !refMatch) continue;

    const txMs = parseCairoDisplayToMs(tx.txDateCairo);
    const within30Min = targetMs !== null && txMs !== null && Math.abs(targetMs - txMs) <= 30 * 60 * 1000;

    const reasons: string[] = [];
    if (phoneMatch) reasons.push('نفس رقم الهاتف');
    else if (nameMatch) reasons.push('نفس الاسم');
    if (refMatch) reasons.push('نفس الرقم المرجعي');
    if (within30Min) reasons.push('خلال 30 دقيقة');

    matches.push({
      id: tx.id,
      txCode: tx.txCode,
      txDateCairo: tx.txDateCairo,
      amountPiasters: tx.amountPiasters,
      counterparty:
        (direction === 'incoming'
          ? (tx as IncomingTransaction).senderName
          : (tx as OutgoingTransaction).recipientName) || '—',
      reason: reasons.join(' · '),
      within30Min,
    });
  }

  return matches.slice(0, 3);
}

export interface DuplicateWarningBannerProps {
  matches: DuplicateMatch[];
  confirmed: boolean;
  onConfirmChange: (checked: boolean) => void;
}

export const DuplicateWarningBanner: React.FC<DuplicateWarningBannerProps> = ({
  matches,
  confirmed,
  onConfirmChange,
}) => {
  if (matches.length === 0) return null;
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5 text-xs text-amber-950">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <div className="space-y-1 flex-1 min-w-0">
          <div className="font-bold text-amber-900">
            تنبيه: تم العثور على {matches.length === 1 ? 'عملية مشابهة' : `${matches.length} عمليات مشابهة`} في نفس اليوم!
          </div>
          <div className="space-y-1">
            {matches.map((m) => (
              <div
                key={m.id}
                className="bg-white/80 border border-amber-200 rounded-lg px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <span className="font-mono-num font-bold text-slate-900">{m.txCode}</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="text-slate-700">{m.counterparty}</span>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span className="text-amber-800">{m.reason}</span>
                </div>
                <div className="font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                  {formatPiasters(m.amountPiasters)} · {m.txDateCairo.slice(11, 16) || m.txDateCairo}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <label className="flex items-center gap-2 pt-1.5 border-t border-amber-200/80 cursor-pointer font-semibold text-amber-900 select-none">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => onConfirmChange(e.target.checked)}
          className="w-4 h-4 rounded border-amber-400 text-amber-700 focus:ring-amber-500"
        />
        <span>تأكيد: هذه العملية جديدة وليست مكررة</span>
      </label>
    </div>
  );
};

export interface ClientSuggestion {
  key: string;
  name: string;
  phone: string;
  preferredChannel: TransferChannel;
  source: 'saved' | 'history';
  defaultProfitMethod?: ProfitMethod | null;
  defaultProfitPercentThousandths?: number | null;
  defaultProfitFixedPiasters?: number | null;
  txCount?: number;
}

export function buildClientSuggestions(params: {
  mode: 'sender' | 'recipient';
  recipients: RecipientRecord[];
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
}): ClientSuggestion[] {
  const { mode, recipients, incoming, outgoing } = params;
  const list: ClientSuggestion[] = [];
  const seen = new Set<string>();

  const makeKey = (name: string, phone: string) =>
    `${name.trim().toLowerCase()}::${normalizeWalletNumberKey(phone)}`;

  for (const r of recipients) {
    if (r.role && r.role !== 'both' && r.role !== mode) continue;
    const key = makeKey(r.name, r.phone);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      key: `saved-${r.id}`,
      name: r.name,
      phone: r.phone,
      preferredChannel: r.preferredChannel,
      source: 'saved',
      defaultProfitMethod: r.defaultProfitMethod ?? null,
      defaultProfitPercentThousandths: r.defaultProfitPercentThousandths ?? null,
      defaultProfitFixedPiasters: r.defaultProfitFixedPiasters ?? null,
      txCount: r.transferCount,
    });
  }

  const historyMap = new Map<string, ClientSuggestion>();
  if (mode === 'sender') {
    for (const tx of incoming) {
      if (tx.entryKind === 'reversal') continue;
      const n = (tx.senderName || '').trim();
      const p = (tx.senderPhone || '').trim();
      if (!n && !p) continue;
      const k = makeKey(n, p);
      if (seen.has(k)) continue;
      const prev = historyMap.get(k);
      if (prev) {
        prev.txCount = (prev.txCount ?? 0) + 1;
      } else {
        historyMap.set(k, {
          key: `hist-in-${k}`,
          name: n || p,
          phone: p,
          preferredChannel: tx.channel,
          source: 'history',
          defaultProfitMethod: tx.profitMethod,
          defaultProfitPercentThousandths: tx.profitPercentThousandths,
          defaultProfitFixedPiasters: tx.profitFixedPiasters,
          txCount: 1,
        });
      }
    }
  } else {
    for (const tx of outgoing) {
      if (tx.entryKind === 'reversal') continue;
      const n = (tx.recipientName || '').trim();
      const p = (tx.recipientPhone || '').trim();
      if (!n && !p) continue;
      const k = makeKey(n, p);
      if (seen.has(k)) continue;
      const prev = historyMap.get(k);
      if (prev) {
        prev.txCount = (prev.txCount ?? 0) + 1;
      } else {
        historyMap.set(k, {
          key: `hist-out-${k}`,
          name: n || p,
          phone: p,
          preferredChannel: tx.channel,
          source: 'history',
          txCount: 1,
        });
      }
    }
  }

  const histSorted = Array.from(historyMap.values()).sort((a, b) => (b.txCount ?? 0) - (a.txCount ?? 0)).slice(0, 25);
  return [...list, ...histSorted];
}

interface ReceiptDropzoneProps {
  attachmentData: string | null;
  onChange: (dataUrl: string | null) => void;
  onError: (msg: string) => void;
  readFile: (file: File) => Promise<string>;
  label?: string;
}

export const ReceiptDropzone: React.FC<ReceiptDropzoneProps> = ({
  attachmentData,
  onChange,
  onError,
  readFile,
  label = 'صورة الإيصال (اختياري)',
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleFile = async (f: File | undefined | null) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) {
      onError('يرجى اختيار ملف صورة (PNG / JPG / WEBP)');
      return;
    }
    try {
      const url = await readFile(f);
      onChange(url);
    } catch (err: any) {
      onError(err?.message || 'تعذر قراءة الصورة');
    }
  };

  return (
    <div className="sm:col-span-2 space-y-1.5">
      <label className="block text-sm font-medium text-slate-700">{label}</label>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          await handleFile(f);
          e.target.value = '';
        }}
      />
      {attachmentData ? (
        <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-emerald-200 bg-emerald-50/40">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={attachmentData}
              alt="معاينة الإيصال"
              className="w-14 h-14 rounded-lg border border-slate-200 object-cover shrink-0 bg-white"
            />
            <div className="text-xs min-w-0">
              <div className="font-semibold text-emerald-800 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>تم إرفاق صورة الإيصال</span>
              </div>
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="text-slate-600 hover:text-slate-900 underline mt-1 cursor-pointer"
              >
                استبدال الصورة
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onChange(null)}
            className="p-2 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer shrink-0"
            title="حذف الصورة"
            aria-label="حذف الصورة"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={async (e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files?.[0];
            await handleFile(f);
          }}
          onClick={() => inputRef.current?.click()}
          className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border border-dashed cursor-pointer transition-colors ${
            dragging
              ? 'border-emerald-500 bg-emerald-50/60'
              : 'border-slate-300 bg-slate-50/70 hover:bg-slate-100/70'
          }`}
        >
          <div className="flex items-center gap-2.5 text-xs text-slate-600">
            <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 text-slate-500">
              <UploadCloud className="w-4 h-4" />
            </div>
            <div>
              <div className="font-semibold text-slate-800">اسحب صورة الإيصال هنا أو اضغط للرفع / التصوير</div>
              <div className="text-[11px] text-slate-500 mt-0.5">PNG / JPG / WEBP — بحد أقصى 1.8 ميجابايت</div>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 shrink-0">
            <Camera className="w-3.5 h-3.5" />
            <span>اختيار صورة</span>
          </span>
        </div>
      )}
    </div>
  );
};

interface AlternativeSuggestionCardProps {
  suggestion: AlternativeNumberSuggestion | null;
  direction: LimitDirection;
  onSelect: (suggestion: AlternativeNumberSuggestion) => void;
}

export const AlternativeSuggestionCard: React.FC<AlternativeSuggestionCardProps> = ({
  suggestion,
  direction,
  onSelect,
}) => {
  if (!suggestion) return null;
  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <ChannelBrandIcon channel={suggestion.channel} size="xs" framed />
        <div className="min-w-0">
          <div className="font-semibold text-indigo-950">
            بديل مقترح (الأقل استخداماً):{' '}
            <span dir="ltr" className="font-mono-num inline-block">
              {suggestion.walletNumberDisplay}
            </span>
          </div>
          <div className="text-[11px] text-indigo-800/80 font-mono-num">
            {suggestion.dailyRemainingPiasters !== null
              ? `متبقي يومي: ${formatPiasters(suggestion.dailyRemainingPiasters)}`
              : 'اليومي مفتوح'}
            {suggestion.monthlyRemainingPiasters !== null
              ? ` · شهري: ${formatPiasters(suggestion.monthlyRemainingPiasters)}`
              : ''}
            {direction === 'send' && suggestion.actualRemainingPiasters !== null
              ? ` · رصيد فعلي: ${formatPiasters(suggestion.actualRemainingPiasters)}`
              : ''}
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={() => onSelect(suggestion)}
        className="px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-[11px] font-semibold cursor-pointer shrink-0"
      >
        استخدام هذا الرقم
      </button>
    </div>
  );
};

export const QuickSaveClientButton: React.FC<{
  onClick: () => void;
  saving: boolean;
  saved: boolean;
  disabled?: boolean;
  label?: string;
}> = ({ onClick, saving, saved, disabled = false, label = 'حفظ كعميل متكرر' }) => (
  <button
    type="button"
    disabled={disabled || saving || saved}
    onClick={onClick}
    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-60 ${
      saved
        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
    }`}
  >
    {saved ? <CheckCircle2 className="w-3.5 h-3.5" /> : <UserPlus className="w-3.5 h-3.5" />}
    <span>{saved ? 'تم الحفظ' : saving ? 'جارٍ الحفظ...' : label}</span>
  </button>
);

// Keep ImageIcon exported cleanly if needed
export { ImageIcon };
