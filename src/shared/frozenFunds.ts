import {
  FROZEN_CHANNEL_LABELS,
  FROZEN_CURRENCY_SHORT,
  FROZEN_DEFAULT_FEE_PERCENT_THOUSANDTHS,
  type FrozenChannel,
  type FrozenCurrency,
  type FrozenTransaction,
} from './types.ts';

export const FROZEN_CURRENCIES: FrozenCurrency[] = ['EGP', 'USD', 'USDT', 'EUR'];

export const FROZEN_CHANNELS: FrozenChannel[] = [
  'vodafone_cash',
  'orange_cash',
  'etisalat_cash',
  'instapay',
  'usdt',
  'paypal',
  'bank_account',
  'other',
];

/**
 * Computes exact percentage fee in integer cents/piasters using BigInt Half-Up rounding.
 * Example: 50,000.00 (5000000 cents) * 2% (2000 thousandths) = 1,000.00 (100000 cents).
 * Example: 55.50 (5550 cents) * 2% (2000 thousandths) = 1.11 (111 cents).
 */
export function calculateFrozenFeeCents(
  amountCents: number,
  feePercentThousandths: number = FROZEN_DEFAULT_FEE_PERCENT_THOUSANDTHS
): number {
  const safeAmount = Math.max(0, Math.round(amountCents));
  const safePct = Math.max(0, Math.min(100000, Math.round(feePercentThousandths)));
  if (safeAmount === 0 || safePct === 0) return 0;
  const result = (BigInt(safeAmount) * BigInt(safePct) + 50000n) / 100000n;
  return Number(result);
}

export function formatFrozenAmount(
  cents: number | null | undefined,
  currency: FrozenCurrency,
  withSymbol = true
): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  const wholeFormatted = whole.toLocaleString('en-US');
  const numStr = rem === 0 ? wholeFormatted : `${wholeFormatted}.${String(rem).padStart(2, '0')}`;
  if (!withSymbol) return `${sign}${numStr}`;
  const label = FROZEN_CURRENCY_SHORT[currency];
  return `${sign}${numStr} ${label}`;
}

export function centsToEditableInput(cents: number): string {
  if (!cents || cents <= 0) return '';
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace(/\.?0+$/, '');
}

export function parseFrozenAmountToCents(raw: string): number {
  const normalized = String(raw ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/,/g, '')
    .trim();
  if (!normalized) return NaN;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(normalized);
  if (!match) return NaN;
  const whole = match[1];
  const frac = (match[2] ?? '').padEnd(2, '0').slice(0, 2);
  const val = Number(whole) * 100 + Number(frac);
  if (!Number.isSafeInteger(val) || val < 0) return NaN;
  return val;
}

export function computeImpliedRateText(
  fromAmountCents: number,
  fromCurrency: FrozenCurrency,
  toAmountCents: number,
  toCurrency: FrozenCurrency
): string {
  if (
    fromCurrency === toCurrency ||
    fromAmountCents <= 0 ||
    toAmountCents <= 0
  ) {
    return '';
  }
  const fromVal = fromAmountCents / 100;
  const toVal = toAmountCents / 100;
  if (fromVal >= toVal) {
    const rate = fromVal / toVal;
    const formatted = rate.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 4,
    });
    return `1 ${FROZEN_CURRENCY_SHORT[toCurrency]} = ${formatted} ${FROZEN_CURRENCY_SHORT[fromCurrency]}`;
  }
  const rate = toVal / fromVal;
  const formatted = rate.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
  return `1 ${FROZEN_CURRENCY_SHORT[fromCurrency]} = ${formatted} ${FROZEN_CURRENCY_SHORT[toCurrency]}`;
}

export interface FrozenCurrencyStats {
  currency: FrozenCurrency;
  incomingGrossCents: number;
  incomingFeesCents: number;
  incomingNetCents: number;
  outgoingCents: number;
  outgoingFeesCents: number;
  transferOutCents: number;
  transferOutFeesCents: number;
  transferInCents: number;
  balanceCents: number;
  txCount: number;
}

export interface FrozenChannelCurrencyBalance {
  key: string;
  channel: FrozenChannel;
  currency: FrozenCurrency;
  incomingGrossCents: number;
  incomingFeesCents: number;
  incomingNetCents: number;
  outgoingCents: number;
  outgoingFeesCents: number;
  transferOutCents: number;
  transferOutFeesCents: number;
  transferInCents: number;
  balanceCents: number;
  txCount: number;
}

export interface FrozenStatsReport {
  byCurrency: FrozenCurrencyStats[];
  byChannelCurrency: FrozenChannelCurrencyBalance[];
  paypalByCurrency: FrozenCurrencyStats[];
  totalCount: number;
  incomingCount: number;
  outgoingCount: number;
  transferCount: number;
  paypalCount: number;
  todayIncomingCount: number;
  todayOutgoingCount: number;
}

function createEmptyCurrencyStats(currency: FrozenCurrency): FrozenCurrencyStats {
  return {
    currency,
    incomingGrossCents: 0,
    incomingFeesCents: 0,
    incomingNetCents: 0,
    outgoingCents: 0,
    outgoingFeesCents: 0,
    transferOutCents: 0,
    transferOutFeesCents: 0,
    transferInCents: 0,
    balanceCents: 0,
    txCount: 0,
  };
}

function createEmptyChannelBalance(channel: FrozenChannel, currency: FrozenCurrency): FrozenChannelCurrencyBalance {
  return {
    key: `${channel}__${currency}`,
    channel,
    currency,
    incomingGrossCents: 0,
    incomingFeesCents: 0,
    incomingNetCents: 0,
    outgoingCents: 0,
    outgoingFeesCents: 0,
    transferOutCents: 0,
    transferOutFeesCents: 0,
    transferInCents: 0,
    balanceCents: 0,
    txCount: 0,
  };
}

export function computeFrozenStats(
  transactions: FrozenTransaction[],
  todayCairoDate?: string
): FrozenStatsReport {
  const curMap = new Map<FrozenCurrency, FrozenCurrencyStats>();
  const chMap = new Map<string, FrozenChannelCurrencyBalance>();
  const paypalMap = new Map<FrozenCurrency, FrozenCurrencyStats>();

  const getCur = (c: FrozenCurrency) => {
    let row = curMap.get(c);
    if (!row) {
      row = createEmptyCurrencyStats(c);
      curMap.set(c, row);
    }
    return row;
  };

  const getCh = (ch: FrozenChannel, c: FrozenCurrency) => {
    const key = `${ch}__${c}`;
    let row = chMap.get(key);
    if (!row) {
      row = createEmptyChannelBalance(ch, c);
      chMap.set(key, row);
    }
    return row;
  };

  const getPayPal = (c: FrozenCurrency) => {
    let row = paypalMap.get(c);
    if (!row) {
      row = createEmptyCurrencyStats(c);
      paypalMap.set(c, row);
    }
    return row;
  };

  let incomingCount = 0;
  let outgoingCount = 0;
  let transferCount = 0;
  let paypalCount = 0;
  let todayIncomingCount = 0;
  let todayOutgoingCount = 0;

  for (const tx of transactions) {
    const txDay = (tx.txDateCairo || '').slice(0, 10);
    const isPaypalSrc = tx.channel === 'paypal';
    const isPaypalDst = tx.kind === 'transfer' && tx.toChannel === 'paypal';
    if (isPaypalSrc || isPaypalDst) paypalCount += 1;

    if (tx.kind === 'incoming') {
      incomingCount += 1;
      if (todayCairoDate && txDay === todayCairoDate) todayIncomingCount += 1;
      const cur = getCur(tx.currency);
      const ch = getCh(tx.channel, tx.currency);

      cur.incomingGrossCents += tx.amountCents;
      cur.incomingFeesCents += tx.feeCents;
      cur.incomingNetCents += tx.netAmountCents;
      cur.balanceCents += tx.netAmountCents;
      cur.txCount += 1;

      ch.incomingGrossCents += tx.amountCents;
      ch.incomingFeesCents += tx.feeCents;
      ch.incomingNetCents += tx.netAmountCents;
      ch.balanceCents += tx.netAmountCents;
      ch.txCount += 1;

      if (isPaypalSrc) {
        const pp = getPayPal(tx.currency);
        pp.incomingGrossCents += tx.amountCents;
        pp.incomingFeesCents += tx.feeCents;
        pp.incomingNetCents += tx.netAmountCents;
        pp.balanceCents += tx.netAmountCents;
        pp.txCount += 1;
      }
    } else if (tx.kind === 'outgoing') {
      outgoingCount += 1;
      if (todayCairoDate && txDay === todayCairoDate) todayOutgoingCount += 1;
      const cur = getCur(tx.currency);
      const ch = getCh(tx.channel, tx.currency);
      const totalDebit = tx.amountCents + tx.feeCents;

      cur.outgoingCents += tx.amountCents;
      cur.outgoingFeesCents += tx.feeCents;
      cur.balanceCents -= totalDebit;
      cur.txCount += 1;

      ch.outgoingCents += tx.amountCents;
      ch.outgoingFeesCents += tx.feeCents;
      ch.balanceCents -= totalDebit;
      ch.txCount += 1;

      if (isPaypalSrc) {
        const pp = getPayPal(tx.currency);
        pp.outgoingCents += tx.amountCents;
        pp.outgoingFeesCents += tx.feeCents;
        pp.balanceCents -= totalDebit;
        pp.txCount += 1;
      }
    } else if (tx.kind === 'transfer' && tx.toChannel && tx.toCurrency && tx.toAmountCents) {
      transferCount += 1;
      const srcCur = getCur(tx.currency);
      const srcCh = getCh(tx.channel, tx.currency);
      const totalSrcDebit = tx.amountCents + tx.feeCents;

      srcCur.transferOutCents += tx.amountCents;
      srcCur.transferOutFeesCents += tx.feeCents;
      srcCur.balanceCents -= totalSrcDebit;
      srcCur.txCount += 1;

      srcCh.transferOutCents += tx.amountCents;
      srcCh.transferOutFeesCents += tx.feeCents;
      srcCh.balanceCents -= totalSrcDebit;
      srcCh.txCount += 1;

      const dstCur = getCur(tx.toCurrency);
      const dstCh = getCh(tx.toChannel, tx.toCurrency);

      dstCur.transferInCents += tx.toAmountCents;
      dstCur.balanceCents += tx.toAmountCents;
      if (tx.toCurrency !== tx.currency) dstCur.txCount += 1;

      dstCh.transferInCents += tx.toAmountCents;
      dstCh.balanceCents += tx.toAmountCents;
      if (tx.toChannel !== tx.channel || tx.toCurrency !== tx.currency) dstCh.txCount += 1;

      if (isPaypalSrc) {
        const pp = getPayPal(tx.currency);
        pp.transferOutCents += tx.amountCents;
        pp.transferOutFeesCents += tx.feeCents;
        pp.balanceCents -= totalSrcDebit;
        pp.txCount += 1;
      }
      if (isPaypalDst) {
        const pp = getPayPal(tx.toCurrency);
        pp.transferInCents += tx.toAmountCents;
        pp.balanceCents += tx.toAmountCents;
        if (!isPaypalSrc || tx.toCurrency !== tx.currency) pp.txCount += 1;
      }
    }
  }

  const orderIdx = (c: FrozenCurrency) => FROZEN_CURRENCIES.indexOf(c);
  const byCurrency = Array.from(curMap.values()).sort((a, b) => orderIdx(a.currency) - orderIdx(b.currency));
  const paypalByCurrency = Array.from(paypalMap.values()).sort((a, b) => orderIdx(a.currency) - orderIdx(b.currency));
  const byChannelCurrency = Array.from(chMap.values()).sort((a, b) => {
    const chCmp = FROZEN_CHANNELS.indexOf(a.channel) - FROZEN_CHANNELS.indexOf(b.channel);
    if (chCmp !== 0) return chCmp;
    return orderIdx(a.currency) - orderIdx(b.currency);
  });

  return {
    byCurrency,
    byChannelCurrency,
    paypalByCurrency,
    totalCount: transactions.length,
    incomingCount,
    outgoingCount,
    transferCount,
    paypalCount,
    todayIncomingCount,
    todayOutgoingCount,
  };
}

export function formatFrozenChannelLabel(channel: FrozenChannel): string {
  return FROZEN_CHANNEL_LABELS[channel] || channel;
}
