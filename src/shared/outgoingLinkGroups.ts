import type { OutgoingTransaction } from './types.ts';

export interface OutgoingLinkGroup {
  id: string;
  label: string;
  txIds: number[];
  createdAt: string;
}

export interface ResolvedLinkGroup {
  id: string;
  label: string;
  source: 'manual' | 'auto';
  txs: OutgoingTransaction[];
  totalAmountPiasters: number;
  totalBankFeesPiasters: number;
  totalMainDeductedPiasters: number;
}

export function getLinkGroupsStorageKey(workspaceId: number): string {
  return `tahweelat_outgoing_link_groups_ws_${workspaceId}`;
}

export function readStoredLinkGroups(workspaceId: number): OutgoingLinkGroup[] {
  try {
    const raw = window.localStorage.getItem(getLinkGroupsStorageKey(workspaceId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((g) => g && typeof g.id === 'string' && Array.isArray(g.txIds) && g.txIds.length >= 2)
      .map((g) => ({
        id: String(g.id),
        label: String(g.label || '').trim(),
        txIds: Array.from(
          new Set<number>(
            (g.txIds as unknown[]).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0)
          )
        ),
        createdAt: String(g.createdAt || ''),
      }))
      .filter((g) => g.txIds.length >= 2);
  } catch {
    return [];
  }
}

export function resolveOutgoingLinkGroups(
  transactions: OutgoingTransaction[],
  manualGroups: OutgoingLinkGroup[]
): ResolvedLinkGroup[] {
  const txById = new Map<number, OutgoingTransaction>();
  for (const t of transactions) txById.set(t.id, t);

  const groups: ResolvedLinkGroup[] = [];
  const manuallyGroupedIds = new Set<number>();

  const buildGroup = (
    id: string,
    label: string,
    source: 'manual' | 'auto',
    txs: OutgoingTransaction[]
  ): ResolvedLinkGroup => {
    const sorted = [...txs].sort((a, b) =>
      a.txDateCairo !== b.txDateCairo ? a.txDateCairo.localeCompare(b.txDateCairo) : a.id - b.id
    );
    const totalAmountPiasters = sorted.reduce((acc, t) => acc + t.amountPiasters, 0);
    const totalBankFeesPiasters = sorted.reduce((acc, t) => acc + Number(t.bankFeePiasters || 0), 0);
    const totalMainDeductedPiasters = sorted.reduce(
      (acc, t) => acc + t.amountPiasters + (t.bankFeeSource !== 'profit' ? Number(t.bankFeePiasters || 0) : 0),
      0
    );
    const fallbackRecipient = sorted[0]?.recipientName || sorted[0]?.recipientPhone || 'تحويلات مرتبطة';
    const fallbackPhone = sorted[0]?.recipientPhone ? ` (${sorted[0].recipientPhone})` : '';
    return {
      id,
      label: label.trim() || `${fallbackRecipient}${fallbackPhone}`,
      source,
      txs: sorted,
      totalAmountPiasters,
      totalBankFeesPiasters,
      totalMainDeductedPiasters,
    };
  };

  for (const g of manualGroups) {
    const txs = g.txIds.map((id) => txById.get(id)).filter((t): t is OutgoingTransaction => Boolean(t));
    if (txs.length >= 2) {
      txs.forEach((t) => manuallyGroupedIds.add(t.id));
      groups.push(buildGroup(g.id, g.label, 'manual', txs));
    }
  }

  // Auto-detect split pairs created via NewOutgoingModal ([مقسم 1/2 ...] / [مقسم 2/2 ...])
  const splitBuckets = new Map<string, OutgoingTransaction[]>();
  const splitRegex = /\[مقسم\s+\d+\/\d+\s+من إجمالي\s+([^\]]+?)(?:\s*—|\])/;
  for (const t of transactions) {
    if (manuallyGroupedIds.has(t.id) || t.entryKind !== 'normal') continue;
    const match = (t.notes || '').match(splitRegex);
    if (!match) continue;
    const key = `${t.txDateCairo.slice(0, 10)}|${t.recipientPhone || t.recipientName}|${match[1].trim()}`;
    const list = splitBuckets.get(key) || [];
    list.push(t);
    splitBuckets.set(key, list);
  }
  for (const [key, txs] of splitBuckets.entries()) {
    if (txs.length >= 2) {
      const label = txs[0].recipientName
        ? `${txs[0].recipientName}${txs[0].recipientPhone ? ` (${txs[0].recipientPhone})` : ''} — مقسم`
        : 'تحويل مقسّم تلقائياً';
      groups.push(buildGroup(`auto:${key}`, label, 'auto', txs));
    }
  }

  return groups;
}
