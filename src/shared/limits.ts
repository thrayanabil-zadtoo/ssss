import type { IncomingTransaction, OutgoingTransaction, TransferChannel, WalletRecord } from './types.ts';

export type LimitChannel = 'vodafone_cash' | 'instapay';
export type LimitDirection = 'send' | 'receive';

export interface ChannelLimitRule {
  channel: LimitChannel;
  label: string;
  shortLabel: string;
  /** Minimum single transfer amount in piasters (1 EGP = 100 piasters), or null when not specified. */
  minPerTxPiasters: number | null;
  /** Maximum single outgoing transfer amount in piasters, or null when unlimited. */
  maxSendPerTxPiasters: number | null;
  /** Maximum single incoming transfer amount in piasters, or null when unlimited. */
  maxReceivePerTxPiasters: number | null;
  /** Daily outgoing limit per wallet in piasters, or null when unlimited. */
  dailySendPiasters: number | null;
  /** Monthly outgoing limit per wallet in piasters, or null when unlimited. */
  monthlySendPiasters: number | null;
  /** Daily incoming limit per wallet in piasters, or null when unlimited. */
  dailyReceivePiasters: number | null;
  /** Monthly incoming limit per wallet in piasters, or null when unlimited. */
  monthlyReceivePiasters: number | null;
  /** Maximum wallet balance in piasters, or null when not applicable. */
  maxWalletBalancePiasters: number | null;
  /** True when values are preliminary defaults awaiting user-confirmed limits. */
  isPreliminary: boolean;
  note?: string;
}

export const LIMIT_CHANNELS: LimitChannel[] = ['vodafone_cash', 'instapay'];

export const CHANNEL_LIMIT_RULES: Record<LimitChannel, ChannelLimitRule> = {
  vodafone_cash: {
    channel: 'vodafone_cash',
    label: 'فودافون كاش',
    shortLabel: 'فودافون كاش',
    // Verified from user-provided Vodafone Cash limits sheet:
    // min 5 EGP, max per tx 60,000 EGP, daily 60,000 EGP, monthly 200,000 EGP, max balance 200,000 EGP
    minPerTxPiasters: 500,
    maxSendPerTxPiasters: 6_000_000,
    maxReceivePerTxPiasters: 6_000_000,
    dailySendPiasters: 6_000_000,
    monthlySendPiasters: 20_000_000,
    dailyReceivePiasters: 6_000_000,
    monthlyReceivePiasters: 20_000_000,
    maxWalletBalancePiasters: 20_000_000,
    isPreliminary: false,
  },
  instapay: {
    channel: 'instapay',
    label: 'إنستاباي (InstaPay)',
    shortLabel: 'إنستاباي',
    // Verified from user-provided InstaPay sending limits sheet:
    // send: max per tx 70,000 EGP, daily 120,000 EGP, monthly 400,000 EGP
    // receive: open / unlimited per user confirmation
    minPerTxPiasters: null,
    maxSendPerTxPiasters: 7_000_000,
    maxReceivePerTxPiasters: null,
    dailySendPiasters: 12_000_000,
    monthlySendPiasters: 40_000_000,
    dailyReceivePiasters: null,
    monthlyReceivePiasters: null,
    maxWalletBalancePiasters: null,
    isPreliminary: false,
    note: 'الاستقبال مفتوح (بلا حد)',
  },
};

export function isLimitChannel(channel: TransferChannel | string | null | undefined): channel is LimitChannel {
  return channel === 'vodafone_cash' || channel === 'instapay';
}

export function getDirectionLimits(
  channel: LimitChannel,
  direction: LimitDirection
): {
  rule: ChannelLimitRule;
  minPerTxPiasters: number | null;
  maxPerTxPiasters: number | null;
  dailyLimitPiasters: number | null;
  monthlyLimitPiasters: number | null;
  isUnlimited: boolean;
} {
  const rule = CHANNEL_LIMIT_RULES[channel];
  const maxPerTxPiasters = direction === 'send' ? rule.maxSendPerTxPiasters : rule.maxReceivePerTxPiasters;
  const dailyLimitPiasters = direction === 'send' ? rule.dailySendPiasters : rule.dailyReceivePiasters;
  const monthlyLimitPiasters = direction === 'send' ? rule.monthlySendPiasters : rule.monthlyReceivePiasters;
  const isUnlimited =
    dailyLimitPiasters === null && monthlyLimitPiasters === null && maxPerTxPiasters === null;
  return {
    rule,
    minPerTxPiasters: isUnlimited ? null : rule.minPerTxPiasters,
    maxPerTxPiasters,
    dailyLimitPiasters,
    monthlyLimitPiasters,
    isUnlimited,
  };
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const EASTERN_ARABIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export function normalizeDigits(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(ARABIC_INDIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(EASTERN_ARABIC_DIGITS.indexOf(d)));
}

/**
 * Cleans user input for storage on a transaction (trimmed, Arabic digits converted, max 64 chars).
 */
export function cleanWalletNumberInput(raw: string | null | undefined): string {
  return normalizeDigits(String(raw ?? ''))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
}

/**
 * Normalizes a wallet identifier for grouping daily/monthly limits consistently.
 * - Converts Arabic-Indic digits to ASCII.
 * - Strips spaces, dashes, dots-not-in-IPA, parentheses.
 * - Normalizes Egyptian mobile numbers (+2010... / 002010... / 2010... -> 010...).
 * - Lowercases InstaPay addresses (e.g. Name@InstaPay -> name@instapay).
 */
export function normalizeWalletNumberKey(raw: string | null | undefined): string {
  const cleaned = cleanWalletNumberInput(raw).toLowerCase();
  if (!cleaned) return '';
  if (cleaned.includes('@')) {
    return cleaned.replace(/\s+/g, '');
  }
  const stripped = cleaned.replace(/[\s\-()_]/g, '');
  let digits = stripped.replace(/^\+/, '');
  if (/^\d+$/.test(digits)) {
    if (digits.startsWith('0020') && digits.length === 14 && digits[4] === '1') {
      digits = `0${digits.slice(4)}`;
    } else if (digits.startsWith('20') && digits.length === 12 && digits[2] === '1') {
      digits = `0${digits.slice(2)}`;
    } else if (digits.length === 10 && digits.startsWith('1')) {
      digits = `0${digits}`;
    }
    return digits;
  }
  return stripped;
}

export function makeWalletGroupKey(channel: LimitChannel, normalizedNumber: string): string {
  return `${channel}::${normalizedNumber}`;
}

export interface ResolvedLimitWallet {
  display: string;
  normalized: string;
  source: 'tx' | 'wallet' | 'none';
  linkedWallet: WalletRecord | null;
}

export function resolveTxLimitWalletNumber(
  tx: { channel: TransferChannel; walletId: number; limitWalletNumber?: string },
  walletsById: Map<number, WalletRecord>
): ResolvedLimitWallet {
  const linkedWallet = walletsById.get(tx.walletId) ?? null;
  const txNum = cleanWalletNumberInput(tx.limitWalletNumber);
  if (txNum) {
    return {
      display: txNum,
      normalized: normalizeWalletNumberKey(txNum),
      source: 'tx',
      linkedWallet,
    };
  }
  if (linkedWallet && isLimitChannel(tx.channel) && linkedWallet.walletType === tx.channel) {
    const walletNum = cleanWalletNumberInput(linkedWallet.accountIdentifier);
    if (walletNum) {
      return {
        display: walletNum,
        normalized: normalizeWalletNumberKey(walletNum),
        source: 'wallet',
        linkedWallet,
      };
    }
  }
  return {
    display: '',
    normalized: '',
    source: 'none',
    linkedWallet,
  };
}

export interface KnownWalletSuggestion {
  number: string;
  normalized: string;
  channel: LimitChannel;
  label: string;
}

export function collectKnownWalletNumbers(
  wallets: WalletRecord[],
  incoming: IncomingTransaction[] = [],
  outgoing: OutgoingTransaction[] = [],
  filterChannel?: TransferChannel
): KnownWalletSuggestion[] {
  const seen = new Map<string, KnownWalletSuggestion>();
  const targetChannel = filterChannel && isLimitChannel(filterChannel) ? filterChannel : null;

  for (const w of wallets) {
    if (!isLimitChannel(w.walletType)) continue;
    if (targetChannel && w.walletType !== targetChannel) continue;
    const num = cleanWalletNumberInput(w.accountIdentifier);
    const norm = normalizeWalletNumberKey(num);
    if (!norm) continue;
    const key = makeWalletGroupKey(w.walletType, norm);
    if (!seen.has(key)) {
      seen.set(key, {
        number: num,
        normalized: norm,
        channel: w.walletType,
        label: `${w.name} (${CHANNEL_LIMIT_RULES[w.walletType].shortLabel})`,
      });
    }
  }

  const addFromTx = (channel: TransferChannel, rawNum: string | undefined, walletName: string) => {
    if (!isLimitChannel(channel)) return;
    if (targetChannel && channel !== targetChannel) return;
    const num = cleanWalletNumberInput(rawNum);
    const norm = normalizeWalletNumberKey(num);
    if (!norm) return;
    const key = makeWalletGroupKey(channel, norm);
    const nextLabel = `${CHANNEL_LIMIT_RULES[channel].shortLabel}${walletName ? ` · ${walletName}` : ''}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, {
        number: num,
        normalized: norm,
        channel,
        label: nextLabel,
      });
    } else if (existing.label.includes('2026') && walletName && !walletName.includes('2026')) {
      seen.set(key, {
        ...existing,
        label: nextLabel,
      });
    }
  };

  for (const tx of incoming) addFromTx(tx.channel, tx.limitWalletNumber, tx.walletName);
  for (const tx of outgoing) addFromTx(tx.channel, tx.limitWalletNumber, tx.walletName);

  return Array.from(seen.values());
}

export type LimitStatus = 'ok' | 'warning' | 'exceeded' | 'unlimited';

export function getLimitStatus(
  dailyPct: number | null,
  monthlyPct: number | null,
  isUnlimited = false
): LimitStatus {
  if (isUnlimited || (dailyPct === null && monthlyPct === null)) return 'unlimited';
  const maxPct = Math.max(dailyPct ?? 0, monthlyPct ?? 0);
  if (maxPct >= 100) return 'exceeded';
  if (maxPct >= 80) return 'warning';
  return 'ok';
}

export interface LimitLedgerEntry {
  id: number;
  direction: LimitDirection;
  txCode: string;
  txDateCairo: string;
  datePart: string;
  channel: LimitChannel;
  walletGroupKey: string;
  walletNumberDisplay: string;
  walletNumberNormalized: string;
  walletNumberSource: 'tx' | 'wallet';
  walletId: number;
  walletName: string;
  /** For receive: senderName. For send: recipientName. */
  counterpartyName: string;
  counterpartyPhone: string;
  /** User who recorded / initiated the transfer. */
  operatorUsername: string;
  amountPiasters: number;
  referenceNumber: string;
  dailyUsedAfterPiasters: number;
  dailyRemainingAfterPiasters: number | null;
  monthlyUsedAfterPiasters: number;
  monthlyRemainingAfterPiasters: number | null;
  dailyLimitPiasters: number | null;
  monthlyLimitPiasters: number | null;
  isUnlimited: boolean;
  isOnTargetDate: boolean;
  belowMinPerTx: boolean;
  exceedsMaxPerTx: boolean;
}

export interface WalletLimitSummary {
  key: string;
  channel: LimitChannel;
  rule: ChannelLimitRule;
  walletNumberDisplay: string;
  walletNumberNormalized: string;
  linkedWallet: WalletRecord | null;
  linkedWalletNames: string[];
  /** True when only this phone/IPA maps to linkedWallet, so its balance can be compared safely against maxWalletBalancePiasters. */
  canShowBalanceCap: boolean;
  hasExplicitTxNumber: boolean;
  isUnlimited: boolean;
  dailyLimitPiasters: number | null;
  dailyUsedPiasters: number;
  dailyRemainingPiasters: number | null;
  dailyPercent: number | null;
  monthlyLimitPiasters: number | null;
  monthlyUsedPiasters: number;
  monthlyRemainingPiasters: number | null;
  monthlyPercent: number | null;
  todayCount: number;
  monthCount: number;
  status: LimitStatus;
  latestEntry: LimitLedgerEntry | null;
  entries: LimitLedgerEntry[];
}

export interface CounterpartyLimitSummary {
  key: string;
  name: string;
  phone: string;
  txCountToday: number;
  txCountMonth: number;
  todayAmountPiasters: number;
  monthAmountPiasters: number;
  walletNumbers: string[];
  latestDateCairo: string;
  latestWalletRemainingDailyPiasters: number | null;
  latestWalletRemainingMonthlyPiasters: number | null;
  latestWalletNumber: string;
}

export interface UnassignedLimitTx {
  id: number;
  direction: LimitDirection;
  txCode: string;
  txDateCairo: string;
  channel: LimitChannel;
  status: 'approved' | 'pending';
  walletId: number;
  walletName: string;
  counterpartyName: string;
  counterpartyPhone: string;
  operatorUsername: string;
  amountPiasters: number;
}

export interface DirectionLimitReport {
  direction: LimitDirection;
  targetDate: string;
  targetMonth: string;
  wallets: WalletLimitSummary[];
  entries: LimitLedgerEntry[];
  counterparties: CounterpartyLimitSummary[];
  unassigned: UnassignedLimitTx[];
  totalWalletCount: number;
  cappedWalletCount: number;
  unlimitedWalletCount: number;
  vodafoneCount: number;
  instapayCount: number;
  warningCount: number;
  exceededCount: number;
  totalDailyLimitPiasters: number;
  cappedDailyUsedPiasters: number;
  unlimitedDailyUsedPiasters: number;
  totalDailyUsedPiasters: number;
  totalDailyRemainingPiasters: number;
  totalDailyPercent: number | null;
  totalMonthlyLimitPiasters: number;
  cappedMonthlyUsedPiasters: number;
  unlimitedMonthlyUsedPiasters: number;
  totalMonthlyUsedPiasters: number;
  totalMonthlyRemainingPiasters: number;
  totalMonthlyPercent: number | null;
  isFullyUnlimited: boolean;
  todayTxCount: number;
  monthTxCount: number;
  unassignedApprovedCount: number;
}

function calcPercent(used: number, limit: number | null): number | null {
  if (limit === null) return null;
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.max(0, Math.round((used / limit) * 1000) / 10);
}

interface NormalizedSourceTx {
  id: number;
  direction: LimitDirection;
  txCode: string;
  txDateCairo: string;
  channel: TransferChannel;
  status: 'approved' | 'pending';
  entryKind: 'normal' | 'reversal';
  hasReversal: boolean;
  walletId: number;
  walletName: string;
  limitWalletNumber?: string;
  counterpartyName: string;
  counterpartyPhone: string;
  operatorUsername: string;
  amountPiasters: number;
  referenceNumber: string;
}

function toNormalizedList(
  direction: LimitDirection,
  incoming: IncomingTransaction[],
  outgoing: OutgoingTransaction[]
): NormalizedSourceTx[] {
  if (direction === 'receive') {
    return incoming.map((t) => ({
      id: t.id,
      direction: 'receive',
      txCode: t.txCode,
      txDateCairo: t.txDateCairo || '',
      channel: t.channel,
      status: t.status,
      entryKind: t.entryKind === 'reversal' ? 'reversal' : 'normal',
      hasReversal: Boolean(t.hasReversal),
      walletId: t.walletId,
      walletName: t.walletName,
      limitWalletNumber: t.limitWalletNumber,
      counterpartyName: (t.senderName || '').trim(),
      counterpartyPhone: (t.senderPhone || '').trim(),
      operatorUsername: t.createdByUsername,
      amountPiasters: Number(t.amountPiasters || 0),
      referenceNumber: t.referenceNumber || '',
    }));
  }
  return outgoing.map((t) => ({
    id: t.id,
    direction: 'send',
    txCode: t.txCode,
    txDateCairo: t.txDateCairo || '',
    channel: t.channel,
    status: t.status,
    entryKind: t.entryKind === 'reversal' ? 'reversal' : 'normal',
    hasReversal: Boolean(t.hasReversal),
    walletId: t.walletId,
    walletName: t.walletName,
    limitWalletNumber: t.limitWalletNumber,
    counterpartyName: (t.recipientName || '').trim(),
    counterpartyPhone: (t.recipientPhone || '').trim(),
    operatorUsername: t.createdByUsername,
    amountPiasters: Number(t.amountPiasters || 0),
    referenceNumber: t.referenceNumber || '',
  }));
}

export function computeDirectionLimitReport(params: {
  direction: LimitDirection;
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
  targetDateCairo: string;
  channelFilter?: 'all' | LimitChannel;
}): DirectionLimitReport {
  const { direction, incoming, outgoing, wallets, channelFilter = 'all' } = params;
  const targetDate = params.targetDateCairo.slice(0, 10);
  const targetMonth = targetDate.slice(0, 7);

  const walletsById = new Map<number, WalletRecord>();
  for (const w of wallets) walletsById.set(w.id, w);

  interface Bucket {
    key: string;
    channel: LimitChannel;
    display: string;
    normalized: string;
    linkedWallet: WalletRecord | null;
    linkedWalletNames: Set<string>;
    linkedWalletIds: Set<number>;
    hasExplicitTxNumber: boolean;
    txs: { tx: NormalizedSourceTx; source: 'tx' | 'wallet' }[];
  }

  const buckets = new Map<string, Bucket>();

  // Seed active registered Vodafone Cash / InstaPay wallets that have an accountIdentifier
  for (const w of wallets) {
    if (!w.isActive || !isLimitChannel(w.walletType)) continue;
    if (channelFilter !== 'all' && w.walletType !== channelFilter) continue;
    const display = cleanWalletNumberInput(w.accountIdentifier);
    const normalized = normalizeWalletNumberKey(display);
    if (!normalized) continue;
    const key = makeWalletGroupKey(w.walletType, normalized);
    const existing = buckets.get(key);
    if (existing) {
      existing.linkedWalletNames.add(w.name);
      existing.linkedWalletIds.add(w.id);
    } else {
      buckets.set(key, {
        key,
        channel: w.walletType,
        display,
        normalized,
        linkedWallet: w,
        linkedWalletNames: new Set([w.name]),
        linkedWalletIds: new Set([w.id]),
        hasExplicitTxNumber: false,
        txs: [],
      });
    }
  }

  const allTxs = toNormalizedList(direction, incoming, outgoing);
  const unassigned: UnassignedLimitTx[] = [];

  for (const tx of allTxs) {
    if (tx.entryKind === 'reversal' || tx.hasReversal) continue;
    if (!isLimitChannel(tx.channel)) continue;
    if (channelFilter !== 'all' && tx.channel !== channelFilter) continue;

    const resolved = resolveTxLimitWalletNumber(tx, walletsById);
    if (resolved.source === 'none') {
      unassigned.push({
        id: tx.id,
        direction: tx.direction,
        txCode: tx.txCode,
        txDateCairo: tx.txDateCairo,
        channel: tx.channel,
        status: tx.status,
        walletId: tx.walletId,
        walletName: tx.walletName,
        counterpartyName: tx.counterpartyName,
        counterpartyPhone: tx.counterpartyPhone,
        operatorUsername: tx.operatorUsername,
        amountPiasters: tx.amountPiasters,
      });
      continue;
    }

    // Only approved normal non-reversed transactions consume active limits
    if (tx.status !== 'approved') continue;

    const key = makeWalletGroupKey(tx.channel, resolved.normalized);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        channel: tx.channel,
        display: resolved.display,
        normalized: resolved.normalized,
        linkedWallet: resolved.linkedWallet,
        linkedWalletNames: new Set(tx.walletName ? [tx.walletName] : []),
        linkedWalletIds: new Set(tx.walletId ? [tx.walletId] : []),
        hasExplicitTxNumber: resolved.source === 'tx',
        txs: [],
      };
      buckets.set(key, bucket);
    } else {
      if (tx.walletName) bucket.linkedWalletNames.add(tx.walletName);
      if (tx.walletId) bucket.linkedWalletIds.add(tx.walletId);
      if (resolved.source === 'tx') {
        bucket.hasExplicitTxNumber = true;
        if (!bucket.display) bucket.display = resolved.display;
      }
      if (!bucket.linkedWallet && resolved.linkedWallet) {
        bucket.linkedWallet = resolved.linkedWallet;
      }
    }

    const datePart = tx.txDateCairo.slice(0, 10);
    if (datePart.slice(0, 7) === targetMonth && datePart <= targetDate) {
      bucket.txs.push({ tx, source: resolved.source });
    }
  }

  // Count how many distinct wallet-number buckets share each accounting walletId (within same channel)
  const accountingWalletShareCount = new Map<string, number>();
  for (const b of buckets.values()) {
    if (b.linkedWallet) {
      const k = `${b.channel}::${b.linkedWallet.id}`;
      accountingWalletShareCount.set(k, (accountingWalletShareCount.get(k) ?? 0) + 1);
    }
  }

  const walletSummaries: WalletLimitSummary[] = [];
  const allEntries: LimitLedgerEntry[] = [];

  for (const b of buckets.values()) {
    const {
      rule,
      minPerTxPiasters,
      maxPerTxPiasters,
      dailyLimitPiasters,
      monthlyLimitPiasters,
      isUnlimited,
    } = getDirectionLimits(b.channel, direction);
    // Sort chronologically ascending to compute exact running remaining balances
    b.txs.sort((a, c) =>
      a.tx.txDateCairo !== c.tx.txDateCairo
        ? a.tx.txDateCairo.localeCompare(c.tx.txDateCairo)
        : a.tx.id - c.tx.id
    );

    let runningMonth = 0;
    const runningByDate = new Map<string, number>();
    let todayCount = 0;
    let todayUsed = 0;
    const entries: LimitLedgerEntry[] = [];

    for (const item of b.txs) {
      const { tx, source } = item;
      const datePart = tx.txDateCairo.slice(0, 10);
      const amt = Math.max(0, tx.amountPiasters);
      runningMonth += amt;
      const prevDay = runningByDate.get(datePart) ?? 0;
      const nextDay = prevDay + amt;
      runningByDate.set(datePart, nextDay);

      const isOnTargetDate = datePart === targetDate;
      if (isOnTargetDate) {
        todayCount += 1;
        todayUsed = nextDay;
      }

      const entry: LimitLedgerEntry = {
        id: tx.id,
        direction: tx.direction,
        txCode: tx.txCode,
        txDateCairo: tx.txDateCairo,
        datePart,
        channel: b.channel,
        walletGroupKey: b.key,
        walletNumberDisplay: b.display,
        walletNumberNormalized: b.normalized,
        walletNumberSource: source,
        walletId: tx.walletId,
        walletName: tx.walletName,
        counterpartyName: tx.counterpartyName,
        counterpartyPhone: tx.counterpartyPhone,
        operatorUsername: tx.operatorUsername,
        amountPiasters: amt,
        referenceNumber: tx.referenceNumber,
        dailyUsedAfterPiasters: nextDay,
        dailyRemainingAfterPiasters: dailyLimitPiasters !== null ? dailyLimitPiasters - nextDay : null,
        monthlyUsedAfterPiasters: runningMonth,
        monthlyRemainingAfterPiasters: monthlyLimitPiasters !== null ? monthlyLimitPiasters - runningMonth : null,
        dailyLimitPiasters,
        monthlyLimitPiasters,
        isUnlimited,
        isOnTargetDate,
        belowMinPerTx: minPerTxPiasters !== null && minPerTxPiasters > 0 && amt > 0 && amt < minPerTxPiasters,
        exceedsMaxPerTx: maxPerTxPiasters !== null && maxPerTxPiasters > 0 && amt > maxPerTxPiasters,
      };
      entries.push(entry);
      allEntries.push(entry);
    }

    const dailyPercent = calcPercent(todayUsed, dailyLimitPiasters);
    const monthlyPercent = calcPercent(runningMonth, monthlyLimitPiasters);
    const latestEntry = entries.length > 0 ? entries[entries.length - 1] : null;
    const shareKey = b.linkedWallet ? `${b.channel}::${b.linkedWallet.id}` : '';
    const canShowBalanceCap = Boolean(
      b.linkedWallet &&
        b.linkedWallet.walletType === b.channel &&
        rule.maxWalletBalancePiasters !== null &&
        b.linkedWalletIds.size === 1 &&
        (accountingWalletShareCount.get(shareKey) ?? 0) === 1
    );

    walletSummaries.push({
      key: b.key,
      channel: b.channel,
      rule,
      walletNumberDisplay: b.display,
      walletNumberNormalized: b.normalized,
      linkedWallet: b.linkedWallet,
      linkedWalletNames: Array.from(b.linkedWalletNames),
      canShowBalanceCap,
      hasExplicitTxNumber: b.hasExplicitTxNumber,
      isUnlimited,
      dailyLimitPiasters,
      dailyUsedPiasters: todayUsed,
      dailyRemainingPiasters: dailyLimitPiasters !== null ? dailyLimitPiasters - todayUsed : null,
      dailyPercent,
      monthlyLimitPiasters,
      monthlyUsedPiasters: runningMonth,
      monthlyRemainingPiasters: monthlyLimitPiasters !== null ? monthlyLimitPiasters - runningMonth : null,
      monthlyPercent,
      todayCount,
      monthCount: entries.length,
      status: getLimitStatus(dailyPercent, monthlyPercent, isUnlimited),
      latestEntry,
      entries: [...entries].reverse(),
    });
  }

  // Sort wallets: exceeded first, warning next, capped ok, then unlimited, then highest usage, then alphabetically
  const statusRank: Record<LimitStatus, number> = { exceeded: 0, warning: 1, ok: 2, unlimited: 3 };
  walletSummaries.sort((a, b) => {
    if (statusRank[a.status] !== statusRank[b.status]) return statusRank[a.status] - statusRank[b.status];
    if (b.dailyUsedPiasters !== a.dailyUsedPiasters) return b.dailyUsedPiasters - a.dailyUsedPiasters;
    if (b.monthlyUsedPiasters !== a.monthlyUsedPiasters) return b.monthlyUsedPiasters - a.monthlyUsedPiasters;
    return a.walletNumberDisplay.localeCompare(b.walletNumberDisplay);
  });

  // Sort all ledger entries newest-first for display
  allEntries.sort((a, b) =>
    b.txDateCairo !== a.txDateCairo ? b.txDateCairo.localeCompare(a.txDateCairo) : b.id - a.id
  );

  // Build counterparty summary
  const cpMap = new Map<string, CounterpartyLimitSummary>();
  for (const e of allEntries) {
    const cleanName = e.counterpartyName || 'غير محدد';
    const cleanPhone = normalizeWalletNumberKey(e.counterpartyPhone);
    const cpKey = `${cleanName.toLowerCase()}::${cleanPhone}`;
    const existing = cpMap.get(cpKey);
    if (!existing) {
      cpMap.set(cpKey, {
        key: cpKey,
        name: cleanName,
        phone: e.counterpartyPhone,
        txCountToday: e.isOnTargetDate ? 1 : 0,
        txCountMonth: 1,
        todayAmountPiasters: e.isOnTargetDate ? e.amountPiasters : 0,
        monthAmountPiasters: e.amountPiasters,
        walletNumbers: [e.walletNumberDisplay],
        latestDateCairo: e.txDateCairo,
        latestWalletRemainingDailyPiasters: e.dailyRemainingAfterPiasters,
        latestWalletRemainingMonthlyPiasters: e.monthlyRemainingAfterPiasters,
        latestWalletNumber: e.walletNumberDisplay,
      });
    } else {
      if (e.isOnTargetDate) {
        existing.txCountToday += 1;
        existing.todayAmountPiasters += e.amountPiasters;
      }
      existing.txCountMonth += 1;
      existing.monthAmountPiasters += e.amountPiasters;
      if (!existing.walletNumbers.includes(e.walletNumberDisplay)) {
        existing.walletNumbers.push(e.walletNumberDisplay);
      }
    }
  }
  const counterparties = Array.from(cpMap.values()).sort(
    (a, b) => b.monthAmountPiasters - a.monthAmountPiasters || b.latestDateCairo.localeCompare(a.latestDateCairo)
  );

  unassigned.sort((a, b) =>
    b.txDateCairo !== a.txDateCairo ? b.txDateCairo.localeCompare(a.txDateCairo) : b.id - a.id
  );

  let cappedWalletCount = 0;
  let unlimitedWalletCount = 0;
  let vodafoneCount = 0;
  let instapayCount = 0;
  let warningCount = 0;
  let exceededCount = 0;
  let totalDailyLimitPiasters = 0;
  let cappedDailyUsedPiasters = 0;
  let unlimitedDailyUsedPiasters = 0;
  let totalDailyUsedPiasters = 0;
  let totalDailyRemainingPiasters = 0;
  let totalMonthlyLimitPiasters = 0;
  let cappedMonthlyUsedPiasters = 0;
  let unlimitedMonthlyUsedPiasters = 0;
  let totalMonthlyUsedPiasters = 0;
  let totalMonthlyRemainingPiasters = 0;
  let todayTxCount = 0;
  let monthTxCount = 0;

  for (const w of walletSummaries) {
    if (w.channel === 'vodafone_cash') vodafoneCount += 1;
    else instapayCount += 1;
    if (w.status === 'warning') warningCount += 1;
    if (w.status === 'exceeded') exceededCount += 1;
    if (w.isUnlimited) {
      unlimitedWalletCount += 1;
      unlimitedDailyUsedPiasters += w.dailyUsedPiasters;
      unlimitedMonthlyUsedPiasters += w.monthlyUsedPiasters;
    } else {
      cappedWalletCount += 1;
    }
    if (w.dailyLimitPiasters !== null && w.dailyRemainingPiasters !== null) {
      totalDailyLimitPiasters += w.dailyLimitPiasters;
      cappedDailyUsedPiasters += w.dailyUsedPiasters;
      totalDailyRemainingPiasters += w.dailyRemainingPiasters;
    }
    if (w.monthlyLimitPiasters !== null && w.monthlyRemainingPiasters !== null) {
      totalMonthlyLimitPiasters += w.monthlyLimitPiasters;
      cappedMonthlyUsedPiasters += w.monthlyUsedPiasters;
      totalMonthlyRemainingPiasters += w.monthlyRemainingPiasters;
    }
    totalDailyUsedPiasters += w.dailyUsedPiasters;
    totalMonthlyUsedPiasters += w.monthlyUsedPiasters;
    todayTxCount += w.todayCount;
    monthTxCount += w.monthCount;
  }

  const filterIsUnlimited =
    channelFilter !== 'all' ? getDirectionLimits(channelFilter, direction).isUnlimited : false;
  const isFullyUnlimited =
    filterIsUnlimited || (walletSummaries.length > 0 && cappedWalletCount === 0 && unlimitedWalletCount === walletSummaries.length);

  return {
    direction,
    targetDate,
    targetMonth,
    wallets: walletSummaries,
    entries: allEntries,
    counterparties,
    unassigned,
    totalWalletCount: walletSummaries.length,
    cappedWalletCount,
    unlimitedWalletCount,
    vodafoneCount,
    instapayCount,
    warningCount,
    exceededCount,
    totalDailyLimitPiasters,
    cappedDailyUsedPiasters,
    unlimitedDailyUsedPiasters,
    totalDailyUsedPiasters,
    totalDailyRemainingPiasters,
    totalDailyPercent: cappedWalletCount > 0 ? calcPercent(cappedDailyUsedPiasters, totalDailyLimitPiasters) : null,
    totalMonthlyLimitPiasters,
    cappedMonthlyUsedPiasters,
    unlimitedMonthlyUsedPiasters,
    totalMonthlyUsedPiasters,
    totalMonthlyRemainingPiasters,
    totalMonthlyPercent: cappedWalletCount > 0 ? calcPercent(cappedMonthlyUsedPiasters, totalMonthlyLimitPiasters) : null,
    isFullyUnlimited,
    todayTxCount,
    monthTxCount,
    unassignedApprovedCount: unassigned.filter((u) => u.status === 'approved').length,
  };
}

export interface TransactionLimitPreview {
  channel: LimitChannel;
  rule: ChannelLimitRule;
  walletNumberDisplay: string;
  isUnlimited: boolean;
  minPerTxPiasters: number | null;
  maxPerTxPiasters: number | null;
  dailyLimitPiasters: number | null;
  dailyUsedBeforePiasters: number;
  dailyUsedAfterPiasters: number;
  dailyRemainingBeforePiasters: number | null;
  dailyRemainingAfterPiasters: number | null;
  monthlyLimitPiasters: number | null;
  monthlyUsedBeforePiasters: number;
  monthlyUsedAfterPiasters: number;
  monthlyRemainingBeforePiasters: number | null;
  monthlyRemainingAfterPiasters: number | null;
  belowMinPerTx: boolean;
  exceedsMaxPerTx: boolean;
  exceedsDaily: boolean;
  exceedsMonthly: boolean;
  nearLimit: boolean;
}

export function previewTransactionLimitImpact(params: {
  direction: LimitDirection;
  channel: TransferChannel;
  walletNumber: string;
  amountPiasters: number;
  txDateCairo: string;
  incoming?: IncomingTransaction[];
  outgoing?: OutgoingTransaction[];
  wallets: WalletRecord[];
}): TransactionLimitPreview | null {
  const { direction, channel, walletNumber, amountPiasters, txDateCairo, incoming = [], outgoing = [], wallets } = params;
  if (!isLimitChannel(channel)) return null;
  const cleaned = cleanWalletNumberInput(walletNumber);
  const normalized = normalizeWalletNumberKey(cleaned);
  if (!normalized) return null;

  const targetDate = txDateCairo.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return null;
  const targetMonth = targetDate.slice(0, 7);

  const walletsById = new Map<number, WalletRecord>();
  for (const w of wallets) walletsById.set(w.id, w);

  const {
    rule,
    minPerTxPiasters,
    maxPerTxPiasters,
    dailyLimitPiasters,
    monthlyLimitPiasters,
    isUnlimited,
  } = getDirectionLimits(channel, direction);
  const list = toNormalizedList(direction, incoming, outgoing);

  let dailyUsedBefore = 0;
  let monthlyUsedBefore = 0;
  for (const tx of list) {
    if (tx.status !== 'approved' || tx.entryKind === 'reversal' || tx.hasReversal) continue;
    if (tx.channel !== channel) continue;
    const resolved = resolveTxLimitWalletNumber(tx, walletsById);
    if (resolved.normalized !== normalized) continue;
    const d = tx.txDateCairo.slice(0, 10);
    if (d.slice(0, 7) === targetMonth) {
      monthlyUsedBefore += Math.max(0, tx.amountPiasters);
      if (d === targetDate) {
        dailyUsedBefore += Math.max(0, tx.amountPiasters);
      }
    }
  }

  const validAmt = Number.isInteger(amountPiasters) && amountPiasters > 0 ? amountPiasters : 0;
  const dailyUsedAfter = dailyUsedBefore + validAmt;
  const monthlyUsedAfter = monthlyUsedBefore + validAmt;
  const dailyRemainingBefore = dailyLimitPiasters !== null ? dailyLimitPiasters - dailyUsedBefore : null;
  const dailyRemainingAfter = dailyRemainingBefore !== null ? dailyRemainingBefore - validAmt : null;
  const monthlyRemainingBefore = monthlyLimitPiasters !== null ? monthlyLimitPiasters - monthlyUsedBefore : null;
  const monthlyRemainingAfter = monthlyRemainingBefore !== null ? monthlyRemainingBefore - validAmt : null;

  const belowMinPerTx =
    validAmt > 0 && minPerTxPiasters !== null && minPerTxPiasters > 0 && validAmt < minPerTxPiasters;
  const exceedsMaxPerTx =
    validAmt > 0 && maxPerTxPiasters !== null && maxPerTxPiasters > 0 && validAmt > maxPerTxPiasters;
  const exceedsDaily = validAmt > 0 && dailyRemainingAfter !== null && dailyRemainingAfter < 0;
  const exceedsMonthly = validAmt > 0 && monthlyRemainingAfter !== null && monthlyRemainingAfter < 0;
  const dailyAfterPct = calcPercent(dailyUsedAfter, dailyLimitPiasters);
  const monthlyAfterPct = calcPercent(monthlyUsedAfter, monthlyLimitPiasters);
  const nearLimit =
    !isUnlimited &&
    !exceedsDaily &&
    !exceedsMonthly &&
    ((dailyAfterPct !== null && dailyAfterPct >= 80) || (monthlyAfterPct !== null && monthlyAfterPct >= 80));

  return {
    channel,
    rule,
    walletNumberDisplay: cleaned,
    isUnlimited,
    minPerTxPiasters,
    maxPerTxPiasters,
    dailyLimitPiasters,
    dailyUsedBeforePiasters: dailyUsedBefore,
    dailyUsedAfterPiasters: dailyUsedAfter,
    dailyRemainingBeforePiasters: dailyRemainingBefore,
    dailyRemainingAfterPiasters: dailyRemainingAfter,
    monthlyLimitPiasters,
    monthlyUsedBeforePiasters: monthlyUsedBefore,
    monthlyUsedAfterPiasters: monthlyUsedAfter,
    monthlyRemainingBeforePiasters: monthlyRemainingBefore,
    monthlyRemainingAfterPiasters: monthlyRemainingAfter,
    belowMinPerTx,
    exceedsMaxPerTx,
    exceedsDaily,
    exceedsMonthly,
    nearLimit,
  };
}

export interface WalletNumberNetBalance {
  key: string;
  channel: LimitChannel;
  walletNumberDisplay: string;
  walletNumberNormalized: string;
  linkedWalletNames: string[];
  totalIncomingPiasters: number;
  totalIncomingBankFeesPiasters: number;
  totalProfitPiasters: number;
  totalOutgoingPiasters: number;
  totalOutgoingBankFeesFromBalancePiasters: number;
  totalOutgoingBankFeesFromProfitPiasters: number;
  /** Incoming - Profit - Outgoing - IncomingBankFees - OutgoingBankFees (matches netAvailableAfterProfit). */
  netRemainingPiasters: number;
  incomingCount: number;
  outgoingCount: number;
}

/**
 * Computes actual remaining balance for every Vodafone Cash / InstaPay wallet number
 * from all approved transactions (including reversals):
 * netRemaining = totalIncoming - totalProfit - totalOutgoing - incomingBankFees - outgoingBankFees.
 */
export function computeWalletNumberNetBalances(params: {
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
}): WalletNumberNetBalance[] {
  const { incoming, outgoing, wallets } = params;
  const walletsById = new Map<number, WalletRecord>();
  for (const w of wallets) walletsById.set(w.id, w);

  const map = new Map<
    string,
    WalletNumberNetBalance & { walletNameSet: Set<string> }
  >();

  const ensureBucket = (
    channel: LimitChannel,
    display: string,
    normalized: string,
    walletName: string
  ) => {
    const key = makeWalletGroupKey(channel, normalized);
    let b = map.get(key);
    if (!b) {
      b = {
        key,
        channel,
        walletNumberDisplay: display,
        walletNumberNormalized: normalized,
        linkedWalletNames: [],
        walletNameSet: new Set<string>(),
        totalIncomingPiasters: 0,
        totalIncomingBankFeesPiasters: 0,
        totalProfitPiasters: 0,
        totalOutgoingPiasters: 0,
        totalOutgoingBankFeesFromBalancePiasters: 0,
        totalOutgoingBankFeesFromProfitPiasters: 0,
        netRemainingPiasters: 0,
        incomingCount: 0,
        outgoingCount: 0,
      };
      map.set(key, b);
    }
    if (walletName) b.walletNameSet.add(walletName);
    if (!b.walletNumberDisplay && display) b.walletNumberDisplay = display;
    return b;
  };

  for (const tx of incoming) {
    if (tx.status !== 'approved') continue;
    if (!isLimitChannel(tx.channel)) continue;
    const resolved = resolveTxLimitWalletNumber(tx, walletsById);
    if (!resolved.normalized) continue;
    const b = ensureBucket(tx.channel, resolved.display, resolved.normalized, tx.walletName || '');
    b.totalIncomingPiasters += Number(tx.amountPiasters || 0);
    b.totalIncomingBankFeesPiasters += Number(tx.bankFeePiasters || 0);
    b.totalProfitPiasters += Number(tx.profitPiasters || 0);
    if (tx.entryKind === 'normal' && !tx.hasReversal) {
      b.incomingCount += 1;
    }
  }

  for (const tx of outgoing) {
    if (tx.status !== 'approved') continue;
    if (!isLimitChannel(tx.channel)) continue;
    const resolved = resolveTxLimitWalletNumber(tx, walletsById);
    if (!resolved.normalized) continue;
    const b = ensureBucket(tx.channel, resolved.display, resolved.normalized, tx.walletName || '');
    b.totalOutgoingPiasters += Number(tx.amountPiasters || 0);
    const fee = Number(tx.bankFeePiasters || 0);
    b.totalOutgoingBankFeesFromBalancePiasters += fee;
    if (tx.entryKind === 'normal' && !tx.hasReversal) {
      b.outgoingCount += 1;
    }
  }

  const results: WalletNumberNetBalance[] = [];
  for (const b of map.values()) {
    const netRemainingPiasters =
      b.totalIncomingPiasters -
      b.totalProfitPiasters -
      b.totalOutgoingPiasters -
      b.totalIncomingBankFeesPiasters -
      b.totalOutgoingBankFeesFromBalancePiasters -
      b.totalOutgoingBankFeesFromProfitPiasters;
    results.push({
      key: b.key,
      channel: b.channel,
      walletNumberDisplay: b.walletNumberDisplay,
      walletNumberNormalized: b.walletNumberNormalized,
      linkedWalletNames: Array.from(b.walletNameSet),
      totalIncomingPiasters: b.totalIncomingPiasters,
      totalIncomingBankFeesPiasters: b.totalIncomingBankFeesPiasters,
      totalProfitPiasters: b.totalProfitPiasters,
      totalOutgoingPiasters: b.totalOutgoingPiasters,
      totalOutgoingBankFeesFromBalancePiasters: b.totalOutgoingBankFeesFromBalancePiasters,
      totalOutgoingBankFeesFromProfitPiasters: b.totalOutgoingBankFeesFromProfitPiasters,
      netRemainingPiasters,
      incomingCount: b.incomingCount,
      outgoingCount: b.outgoingCount,
    });
  }

  results.sort(
    (a, b) =>
      b.netRemainingPiasters - a.netRemainingPiasters ||
      a.walletNumberDisplay.localeCompare(b.walletNumberDisplay)
  );
  return results;
}

