/**
 * Exact integer piaster arithmetic (1 EGP = 100 piasters).
 * Zero floating-point arithmetic is used in storage or balance calculations.
 */

export function parseEgpToPiasters(raw: string | number): number {
  const str = String(raw ?? '').trim().replace(/,/g, '');
  if (!str) return NaN;
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(str);
  if (!match) return NaN;
  const sign = match[1] === '-' ? -1 : 1;
  const whole = match[2];
  const frac = (match[3] ?? '').padEnd(2, '0').slice(0, 2);
  const value = Number(whole) * 100 + Number(frac);
  if (!Number.isSafeInteger(value)) return NaN;
  return sign * value;
}

export function parsePercentToThousandths(raw: string | number): number {
  const str = String(raw ?? '').trim().replace(/,/g, '');
  if (!str) return NaN;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(str);
  if (!match) return NaN;
  const whole = match[1];
  const frac = (match[2] ?? '').padEnd(3, '0').slice(0, 3);
  const value = Number(whole) * 1000 + Number(frac);
  if (!Number.isSafeInteger(value) || value < 0 || value > 100000) return NaN;
  return value;
}

export function formatPercentFromThousandths(thousandths: number | null | undefined): string {
  if (thousandths === null || thousandths === undefined) return '—';
  const whole = Math.floor(thousandths / 1000);
  const rem = thousandths % 1000;
  if (rem === 0) return `${whole}%`;
  const dec = String(rem).padStart(3, '0').replace(/0+$/, '');
  return `${whole}.${dec}%`;
}

export function formatPiasters(piasters: number | null | undefined, withCurrency = true): string {
  if (piasters === null || piasters === undefined || !Number.isFinite(piasters)) return '—';
  const sign = piasters < 0 ? '-' : '';
  const abs = Math.abs(Math.round(piasters));
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  const wholeFormatted = whole.toLocaleString('en-US');
  const numStr = rem === 0 ? wholeFormatted : `${wholeFormatted}.${String(rem).padStart(2, '0')}`;
  return withCurrency ? `${sign}${numStr} ج.م` : `${sign}${numStr}`;
}

export interface PercentageProfitResult {
  profitPiasters: number;
  rawProfitEgpStr: string;
  roundedProfitEgpStr: string;
  formulaText: string;
}

/**
 * Computes profit for an incoming transaction using exact BigInt arithmetic.
 * Rounding rule: Standard Half-Up to nearest whole Egyptian Pound (0.50 EGP rounds UP).
 * Example: 10,000 EGP * 2.5% = 250 EGP (25,000 piasters).
 * Example: 50 EGP * 3% = 1.50 EGP -> rounded to 2 EGP (200 piasters).
 */
export function calculatePercentageProfit(
  amountPiasters: number,
  percentThousandths: number
): PercentageProfitResult {
  const sign = amountPiasters < 0 ? -1 : 1;
  const absAmount = BigInt(Math.abs(Math.round(amountPiasters)));
  const pct = BigInt(Math.round(percentThousandths));

  // Exact EGP value = (absAmount * pct) / 10,000,000
  // Exact piasters value = (absAmount * pct) / 100,000
  const numerator = absAmount * pct;
  const rawPiastersExactTimes1000 = numerator; // divide by 100,000 for piasters
  const rawPiasters = rawPiastersExactTimes1000 / 100000n;
  const rawRem = rawPiastersExactTimes1000 % 100000n;

  const rawWholeEgp = rawPiasters / 100n;
  const rawCents = rawPiasters % 100n;
  const extraFrac = rawRem > 0n ? `.${String(rawRem).padStart(5, '0').replace(/0+$/, '')}` : '';
  const rawProfitEgpStr = `${sign < 0 ? '-' : ''}${Number(rawWholeEgp).toLocaleString('en-US')}.${String(rawCents).padStart(2, '0')}${extraFrac ? ` (+0.00${rawRem})` : ''}`;

  // Clean exact display up to 4 decimal places for EGP
  const egpScaled10000 = (numerator * 10000n) / 10000000n;
  const egpInt = egpScaled10000 / 10000n;
  const egpFrac = egpScaled10000 % 10000n;
  const cleanRawEgpStr =
    egpFrac === 0n
      ? Number(egpInt).toLocaleString('en-US')
      : `${Number(egpInt).toLocaleString('en-US')}.${String(egpFrac).padStart(4, '0').replace(/0+$/, '')}`;

  // Half-Up rounding to nearest whole EGP (denominator = 10,000,000)
  const roundedEgp = (numerator + 5000000n) / 10000000n;
  const profitPiasters = sign * Number(roundedEgp * 100n);
  const roundedProfitEgpStr = `${sign < 0 ? '-' : ''}${Number(roundedEgp).toLocaleString('en-US')}`;

  const amountStr = formatPiasters(Math.abs(amountPiasters), false);
  const pctStr = formatPercentFromThousandths(percentThousandths);
  const formulaText = `${amountStr} × ${pctStr} ÷ 100 = ${sign < 0 ? '-' : ''}${cleanRawEgpStr} ج.م (بعد التقريب لأقرب جنيه: ${roundedProfitEgpStr} ج.م)`;

  return {
    profitPiasters,
    rawProfitEgpStr: `${sign < 0 ? '-' : ''}${cleanRawEgpStr}`,
    roundedProfitEgpStr,
    formulaText,
  };
}

export function getCairoNow(): {
  isoUtc: string;
  cairoDisplay: string;
  cairoDate: string;
  cairoTime: string;
} {
  const now = new Date();
  const isoUtc = now.toISOString();
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const cairoDate = `${map.year}-${map.month}-${map.day}`;
  const cairoTime = `${map.hour}:${map.minute}:${map.second}`;
  return {
    isoUtc,
    cairoDisplay: `${cairoDate} ${cairoTime}`,
    cairoDate,
    cairoTime,
  };
}

export interface MonthlyDailyAverageResult {
  dailyAveragePiasters: number;
  divisorDays: number;
  daysInMonth: number;
  isFinal: boolean;
  isFuture: boolean;
}

/**
 * Computes average daily profit for a calendar month (YYYY-MM) using Cairo date (YYYY-MM-DD).
 * - Past (ended) months divide by full daysInMonth and lock permanently (isFinal = true).
 * - Current ongoing month divides by elapsed days so far (today's day of month) and updates daily.
 * - Future months return 0 (isFuture = true).
 */
export function computeMonthlyDailyAverage(
  monthTotalPiasters: number,
  monthKey: string,
  cairoTodayDate: string
): MonthlyDailyAverageResult {
  const [yStr, mStr] = (monthKey || '').split('-');
  const year = Number(yStr);
  const month = Number(mStr); // 1..12
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return { dailyAveragePiasters: 0, divisorDays: 0, daysInMonth: 0, isFinal: false, isFuture: false };
  }
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const currentMonthKey = (cairoTodayDate || '').slice(0, 7);
  const todayDay = Number((cairoTodayDate || '').slice(8, 10)) || 1;

  if (monthKey > currentMonthKey) {
    return { dailyAveragePiasters: 0, divisorDays: 0, daysInMonth, isFinal: false, isFuture: true };
  }
  if (monthKey < currentMonthKey) {
    return {
      dailyAveragePiasters: Math.round(monthTotalPiasters / daysInMonth),
      divisorDays: daysInMonth,
      daysInMonth,
      isFinal: true,
      isFuture: false,
    };
  }
  const elapsed = Math.min(Math.max(1, todayDay), daysInMonth);
  return {
    dailyAveragePiasters: Math.round(monthTotalPiasters / elapsed),
    divisorDays: elapsed,
    daysInMonth,
    isFinal: false,
    isFuture: false,
  };
}

