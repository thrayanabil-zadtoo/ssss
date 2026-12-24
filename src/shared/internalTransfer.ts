import { normalizeWalletNumberKey } from './limits.ts';
import type {
  IncomingTransaction,
  OutgoingTransaction,
  TransferChannel,
  WalletRecord,
} from './types.ts';
import { CHANNEL_LABELS } from './types.ts';

export const INTERNAL_TRANSFER_REF_PREFIX = 'XFER-';
export const INTERNAL_TRANSFER_NOTE_PREFIX = '[تحويل داخلي]';

export function isInternalTransfer(tx: {
  referenceNumber?: string | null;
  notes?: string | null;
}): boolean {
  const ref = (tx.referenceNumber || '').trim();
  if (ref.startsWith(INTERNAL_TRANSFER_REF_PREFIX)) return true;
  const notes = (tx.notes || '').trim();
  if (notes.startsWith(INTERNAL_TRANSFER_NOTE_PREFIX)) return true;
  return false;
}

export function getInternalTransferPairKey(tx: {
  referenceNumber?: string | null;
  notes?: string | null;
}): string | null {
  const ref = (tx.referenceNumber || '').trim();
  if (ref.startsWith(INTERNAL_TRANSFER_REF_PREFIX) && ref.length > INTERNAL_TRANSFER_REF_PREFIX.length) {
    return ref;
  }
  return null;
}

export function formatTransferEndpointLabel(params: {
  channel: TransferChannel;
  walletName: string;
  limitWalletNumber?: string;
}): string {
  const num = (params.limitWalletNumber || '').trim();
  const ch = CHANNEL_LABELS[params.channel] || params.channel;
  const wName = (params.walletName || '').trim();
  if (num) return `${num} (${ch})`;
  if (wName) return `${wName} (${ch})`;
  return ch;
}

export function extractUserNotesFromInternalTransfer(notes?: string | null): string {
  const raw = (notes || '').trim();
  if (!raw.startsWith(INTERNAL_TRANSFER_NOTE_PREFIX)) return raw;
  const pipeIdx = raw.indexOf(' | ');
  if (pipeIdx === -1) return '';
  return raw.slice(pipeIdx + 3).trim();
}

export function makeAccountEndpointKey(
  walletId: number,
  channel: TransferChannel,
  limitWalletNumber?: string | null
): string {
  const norm = normalizeWalletNumberKey(limitWalletNumber || '');
  return `${walletId}|${channel}|${norm}`;
}

export interface InternalTransferPair {
  refCode: string;
  date: string;
  amountPiasters: number;
  bankFeePiasters: number;
  fromWalletId: number;
  fromWalletName: string;
  fromChannel: TransferChannel;
  fromNumber: string;
  toWalletId: number;
  toWalletName: string;
  toChannel: TransferChannel;
  toNumber: string;
  outTx: OutgoingTransaction | null;
  inTx: IncomingTransaction | null;
  createdByUsername: string;
  hasReversal: boolean;
  notes: string;
}

export function buildInternalTransferPairs(
  incoming: IncomingTransaction[],
  outgoing: OutgoingTransaction[],
  walletsById?: Map<number, WalletRecord>
): InternalTransferPair[] {
  const map = new Map<string, { outTx: OutgoingTransaction | null; inTx: IncomingTransaction | null }>();

  for (const tx of outgoing) {
    if (tx.entryKind !== 'normal' || tx.status !== 'approved') continue;
    const key = getInternalTransferPairKey(tx);
    if (!key) continue;
    const cur = map.get(key) ?? { outTx: null, inTx: null };
    cur.outTx = tx;
    map.set(key, cur);
  }

  for (const tx of incoming) {
    if (tx.entryKind !== 'normal' || tx.status !== 'approved') continue;
    const key = getInternalTransferPairKey(tx);
    if (!key) continue;
    const cur = map.get(key) ?? { outTx: null, inTx: null };
    cur.inTx = tx;
    map.set(key, cur);
  }

  const pairs: InternalTransferPair[] = [];
  for (const [refCode, { outTx, inTx }] of map.entries()) {
    const primary = outTx ?? inTx;
    if (!primary) continue;
    const fromWallet = outTx ? walletsById?.get(outTx.walletId) : undefined;
    const toWallet = inTx ? walletsById?.get(inTx.walletId) : undefined;
    const fromNumber =
      (outTx?.limitWalletNumber || '').trim() ||
      (fromWallet?.accountIdentifier || '').trim() ||
      (inTx?.senderPhone || '').trim();
    const toNumber =
      (inTx?.limitWalletNumber || '').trim() ||
      (toWallet?.accountIdentifier || '').trim() ||
      (outTx?.recipientPhone || '').trim();

    pairs.push({
      refCode,
      date: outTx?.txDateCairo || inTx?.txDateCairo || '',
      amountPiasters: outTx?.amountPiasters ?? inTx?.amountPiasters ?? 0,
      bankFeePiasters: Number(outTx?.bankFeePiasters || 0),
      fromWalletId: outTx?.walletId ?? 0,
      fromWalletName: outTx?.walletName || fromWallet?.name || '—',
      fromChannel: outTx?.channel ?? inTx?.channel ?? 'other',
      fromNumber,
      toWalletId: inTx?.walletId ?? 0,
      toWalletName: inTx?.walletName || toWallet?.name || '—',
      toChannel: inTx?.channel ?? outTx?.channel ?? 'other',
      toNumber,
      outTx,
      inTx,
      createdByUsername: primary.createdByUsername || '',
      hasReversal: Boolean(outTx?.hasReversal || inTx?.hasReversal),
      notes: extractUserNotesFromInternalTransfer(outTx?.notes || inTx?.notes),
    });
  }

  pairs.sort((a, b) => b.date.localeCompare(a.date) || b.refCode.localeCompare(a.refCode));
  return pairs;
}
