import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Edit2, Plus, Trash2, Undo2, Wallet } from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  buildInternalTransferPairs,
  isInternalTransfer,
  type InternalTransferPair,
} from '../shared/internalTransfer.ts';
import { formatPiasters, parseEgpToPiasters } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import {
  CHANNEL_LABELS,
  type AuthUser,
  type IncomingTransaction,
  type OutgoingTransaction,
  type ReconciliationAdjustment,
  type WalletRecord,
  type WalletType,
} from '../shared/types.ts';
import { CopyButton } from './CopyButton.tsx';

interface WalletsViewProps {
  user: AuthUser;
  wallets: WalletRecord[];
  incoming: IncomingTransaction[];
  outgoing: OutgoingTransaction[];
  adjustments: ReconciliationAdjustment[];
  initialSelectedWalletId?: number;
  onOpenInternalTransfer?: () => void;
  onRefresh: () => void;
}

export const WalletsView: React.FC<WalletsViewProps> = ({
  user,
  wallets,
  incoming,
  outgoing,
  adjustments,
  initialSelectedWalletId,
  onOpenInternalTransfer,
  onRefresh,
}) => {
  const canManage = userHasPermission(user, 'fin.wallets.manage');
  const canViewProfitTotals = userHasPermission(user, 'fin.profits.view_totals');
  const canInternalTransfer =
    Boolean(onOpenInternalTransfer) &&
    userHasPermission(user, 'op.incoming.create') &&
    userHasPermission(user, 'op.outgoing.create');
  const canReverse = userHasPermission(user, 'fin.reversal.create');
  const [selectedWalletId, setSelectedWalletId] = useState<number | null>(initialSelectedWalletId ?? wallets[0]?.id ?? null);
  const [typeFilter, setTypeFilter] = useState<'all' | 'bank_account' | 'usdt' | 'mobile'>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingWallet, setEditingWallet] = useState<WalletRecord | null>(null);

  const [name, setName] = useState('');
  const [walletType, setWalletType] = useState<WalletType>('bank_account');
  const [bankOrNetwork, setBankOrNetwork] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [accountIdentifier, setAccountIdentifier] = useState('');
  const [openingStr, setOpeningStr] = useState('0');
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WalletRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<InternalTransferPair | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [reversing, setReversing] = useState(false);

  useEffect(() => {
    if (initialSelectedWalletId !== undefined) {
      setSelectedWalletId(initialSelectedWalletId);
    }
  }, [initialSelectedWalletId]);

  const openCreate = (presetType: WalletType = 'bank_account') => {
    setEditingWallet(null);
    setName('');
    setWalletType(presetType);
    setBankOrNetwork('');
    setOwnerName('');
    setAccountIdentifier('');
    setOpeningStr('0');
    setIsActive(true);
    setError(null);
    setShowAddForm(true);
  };

  const openEdit = (w: WalletRecord) => {
    setEditingWallet(w);
    setName(w.name);
    setWalletType(w.walletType);
    setBankOrNetwork(w.bankOrNetwork || '');
    setOwnerName(w.ownerName);
    setAccountIdentifier(w.accountIdentifier);
    setOpeningStr(String(w.openingBalancePiasters / 100));
    setIsActive(w.isActive);
    setError(null);
    setShowAddForm(true);
  };

  const handleSaveWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const openingBalancePiasters = parseEgpToPiasters(openingStr || '0');
    if (!Number.isInteger(openingBalancePiasters) || openingBalancePiasters < 0) {
      setError('الرصيد الافتتاحي غير صالح');
      return;
    }
    setSaving(true);
    try {
      if (editingWallet) {
        await api.updateWallet(editingWallet.id, {
          name,
          walletType,
          bankOrNetwork,
          ownerName,
          accountIdentifier,
          openingBalancePiasters,
          isActive,
        });
      } else {
        const res = await api.createWallet({
          name,
          walletType,
          bankOrNetwork,
          ownerName,
          accountIdentifier,
          openingBalancePiasters,
        });
        if (res.wallet) setSelectedWalletId(res.wallet.id);
      }
      setShowAddForm(false);
      onRefresh();
    } catch (err: any) {
      setError(err.message || 'تعذر حفظ الحساب');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteWallet = async () => {
    if (!deleteTarget) return;
    setDeleteError(null);
    setNotice(null);
    setDeleting(true);
    try {
      await api.deleteWallet(deleteTarget.id);
      const removedName = deleteTarget.name;
      if (selectedWalletId === deleteTarget.id) {
        setSelectedWalletId(null);
      }
      setDeleteTarget(null);
      setNotice(`تم حذف الحساب "${removedName}" نهائياً بنجاح.`);
      onRefresh();
    } catch (err: any) {
      setDeleteError(err.message || 'تعذر حذف الحساب');
    } finally {
      setDeleting(false);
    }
  };

  const handleReverseTransfer = async () => {
    if (!reverseTarget) return;
    const cleanReason = reverseReason.trim();
    if (!cleanReason) {
      setReverseError('يجب إدخال سبب عكس/إلغاء التحويل');
      return;
    }
    setReverseError(null);
    setReversing(true);
    try {
      await api.reverseInternalTransfer(reverseTarget.refCode, cleanReason);
      const ref = reverseTarget.refCode;
      setReverseTarget(null);
      setReverseReason('');
      setNotice(`تم عكس التحويل الداخلي ${ref} وإعادة الأرصدة بدقة.`);
      onRefresh();
    } catch (err: any) {
      setReverseError(err?.message || 'تعذر عكس التحويل الداخلي');
    } finally {
      setReversing(false);
    }
  };

  const transferPairs = useMemo(() => {
    const byId = new Map<number, WalletRecord>();
    for (const w of wallets) byId.set(w.id, w);
    return buildInternalTransferPairs(incoming, outgoing, byId);
  }, [incoming, outgoing, wallets]);

  const filteredWallets = useMemo(() => {
    if (typeFilter === 'all') return wallets;
    if (typeFilter === 'bank_account') return wallets.filter((w) => w.walletType === 'bank_account');
    if (typeFilter === 'usdt') return wallets.filter((w) => w.walletType === 'usdt');
    return wallets.filter((w) => w.walletType !== 'bank_account' && w.walletType !== 'usdt');
  }, [wallets, typeFilter]);

  const totals = useMemo(() => {
    return filteredWallets.reduce(
      (acc, w) => ({
        opening: acc.opening + w.openingBalancePiasters,
        incoming: acc.incoming + w.totalIncomingPiasters,
        outgoing: acc.outgoing + w.totalOutgoingPiasters,
        outgoingBankFees: acc.outgoingBankFees + w.totalOutgoingBankFeesPiasters,
        adjustments: acc.adjustments + w.totalAdjustmentsPiasters,
        profitDue: acc.profitDue + w.totalProfitDuePiasters,
        netAfterProfit: acc.netAfterProfit + w.netBalanceAfterProfitPiasters,
      }),
      { opening: 0, incoming: 0, outgoing: 0, outgoingBankFees: 0, adjustments: 0, profitDue: 0, netAfterProfit: 0 }
    );
  }, [filteredWallets]);

  const selectedWallet = wallets.find((w) => w.id === selectedWalletId) ?? filteredWallets[0] ?? null;

  const statementRows = useMemo(() => {
    if (!selectedWallet) return [];
    const items: {
      id: string;
      date: string;
      code: string;
      kind: string;
      desc: string;
      deltaPiasters: number;
    }[] = [];

    for (const t of incoming) {
      if (t.walletId === selectedWallet.id && t.status === 'approved') {
        const isXfer = isInternalTransfer(t);
        items.push({
          id: `in-${t.id}`,
          date: t.txDateCairo,
          code: t.txCode,
          kind:
            t.entryKind === 'reversal'
              ? isXfer
                ? 'عكس تحويل داخلي'
                : 'قيد عكسي وارد'
              : isXfer
              ? 'تحويل داخلي (وارد)'
              : 'وارد',
          desc: t.senderName ? `من: ${t.senderName}` : CHANNEL_LABELS[t.channel],
          deltaPiasters: t.amountPiasters,
        });
      }
    }
    for (const t of outgoing) {
      if (t.walletId === selectedWallet.id && t.status === 'approved') {
        const fee = Number(t.bankFeePiasters || 0);
        const totalOut = t.amountPiasters + fee;
        const isXfer = isInternalTransfer(t);
        items.push({
          id: `out-${t.id}`,
          date: t.txDateCairo,
          code: t.txCode,
          kind:
            t.entryKind === 'reversal'
              ? isXfer
                ? 'عكس تحويل داخلي'
                : 'قيد عكسي صادر'
              : isXfer
              ? 'تحويل داخلي (صادر)'
              : 'صادر',
          desc:
            fee !== 0
              ? `${isXfer ? '' : 'إلى: '}${t.recipientName} (المبلغ ${formatPiasters(Math.abs(t.amountPiasters))} + عمولة بنك ${formatPiasters(Math.abs(fee))} — من الوارد الأساسي)`
              : `${isXfer ? '' : 'إلى: '}${t.recipientName}`,
          deltaPiasters: -totalOut,
        });
      }
    }
    for (const a of adjustments) {
      if (a.walletId === selectedWallet.id && a.status === 'approved') {
        items.push({
          id: `adj-${a.id}`,
          date: a.approvedAtCairo || a.createdAtCairo,
          code: a.adjustmentCode,
          kind: 'تسوية مطابقة',
          desc: a.reason,
          deltaPiasters: a.adjustmentPiasters,
        });
      }
    }

    items.sort((a, b) => a.date.localeCompare(b.date));
    let running = selectedWallet.openingBalancePiasters;
    return items
      .map((item) => {
        running += item.deltaPiasters;
        return { ...item, runningBalancePiasters: running };
      })
      .reverse();
  }, [selectedWallet, incoming, outgoing, adjustments]);

  const dynamicLabels = useMemo(() => {
    if (walletType === 'bank_account') {
      return {
        nameLabel: 'اسم الحساب البنكي (كتابة حرة) *',
        namePlaceholder: 'مثال: حساب بنك مصر الجاري / حساب شركة CIB',
        bankLabel: 'اسم البنك والفرع (كتابة حرة)',
        bankPlaceholder: 'مثال: البنك الأهلي المصري - فرع المعادي',
        idLabel: 'رقم الحساب البنكي / IBAN',
        idPlaceholder: 'مثال: EG000000000000000000000000',
      };
    }
    if (walletType === 'usdt') {
      return {
        nameLabel: 'اسم محفظة USDT *',
        namePlaceholder: 'مثال: محفظة Binance USDT / محفظة TRC20',
        bankLabel: 'الشبكة / المنصة (TRC20 / BEP20 / Binance)',
        bankPlaceholder: 'مثال: TRC20 - Binance',
        idLabel: 'عنوان المحفظة أو معرّف الحساب (Address / UID)',
        idPlaceholder: 'مثال: TXxxxxxxxxxxxxxxxxxxxx',
      };
    }
    if (walletType === 'other') {
      return {
        nameLabel: 'اسم الخزنة / الحساب *',
        namePlaceholder: 'مثال: الخزنة الثانية / خزنة الفرع',
        bankLabel: 'الوصف / الموقع (اختياري)',
        bankPlaceholder: 'مثال: خزنة نقدية - المقر الرئيسي',
        idLabel: 'ملاحظة أو معرّف (اختياري)',
        idPlaceholder: 'مثال: خزنة رقم 2',
      };
    }
    return {
      nameLabel: 'اسم المحفظة / الحساب *',
      namePlaceholder: 'مثال: فودافون كاش الفرع الثاني',
      bankLabel: 'الوصف / الجهة (اختياري)',
      bankPlaceholder: 'مثال: محفظة تجارية / إنستاباي',
      idLabel: 'رقم الهاتف أو عنوان الدفع',
      idPlaceholder: '01xxxxxxxxx أو name@instapay',
    };
  }, [walletType]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">المحافظ والحسابات البنكية والعملات المشفرة (USDT)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            أضف وعدّد الحسابات البنكية ومحافظ USDT ومحافظ الهاتف بحرية كاملة مع كشف حركة مستقل لكل حساب
          </p>
        </div>
        {(canInternalTransfer || canManage) && (
          <div className="flex flex-wrap items-center gap-2">
            {canInternalTransfer && (
              <button
                type="button"
                onClick={onOpenInternalTransfer}
                className="px-3.5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <ArrowLeftRight className="w-4 h-4" />
                <span>تحويل بين الحسابات</span>
              </button>
            )}
            {canManage && (
              <>
                <button
                  onClick={() => openCreate('bank_account')}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة حساب بنكي</span>
                </button>
                <button
                  onClick={() => openCreate('usdt')}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-indigo-300 hover:bg-indigo-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>إضافة حساب USDT</span>
                </button>
                <button
                  onClick={() => openCreate('instapay')}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>محفظة / إنستاباي</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center justify-between gap-3">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs underline cursor-pointer">
            إخفاء
          </button>
        </div>
      )}

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/70 rounded-lg w-fit">
        {(
          [
            ['all', `الكل (${wallets.length})`],
            ['bank_account', `الحسابات البنكية (${wallets.filter((w) => w.walletType === 'bank_account').length})`],
            ['usdt', `العملات المشفرة USDT (${wallets.filter((w) => w.walletType === 'usdt').length})`],
            ['mobile', `إنستاباي والمحافظ (${wallets.filter((w) => w.walletType !== 'bank_account' && w.walletType !== 'usdt').length})`],
          ] as [typeof typeFilter, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTypeFilter(key)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              typeFilter === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {showAddForm && (
        <form onSubmit={handleSaveWallet} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-base font-bold text-slate-900">{editingWallet ? `تعديل حساب: ${editingWallet.name}` : 'إضافة حساب أو محفظة جديدة'}</h3>
          {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">نوع الحساب *</label>
              <select value={walletType} onChange={(e) => setWalletType(e.target.value as WalletType)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                {Object.entries(CHANNEL_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{dynamicLabels.nameLabel}</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={dynamicLabels.namePlaceholder}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{dynamicLabels.bankLabel}</label>
              <input
                type="text"
                value={bankOrNetwork}
                onChange={(e) => setBankOrNetwork(e.target.value)}
                placeholder={dynamicLabels.bankPlaceholder}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">اسم صاحب الحساب</label>
              <input type="text" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{dynamicLabels.idLabel}</label>
              <input
                type="text"
                value={accountIdentifier}
                onChange={(e) => setAccountIdentifier(e.target.value)}
                placeholder={dynamicLabels.idPlaceholder}
                className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">الرصيد الافتتاحي</label>
              <input type="text" inputMode="decimal" value={openingStr} onChange={(e) => setOpeningStr(e.target.value)} className="w-full px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg" />
            </div>
            {editingWallet && (
              <div className="flex items-center gap-2 pt-2">
                <input id="w-active" type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="rounded border-slate-300" />
                <label htmlFor="w-active" className="text-sm text-slate-700">
                  الحساب نشط ومتاح للعمليات
                </label>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button type="button" onClick={() => setShowAddForm(false)} className="px-4 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer">
              إلغاء
            </button>
            <button type="submit" disabled={saving} className="px-5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer">
              {saving ? 'جارٍ الحفظ...' : 'حفظ بيانات الحساب'}
            </button>
          </div>
        </form>
      )}

      {/* Wallets Overview Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-right font-medium px-4 py-3">الحساب / المحفظة</th>
                <th className="text-right font-medium px-4 py-3">البنك / الشبكة والمعرّف</th>
                <th className="text-right font-medium px-4 py-3">الافتتاحي</th>
                <th className="text-right font-medium px-4 py-3">إجمالي الوارد</th>
                <th className="text-right font-medium px-4 py-3">إجمالي الصادر</th>
                <th className="text-right font-medium px-4 py-3">خصومات البنك</th>
                <th className="text-right font-medium px-4 py-3">التسويات</th>
                {canViewProfitTotals && <th className="text-right font-medium px-4 py-3">العمولة المستحقة</th>}
                <th className="text-right font-medium px-4 py-3">
                  {canViewProfitTotals ? 'الرصيد المتاح بعد الخصومات' : 'الرصيد المتاح'}
                </th>
                <th className="text-right font-medium px-4 py-3">الحالة</th>
                {canManage && <th className="text-right font-medium px-4 py-3">إجراء</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredWallets.length === 0 ? (
                <tr>
                  <td
                    colSpan={9 + (canViewProfitTotals ? 1 : 0) + (canManage ? 1 : 0)}
                    className="px-4 py-10 text-center text-slate-500"
                  >
                    لا توجد حسابات في هذا التصنيف بعد.
                  </td>
                </tr>
              ) : (
                filteredWallets.map((w) => (
                  <tr
                    key={w.id}
                    onClick={() => setSelectedWalletId(w.id)}
                    className={`cursor-pointer transition-colors ${selectedWallet?.id === w.id ? 'bg-slate-100/70' : 'hover:bg-slate-50'}`}
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{w.name}</div>
                      <div className="text-xs text-slate-500">{CHANNEL_LABELS[w.walletType]}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">{w.bankOrNetwork || w.ownerName || '—'}</div>
                      <div className="flex items-center gap-1">
                        <span className="font-mono-num">{w.accountIdentifier || '—'}</span>
                        {w.accountIdentifier && <CopyButton value={w.accountIdentifier} title="نسخ رقم الحساب / المحفظة" />}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-700 privacy-mask">{formatPiasters(w.openingBalancePiasters)}</td>
                    <td className="px-4 py-3 font-mono-num text-emerald-700 privacy-mask">{formatPiasters(w.totalIncomingPiasters)}</td>
                    <td className="px-4 py-3 font-mono-num text-rose-700 privacy-mask">{formatPiasters(w.totalOutgoingPiasters)}</td>
                    <td className="px-4 py-3 font-mono-num text-amber-700 privacy-mask">
                      <div>{formatPiasters(w.totalOutgoingBankFeesPiasters)}</div>
                    </td>
                    <td className="px-4 py-3 font-mono-num text-slate-700 privacy-mask">{formatPiasters(w.totalAdjustmentsPiasters)}</td>
                    {canViewProfitTotals && (
                      <td className="px-4 py-3 font-mono-num text-indigo-700 privacy-mask">
                        <div>{formatPiasters(w.totalProfitDuePiasters)}</div>
                      </td>
                    )}
                    <td
                      className={`px-4 py-3 font-mono-num font-bold privacy-mask ${
                        canViewProfitTotals && w.netBalanceAfterProfitPiasters < 0
                          ? 'text-amber-700'
                          : canViewProfitTotals
                          ? 'text-teal-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {formatPiasters(w.netBalanceAfterProfitPiasters)}
                    </td>
                    <td className="px-4 py-3 text-xs">{w.isActive ? <span className="text-emerald-700">نشط</span> : <span className="text-slate-400">موقوف</span>}</td>
                    {canManage && (
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => openEdit(w)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
                            title="تعديل الحساب"
                            aria-label={`تعديل ${w.name}`}
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => {
                              setDeleteTarget(w);
                              setDeleteError(null);
                              setNotice(null);
                            }}
                            className="p-1.5 text-rose-500 hover:text-rose-700 rounded-lg hover:bg-rose-50 cursor-pointer"
                            title="حذف الحساب"
                            aria-label={`حذف ${w.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-xs sm:text-sm">
              <tr>
                <td colSpan={2} className="px-4 py-3 text-slate-900">
                  إجمالي الحسابات الظاهرة ({filteredWallets.length})
                </td>
                <td className="px-4 py-3 font-mono-num privacy-mask">{formatPiasters(totals.opening)}</td>
                <td className="px-4 py-3 font-mono-num text-emerald-700 privacy-mask">{formatPiasters(totals.incoming)}</td>
                <td className="px-4 py-3 font-mono-num text-rose-700 privacy-mask">{formatPiasters(totals.outgoing)}</td>
                <td className="px-4 py-3 font-mono-num text-amber-700 privacy-mask">{formatPiasters(totals.outgoingBankFees)}</td>
                <td className="px-4 py-3 font-mono-num privacy-mask">{formatPiasters(totals.adjustments)}</td>
                {canViewProfitTotals && (
                  <td className="px-4 py-3 font-mono-num text-indigo-700 privacy-mask">{formatPiasters(totals.profitDue)}</td>
                )}
                <td
                  className={`px-4 py-3 font-mono-num privacy-mask ${
                    canViewProfitTotals && totals.netAfterProfit < 0
                      ? 'text-amber-700'
                      : canViewProfitTotals
                      ? 'text-teal-700'
                      : 'text-slate-900'
                  }`}
                >
                  {formatPiasters(totals.netAfterProfit)}
                </td>
                <td colSpan={canManage ? 2 : 1} />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Independent Wallet Statement */}
      {selectedWallet && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-slate-700" />
              <h3 className="text-base font-bold text-slate-900">
                كشف حركة الحساب: {selectedWallet.name}
                {selectedWallet.bankOrNetwork ? ` (${selectedWallet.bankOrNetwork})` : ''}
              </h3>
            </div>
            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                الافتتاحي: <strong className="font-mono-num text-slate-800">{formatPiasters(selectedWallet.openingBalancePiasters)}</strong>
              </span>
              <span>
                · قيمة الرصيد:{' '}
                <strong className="font-mono-num text-slate-900">
                  {formatPiasters(selectedWallet.bookBalancePiasters + selectedWallet.totalOutgoingBankFeesPiasters)}
                </strong>
              </span>
              <span>
                · خصومات البنك:{' '}
                <strong className="font-mono-num text-amber-700">
                  {formatPiasters(selectedWallet.totalOutgoingBankFeesPiasters)}
                </strong>
              </span>
              {canViewProfitTotals && (
                <span>
                  · خصومات العمولة:{' '}
                  <strong className="font-mono-num text-indigo-700">
                    {formatPiasters(selectedWallet.totalProfitDuePiasters)}
                  </strong>
                </span>
              )}
              <span>
                · {canViewProfitTotals ? 'الرصيد المتاح بعد الخصومات:' : 'الرصيد المتاح:'}{' '}
                <strong
                  className={`font-mono-num ${
                    canViewProfitTotals && selectedWallet.netBalanceAfterProfitPiasters < 0
                      ? 'text-amber-700'
                      : canViewProfitTotals
                      ? 'text-teal-700'
                      : 'text-slate-900'
                  }`}
                >
                  {formatPiasters(selectedWallet.netBalanceAfterProfitPiasters)}
                </strong>
              </span>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-right font-medium px-4 py-3">التاريخ والوقت</th>
                  <th className="text-right font-medium px-4 py-3">رقم القيد</th>
                  <th className="text-right font-medium px-4 py-3">نوع الحركة</th>
                  <th className="text-right font-medium px-4 py-3">البيان</th>
                  <th className="text-right font-medium px-4 py-3">الأثر المالي</th>
                  <th className="text-right font-medium px-4 py-3">الرصيد بعد الحركة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {statementRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                      لا توجد حركات مالية معتمدة على هذا الحساب بعد.
                    </td>
                  </tr>
                ) : (
                  statementRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono-num text-xs text-slate-600">{row.date}</td>
                      <td className="px-4 py-3 font-mono-num font-semibold text-slate-900">{row.code}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{row.kind}</td>
                      <td className="px-4 py-3 text-slate-700">{row.desc}</td>
                      <td className={`px-4 py-3 font-mono-num font-bold ${row.deltaPiasters >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {row.deltaPiasters >= 0 ? `+${formatPiasters(row.deltaPiasters)}` : formatPiasters(row.deltaPiasters)}
                      </td>
                      <td className="px-4 py-3 font-mono-num font-bold text-slate-900">{formatPiasters(row.runningBalancePiasters)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Internal Transfers History */}
      {transferPairs.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-indigo-50/40">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-indigo-700" />
              <h3 className="text-base font-bold text-slate-900">
                سجل التحويلات الداخلية بين الحسابات ({transferPairs.length})
              </h3>
            </div>
            {canInternalTransfer && (
              <button
                type="button"
                onClick={onOpenInternalTransfer}
                className="px-3 py-1.5 text-xs font-bold text-indigo-800 bg-white border border-indigo-300 hover:bg-indigo-50 rounded-lg flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>تحويل جديد</span>
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-right font-medium px-4 py-3">التاريخ</th>
                  <th className="text-right font-medium px-4 py-3">المرجع</th>
                  <th className="text-right font-medium px-4 py-3">من (المصدر)</th>
                  <th className="text-right font-medium px-4 py-3">إلى (المستلم)</th>
                  <th className="text-right font-medium px-4 py-3">المبلغ</th>
                  <th className="text-right font-medium px-4 py-3">عمولة البنك</th>
                  <th className="text-right font-medium px-4 py-3">الحالة</th>
                  {canReverse && <th className="text-right font-medium px-4 py-3">إجراء</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transferPairs.map((pair) => (
                  <tr
                    key={pair.refCode}
                    className={pair.hasReversal ? 'opacity-60 bg-slate-50/60' : 'hover:bg-slate-50'}
                  >
                    <td className="px-4 py-3 font-mono-num text-xs text-slate-600 whitespace-nowrap">
                      {pair.date}
                    </td>
                    <td className="px-4 py-3 font-mono-num font-bold text-indigo-900 whitespace-nowrap">
                      {pair.refCode}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-semibold text-slate-900">{pair.fromWalletName}</div>
                      <div className="text-slate-500 font-mono-num" dir="ltr">
                        {pair.fromNumber || CHANNEL_LABELS[pair.fromChannel]}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-semibold text-slate-900">{pair.toWalletName}</div>
                      <div className="text-slate-500 font-mono-num" dir="ltr">
                        {pair.toNumber || CHANNEL_LABELS[pair.toChannel]}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-num font-bold text-indigo-800 whitespace-nowrap">
                      {formatPiasters(pair.amountPiasters)}
                    </td>
                    <td className="px-4 py-3 font-mono-num text-xs text-amber-700 whitespace-nowrap">
                      {pair.bankFeePiasters > 0 ? formatPiasters(pair.bankFeePiasters) : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">
                      {pair.hasReversal ? (
                        <span className="text-amber-800 font-semibold">معكوس / ملغى</span>
                      ) : (
                        <span className="text-emerald-700 font-semibold">مكتمل</span>
                      )}
                    </td>
                    {canReverse && (
                      <td className="px-4 py-3 whitespace-nowrap">
                        {!pair.hasReversal && (
                          <button
                            type="button"
                            onClick={() => {
                              setReverseTarget(pair);
                              setReverseReason('');
                              setReverseError(null);
                            }}
                            className="px-2.5 py-1 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Undo2 className="w-3.5 h-3.5" />
                            <span>عكس</span>
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Delete Wallet Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-rose-700">تأكيد حذف الحساب / المحفظة</h3>
            <p className="text-sm text-slate-700 leading-relaxed">
              هل أنت متأكد من حذف <strong>{deleteTarget.name}</strong> ({CHANNEL_LABELS[deleteTarget.walletType]}) نهائياً؟
            </p>
            <p className="text-xs text-slate-500 leading-relaxed">
              حفاظاً على السجل المحاسبي، لا يُسمح بحذف أي حساب مرتبط بعمليات وارد أو صادر أو تحصيل أرباح أو تسويات؛ في تلك الحالة يمكنك تعديله وإلغاء تفعيله (إيقاف).
            </p>
            {deleteError && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs leading-relaxed">
                {deleteError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={deleting}
                onClick={() => {
                  setDeleteTarget(null);
                  setDeleteError(null);
                }}
                className="px-4 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteWallet}
                className="px-5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {deleting ? 'جارٍ الحذف...' : 'تأكيد الحذف النهائي'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Reverse Internal Transfer Modal */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-rose-700">تأكيد عكس التحويل الداخلي</h3>
            <p className="text-sm text-slate-700 leading-relaxed">
              سيتم إنشاء قيد عكسي للطرفين لإلغاء التحويل{' '}
              <strong className="font-mono-num">{reverseTarget.refCode}</strong> بقيمة{' '}
              <strong className="font-mono-num">{formatPiasters(reverseTarget.amountPiasters)}</strong> وإعادة الأرصدة كما كانت.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">سبب العكس / الإلغاء *</label>
              <input
                type="text"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="مثال: تحويل بالخطأ على رقم مختلف"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            {reverseError && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                {reverseError}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                disabled={reversing}
                onClick={() => {
                  setReverseTarget(null);
                  setReverseError(null);
                }}
                className="px-4 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={reversing}
                onClick={handleReverseTransfer}
                className="px-5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {reversing ? 'جارٍ العكس...' : 'تأكيد العكس'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
