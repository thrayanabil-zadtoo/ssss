import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  PiggyBank,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { formatPiasters } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  CHANNEL_LABELS,
  type AuthUser,
  type IncomingTransaction,
  type OutgoingTransaction,
  type RecipientRecord,
  type SavingsBox,
  type SavingsMovement,
  type WalletRecord,
} from '../shared/types.ts';
import type { NavTarget } from './DashboardView.tsx';

interface GlobalSearchModalProps {
  user: AuthUser;
  canViewProfitTotals: boolean;
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  wallets: WalletRecord[];
  recipients: RecipientRecord[];
  savingsBoxes: SavingsBox[];
  savingsMovements: SavingsMovement[];
  onNavigate: (target: NavTarget) => void;
  onClose: () => void;
}

interface SearchResultItem {
  id: string;
  category: 'incoming' | 'outgoing' | 'wallet' | 'savings' | 'client';
  title: string;
  subtitle: string;
  amountText?: string;
  target: NavTarget;
}

function normalizeQuery(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/,/g, '')
    .trim()
    .toLowerCase();
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  user,
  canViewProfitTotals,
  incoming,
  outgoing,
  wallets,
  recipients,
  savingsBoxes,
  savingsMovements,
  onNavigate,
  onClose,
}) => {
  const [query, setQuery] = useState('');

  const canViewIncoming = userHasPermission(user, 'view.incoming');
  const canViewOutgoing = userHasPermission(user, 'view.outgoing');
  const canViewWallets = userHasPermission(user, 'view.wallets');
  const canViewSavings =
    user.isSuperAdmin ||
    Boolean(user.isBranchOwner) ||
    userHasPermission(user, 'view.profits') ||
    userHasPermission(user, 'view.dashboard') ||
    userHasPermission(user, 'view.wallets');

  const boxNames = useMemo(() => {
    const map = new Map<number, string>();
    for (const b of savingsBoxes) map.set(b.id, b.name);
    return map;
  }, [savingsBoxes]);

  const results = useMemo<SearchResultItem[]>(() => {
    const q = normalizeQuery(query);
    if (!q) return [];
    const items: SearchResultItem[] = [];

    const matchText = (...fields: (string | number | null | undefined)[]) =>
      fields.some((f) => normalizeQuery(String(f ?? '')).includes(q));

    if (canViewIncoming) {
      for (const tx of incoming) {
        const egpStr = formatPiasters(tx.amountPiasters, false);
        if (
          matchText(
            tx.txCode,
            tx.senderName,
            tx.senderPhone,
            tx.referenceNumber,
            tx.limitWalletNumber,
            tx.walletName,
            tx.notes,
            egpStr
          )
        ) {
          items.push({
            id: `in-${tx.id}`,
            category: 'incoming',
            title: `${tx.txCode} · ${tx.senderName || 'مرسل غير محدد'}`,
            subtitle: `${tx.txDateCairo} · ${tx.walletName}${tx.referenceNumber ? ` · مرجع: ${tx.referenceNumber}` : ''}${
              canViewProfitTotals ? ` · ربح: ${formatPiasters(tx.profitPiasters)}` : ''
            }`,
            amountText: `+${formatPiasters(tx.amountPiasters)}`,
            target: { page: 'incoming', statusFilter: 'all' },
          });
        }
        if (items.length >= 40) break;
      }
    }

    if (canViewOutgoing && items.length < 40) {
      for (const tx of outgoing) {
        const egpStr = formatPiasters(tx.amountPiasters, false);
        if (
          matchText(
            tx.txCode,
            tx.recipientName,
            tx.recipientPhone,
            tx.referenceNumber,
            tx.limitWalletNumber,
            tx.walletName,
            tx.notes,
            egpStr
          )
        ) {
          items.push({
            id: `out-${tx.id}`,
            category: 'outgoing',
            title: `${tx.txCode} · ${tx.recipientName || 'مستلم غير محدد'}`,
            subtitle: `${tx.txDateCairo} · ${tx.walletName}${tx.referenceNumber ? ` · مرجع: ${tx.referenceNumber}` : ''}`,
            amountText: `-${formatPiasters(tx.amountPiasters)}`,
            target: { page: 'outgoing', statusFilter: 'all' },
          });
        }
        if (items.length >= 40) break;
      }
    }

    if (canViewWallets && items.length < 40) {
      for (const w of wallets) {
        if (matchText(w.name, w.accountIdentifier, w.bankOrNetwork, w.ownerName, CHANNEL_LABELS[w.walletType])) {
          items.push({
            id: `wal-${w.id}`,
            category: 'wallet',
            title: w.name,
            subtitle: `${CHANNEL_LABELS[w.walletType]}${w.accountIdentifier ? ` · ${w.accountIdentifier}` : ''}`,
            amountText: formatPiasters(w.netBalanceAfterProfitPiasters),
            target: { page: 'wallets', selectedWalletId: w.id },
          });
        }
        if (items.length >= 40) break;
      }
    }

    if (canViewSavings && items.length < 40) {
      for (const m of savingsMovements) {
        const bName = boxNames.get(m.boxId) || 'صندوق توفير';
        const egpStr = formatPiasters(m.amountPiasters, false);
        if (matchText(m.movementCode, bName, m.notes, m.createdByUsername, egpStr)) {
          items.push({
            id: `sav-${m.id}`,
            category: 'savings',
            title: `${m.movementCode} · ${bName}`,
            subtitle: `${m.movementDateCairo} · ${m.type === 'deposit' ? 'إيداع' : 'سحب'}${m.notes ? ` · ${m.notes}` : ''}`,
            amountText: `${m.type === 'deposit' ? '+' : '-'}${formatPiasters(m.amountPiasters)}`,
            target: { page: 'savings' },
          });
        }
        if (items.length >= 40) break;
      }
    }

    if ((canViewIncoming || canViewOutgoing) && items.length < 40) {
      for (const r of recipients) {
        if (matchText(r.name, r.phone, r.notes, CHANNEL_LABELS[r.preferredChannel])) {
          items.push({
            id: `cli-${r.id}`,
            category: 'client',
            title: r.name,
            subtitle: `${CHANNEL_LABELS[r.preferredChannel]}${r.phone ? ` · ${r.phone}` : ''}`,
            target: { page: r.role === 'sender' ? 'incoming' : 'outgoing', statusFilter: 'all' },
          });
        }
        if (items.length >= 40) break;
      }
    }

    return items;
  }, [query, canViewIncoming, canViewOutgoing, canViewWallets, canViewSavings, canViewProfitTotals, incoming, outgoing, wallets, savingsMovements, recipients, boxNames]);

  const categoryMeta = (cat: SearchResultItem['category']) => {
    switch (cat) {
      case 'incoming':
        return { label: 'وارد', cls: 'bg-emerald-50 text-emerald-700', Icon: ArrowDownLeft };
      case 'outgoing':
        return { label: 'صادر', cls: 'bg-rose-50 text-rose-700', Icon: ArrowUpRight };
      case 'wallet':
        return { label: 'محفظة', cls: 'bg-slate-100 text-slate-700', Icon: Wallet };
      case 'savings':
        return { label: 'توفير', cls: 'bg-teal-50 text-teal-700', Icon: PiggyBank };
      case 'client':
        return { label: 'عميل', cls: 'bg-indigo-50 text-indigo-700', Icon: Users };
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-4 pt-16 sm:pt-24">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[75vh]">
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-200">
          <Search className="w-5 h-5 text-slate-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث بالاسم، رقم الهاتف، الرقم المرجعي، كود العملية، أو المبلغ..."
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none bg-transparent"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-xs text-slate-500 hover:text-slate-800 px-2 py-1 rounded cursor-pointer"
            >
              مسح
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {!query.trim() ? (
            <div className="py-12 text-center text-xs sm:text-sm text-slate-500">
              ابدأ الكتابة للبحث الفوري في الوارد والصادر والمحافظ وحركات التوفير والعملاء.
            </div>
          ) : results.length === 0 ? (
            <div className="py-12 text-center text-xs sm:text-sm text-slate-500">
              لا توجد نتائج مطابقة لـ «{query}».
            </div>
          ) : (
            results.map((item) => {
              const meta = categoryMeta(item.category);
              const Icon = meta.Icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onNavigate(item.target);
                    onClose();
                  }}
                  className="w-full text-right flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-transparent hover:border-slate-200 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${meta.cls}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">{item.title}</div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">{item.subtitle}</div>
                    </div>
                  </div>
                  <div className="shrink-0 text-left">
                    {item.amountText && (
                      <div className="text-xs sm:text-sm font-bold font-mono-num text-slate-900">
                        {item.amountText}
                      </div>
                    )}
                    <div className="text-[10px] text-slate-400">{meta.label}</div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
