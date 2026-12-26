import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  NotebookPen,
  Pin,
  Plus,
  Printer,
  Save,
  Search,
  Table2,
  Trash2,
} from 'lucide-react';
import { downloadJsonFile, type PrintableReportData } from '../lib/exportUtils.ts';
import {
  MAX_NOTE_CONTENT,
  MAX_NOTE_TITLE,
  MAX_ROW_DATE,
  MAX_ROW_LABEL,
  MAX_ROW_NOTE,
  MAX_TABLE_ROWS,
  buildPrintableNoteSummary,
  computeTableTotalPiasters,
  deletePersonalNote,
  downloadPersonalTextFile,
  exportPersonalTableToExcel,
  generateSafeNoteId,
  listPersonalNotes,
  parseAmountInputToPiasters,
  piastersToEditableString,
  savePersonalNote,
  type PersonalNote,
  type PersonalNoteKind,
  type PersonalTableRow,
} from '../lib/personalNotes.ts';
import { formatPiasters, getCairoNow } from '../shared/money.ts';
import { userHasPermission } from '../shared/permissions_client.ts';
import type { AuthUser } from '../shared/types.ts';

interface PersonalNotebookViewProps {
  user?: AuthUser;
  previewMode?: boolean;
  onPrintReport?: (report: PrintableReportData) => void;
}

type FilterTab = 'all' | 'text' | 'table';
type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

function createEmptyRow(defaultDate: string): PersonalTableRow {
  return {
    id: generateSafeNoteId('r'),
    date: defaultDate,
    label: '',
    amountPiasters: 0,
    note: '',
  };
}

export const PersonalNotebookView: React.FC<PersonalNotebookViewProps> = ({
  user,
  previewMode = false,
  onPrintReport,
}) => {
  const canManage = !previewMode && (!user || userHasPermission(user, 'op.notebook.manage'));
  const [notes, setNotes] = useState<PersonalNote[]>([]);
  const [loading, setLoading] = useState(!previewMode);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileShowEditor, setMobileShowEditor] = useState(false);

  const [draft, setDraft] = useState<PersonalNote | null>(null);
  const [amountInputs, setAmountInputs] = useState<Record<string, string>>({});
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const autoSaveTimerRef = useRef<number | null>(null);
  const latestDraftRef = useRef<PersonalNote | null>(null);
  const lastRowLabelRef = useRef<HTMLInputElement | null>(null);
  const shouldFocusNewRowRef = useRef(false);

  const syncAmountInputsForNote = useCallback((note: PersonalNote | null) => {
    if (!note || note.kind !== 'table') {
      setAmountInputs({});
      return;
    }
    const map: Record<string, string> = {};
    for (const r of note.rows) {
      map[r.id] = piastersToEditableString(r.amountPiasters);
    }
    setAmountInputs(map);
  }, []);

  const loadNotes = useCallback(async () => {
    if (previewMode) {
      setNotes([]);
      setSelectedId(null);
      setDraft(null);
      latestDraftRef.current = null;
      setAmountInputs({});
      setLoading(false);
      setLoadError(null);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const items = await listPersonalNotes();
      setNotes(items);
      if (items.length > 0 && !selectedId) {
        setSelectedId(items[0].id);
        setDraft(items[0]);
        latestDraftRef.current = items[0];
        syncAmountInputsForNote(items[0]);
      }
    } catch {
      setLoadError('تعذر تحميل بيانات مفكرتك حالياً. يرجى المحاولة مرة أخرى.');
    } finally {
      setLoading(false);
    }
  }, [previewMode, selectedId, syncAmountInputsForNote]);

  useEffect(() => {
    void loadNotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewMode, user?.id]);

  useEffect(() => {
    if (shouldFocusNewRowRef.current && lastRowLabelRef.current) {
      lastRowLabelRef.current.focus();
      shouldFocusNewRowRef.current = false;
    }
  }, [draft?.rows.length]);

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, []);

  const persistDraft = useCallback(async (target: PersonalNote) => {
    if (!canManage) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setSaveState('saving');
    setSaveError(null);
    try {
      const saved = await savePersonalNote(target);
      setNotes((prev) => {
        const without = prev.filter((n) => n.id !== saved.id);
        const merged = [saved, ...without];
        return merged.sort((a, b) => {
          if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
          return b.updatedAtMs - a.updatedAtMs;
        });
      });
      if (latestDraftRef.current?.id === saved.id) {
        // Keep user's current edits if they kept typing while saving
        const current = latestDraftRef.current;
        if (current.updatedAtMs === target.updatedAtMs) {
          latestDraftRef.current = saved;
          setDraft(saved);
          setSaveState('saved');
        }
      }
    } catch {
      setSaveState('error');
      setSaveError('تعذر الحفظ الآن. تأكد من الاتصال بالإنترنت ثم اضغط حفظ.');
    }
  }, []);

  const scheduleDraftUpdate = useCallback(
    (next: PersonalNote) => {
      if (!canManage) return;
      const stamped: PersonalNote = { ...next, updatedAtMs: Date.now() };
      latestDraftRef.current = stamped;
      setDraft(stamped);
      setSaveState('dirty');
      setSaveError(null);
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
      }
      autoSaveTimerRef.current = window.setTimeout(() => {
        if (latestDraftRef.current && latestDraftRef.current.id === stamped.id) {
          void persistDraft(latestDraftRef.current);
        }
      }, 2000);
    },
    [persistDraft]
  );

  const flushPendingSaveIfNeeded = useCallback(async () => {
    if (autoSaveTimerRef.current !== null && latestDraftRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
      await persistDraft(latestDraftRef.current);
    }
  }, [persistDraft]);

  const handleSelectNote = async (note: PersonalNote) => {
    if (draft?.id === note.id) {
      setMobileShowEditor(true);
      return;
    }
    await flushPendingSaveIfNeeded();
    setSelectedId(note.id);
    setDraft(note);
    latestDraftRef.current = note;
    syncAmountInputsForNote(note);
    setSaveState('idle');
    setSaveError(null);
    setConfirmDeleteId(null);
    setMobileShowEditor(true);
  };

  const handleCreateNew = async (kind: PersonalNoteKind) => {
    if (!canManage) return;
    await flushPendingSaveIfNeeded();
    const now = getCairoNow();
    const newNote: PersonalNote = {
      id: generateSafeNoteId(kind === 'table' ? 'tbl' : 'txt'),
      ownerUid: '',
      title: kind === 'table' ? 'جدول مصروفات جديد' : 'ملاحظة جديدة',
      kind,
      content: '',
      rows: kind === 'table' ? [createEmptyRow(now.cairoDate)] : [],
      isPinned: false,
      totalPiasters: 0,
      createdAtCairo: now.cairoDisplay,
      updatedAtCairo: now.cairoDisplay,
      updatedAtMs: Date.now(),
    };
    setSelectedId(newNote.id);
    setDraft(newNote);
    latestDraftRef.current = newNote;
    syncAmountInputsForNote(newNote);
    setConfirmDeleteId(null);
    setMobileShowEditor(true);
    await persistDraft(newNote);
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!canManage) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setDeleting(true);
    try {
      await deletePersonalNote(noteId);
      const remaining = notes.filter((n) => n.id !== noteId);
      setNotes(remaining);
      setConfirmDeleteId(null);
      if (selectedId === noteId) {
        const next = remaining[0] ?? null;
        setSelectedId(next?.id ?? null);
        setDraft(next);
        latestDraftRef.current = next;
        syncAmountInputsForNote(next);
        setSaveState('idle');
        if (!next) setMobileShowEditor(false);
      }
    } catch {
      setSaveError('تعذر حذف العنصر. يرجى المحاولة مرة أخرى.');
    } finally {
      setDeleting(false);
    }
  };

  const handleTogglePin = () => {
    if (!draft || !canManage) return;
    const next = { ...draft, isPinned: !draft.isPinned, updatedAtMs: Date.now() };
    latestDraftRef.current = next;
    setDraft(next);
    void persistDraft(next);
  };

  const handleAddRow = () => {
    if (!draft || draft.kind !== 'table') return;
    if (draft.rows.length >= MAX_TABLE_ROWS) return;
    const newRow = createEmptyRow(getCairoNow().cairoDate);
    shouldFocusNewRowRef.current = true;
    const nextRows = [...draft.rows, newRow];
    scheduleDraftUpdate({
      ...draft,
      rows: nextRows,
      totalPiasters: computeTableTotalPiasters(nextRows),
    });
  };

  const handleUpdateRow = (rowId: string, patch: Partial<PersonalTableRow>) => {
    if (!draft || draft.kind !== 'table') return;
    const nextRows = draft.rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row));
    scheduleDraftUpdate({
      ...draft,
      rows: nextRows,
      totalPiasters: computeTableTotalPiasters(nextRows),
    });
  };

  const handleRowAmountChange = (rowId: string, rawValue: string) => {
    setAmountInputs((prev) => ({ ...prev, [rowId]: rawValue }));
    const parsed = parseAmountInputToPiasters(rawValue);
    handleUpdateRow(rowId, { amountPiasters: parsed });
  };

  const handleDeleteRow = (rowId: string) => {
    if (!draft || draft.kind !== 'table') return;
    const nextRows = draft.rows.filter((row) => row.id !== rowId);
    setAmountInputs((prev) => {
      const copy = { ...prev };
      delete copy[rowId];
      return copy;
    });
    scheduleDraftUpdate({
      ...draft,
      rows: nextRows,
      totalPiasters: computeTableTotalPiasters(nextRows),
    });
  };

  const handleCopyText = async () => {
    if (!draft || draft.kind !== 'text') return;
    try {
      await navigator.clipboard.writeText(draft.content);
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 1800);
    } catch {
      // ignore clipboard denial
    }
  };

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes.filter((note) => {
      if (filterTab === 'text' && note.kind !== 'text') return false;
      if (filterTab === 'table' && note.kind !== 'table') return false;
      if (!q) return true;
      if (note.title.toLowerCase().includes(q)) return true;
      if (note.kind === 'text' && note.content.toLowerCase().includes(q)) return true;
      if (
        note.kind === 'table' &&
        note.rows.some((r) => r.label.toLowerCase().includes(q) || r.note.toLowerCase().includes(q))
      ) {
        return true;
      }
      return false;
    });
  }, [notes, filterTab, searchQuery]);

  const overviewStats = useMemo(() => {
    let textCount = 0;
    let tableCount = 0;
    let grandTotalPiasters = 0;
    for (const n of notes) {
      if (n.kind === 'text') {
        textCount += 1;
      } else {
        tableCount += 1;
        grandTotalPiasters += computeTableTotalPiasters(n.rows);
      }
    }
    return { textCount, tableCount, grandTotalPiasters };
  }, [notes]);

  const tableStats = useMemo(() => {
    if (!draft || draft.kind !== 'table') {
      return { totalPiasters: 0, nonZeroCount: 0, avgPiasters: 0, maxPiasters: 0 };
    }
    const totalPiasters = computeTableTotalPiasters(draft.rows);
    const nonZero = draft.rows.filter((r) => r.amountPiasters > 0);
    const maxPiasters = draft.rows.reduce((m, r) => Math.max(m, r.amountPiasters), 0);
    const avgPiasters = nonZero.length > 0 ? Math.round(totalPiasters / nonZero.length) : 0;
    return { totalPiasters, nonZeroCount: nonZero.length, avgPiasters, maxPiasters };
  }, [draft]);

  const wordCount = useMemo(() => {
    if (!draft || draft.kind !== 'text') return 0;
    const trimmed = draft.content.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [draft]);

  const renderSaveIndicator = () => {
    if (saveState === 'saving') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-lg">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          جارٍ الحفظ...
        </span>
      );
    }
    if (saveState === 'saved') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg">
          <Check className="w-3.5 h-3.5" />
          تم الحفظ
        </span>
      );
    }
    if (saveState === 'dirty') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 bg-amber-50 px-2.5 py-1 rounded-lg">
          تعديلات غير محفوظة
        </span>
      );
    }
    if (saveState === 'error') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg">
          فشل الحفظ
        </span>
      );
    }
    return null;
  };

  return (
    <div className="space-y-4">
      {/* Header & Independence Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0">
              <NotebookPen className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-slate-900">مفكرتي</h2>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-lg">
                  <Lock className="w-3 h-3" />
                  خاصة ومنفصلة تماماً عن البرنامج
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                اكتب ملاحظاتك النصية أو أنشئ جداول مصروفات خاصة مثل الإكسل مع جمع تلقائي — لا تؤثر هذه البيانات على أي أرصدة أو أرباح أو تقارير في النظام.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!previewMode && notes.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const safeUser = (user?.username || 'user').replace(/[^a-zA-Z0-9_-]/g, '_');
                  const dateKey = getCairoNow().cairoDate;
                  downloadJsonFile(
                    {
                      format: 'tahweelat_personal_notebook_v1',
                      exportedAtCairo: getCairoNow().cairoDisplay,
                      ownerUsername: user?.username || '',
                      notesCount: notes.length,
                      notes,
                    },
                    `my_notebook_${safeUser}_${dateKey}.json`
                  );
                }}
                className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>تصدير مفكرتي (JSON)</span>
              </button>
            )}
            {canManage && (
              <>
                <button
                  type="button"
                  onClick={() => void handleCreateNew('text')}
                  className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <FileText className="w-4 h-4 text-sky-600" />
                  <span>ملف نصي جديد</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreateNew('table')}
                  className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Table2 className="w-4 h-4" />
                  <span>جدول مصروفات جديد</span>
                </button>
              </>
            )}
          </div>
        </div>

        {previewMode && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-950 leading-relaxed flex items-start gap-2">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              <strong>معاينة معزولة بالكامل:</strong> تظهر مفكرة هذا المشرف فارغة هنا ولا تُعرض مفكرتك الأساسية أبداً. هذه المفكرة خاصة بهذا المشرف فقط وليس لها علاقة بالمشرفين الآخرين أو المدير العام.
            </span>
          </div>
        )}

        {!previewMode && user && !user.isSuperAdmin && (
          <div className="rounded-xl bg-teal-50/70 border border-teal-200 px-3.5 py-2 text-xs text-teal-900 leading-relaxed flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>
              <strong>ملاحظة:</strong> هذه المفكرة خاصة بك وحدك وليس لها علاقة بالمشرفين الآخرين أو المدير العام، ولا يمكن لأي شخص غيرك الاطلاع على محتواها أو تعديله.
            </span>
          </div>
        )}

        {!previewMode && !canManage && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs text-slate-700 flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span>صلاحية «مفكرتي» مفعلة للمشاهدة فقط حالياً — يمكنك التواصل مع المدير لتفعيل صلاحية الإضافة والتعديل.</span>
          </div>
        )}

        {/* Summary Strip */}
        <div className="grid grid-cols-3 gap-2.5 pt-1">
          <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2.5">
            <div className="text-[11px] font-medium text-sky-800">الملفات النصية</div>
            <div className="text-lg font-extrabold font-mono-num text-sky-950 mt-0.5">{overviewStats.textCount}</div>
          </div>
          <div className="rounded-xl border border-teal-200 bg-teal-50/70 px-3 py-2.5">
            <div className="text-[11px] font-medium text-teal-800">جداول المصروفات</div>
            <div className="text-lg font-extrabold font-mono-num text-teal-950 mt-0.5">{overviewStats.tableCount}</div>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2.5">
            <div className="text-[11px] font-medium text-indigo-800 truncate">إجمالي مصروفاتك الخاصة</div>
            <div className="text-base sm:text-lg font-extrabold font-mono-num text-indigo-950 mt-0.5 truncate">
              {formatPiasters(overviewStats.grandTotalPiasters)}
            </div>
          </div>
        </div>
      </div>

      {loadError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-sm text-rose-800">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadNotes()}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Workspace: List + Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-[310px_1fr] gap-4 items-start">
        {/* Left List Panel */}
        <aside
          className={`bg-white border border-slate-200 rounded-2xl overflow-hidden ${
            mobileShowEditor && draft ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="p-3 border-b border-slate-200 space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث في مفكرتك..."
                className="w-full pr-9 pl-3 py-2 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500"
              />
            </div>

            <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl text-xs font-semibold">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'text', label: 'نصوص' },
                  { id: 'table', label: 'جداول' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterTab(tab.id)}
                  className={`py-1.5 rounded-lg cursor-pointer transition-colors ${
                    filterTab === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
            {loading ? (
              <div className="py-12 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                جارٍ تحميل مفكرتك...
              </div>
            ) : filteredNotes.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-2">
                <p className="text-sm font-medium text-slate-700">لا توجد عناصر هنا بعد</p>
                <p className="text-xs text-slate-500">اضغط على «ملف نصي جديد» أو «جدول مصروفات جديد» للبدء.</p>
              </div>
            ) : (
              filteredNotes.map((note) => {
                const isActive = selectedId === note.id;
                const rowCount = note.rows.length;
                const total = note.kind === 'table' ? computeTableTotalPiasters(note.rows) : 0;
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => void handleSelectNote(note)}
                    className={`w-full text-right p-3.5 transition-colors cursor-pointer block ${
                      isActive ? 'bg-teal-50/90 border-r-4 border-teal-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {note.kind === 'table' ? (
                          <Table2 className="w-4 h-4 text-teal-600 shrink-0" />
                        ) : (
                          <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                        )}
                        <span className="text-sm font-bold text-slate-900 truncate">{note.title}</span>
                      </div>
                      {note.isPinned && <Pin className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />}
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="truncate">
                        {note.kind === 'table'
                          ? `${rowCount} ${rowCount === 1 ? 'بند' : 'بنود'}`
                          : note.content.trim()
                          ? note.content.trim().slice(0, 38)
                          : 'ملف نصي فارغ'}
                      </span>
                      {note.kind === 'table' && (
                        <span className="font-mono-num font-bold text-teal-800 shrink-0">
                          {formatPiasters(total)}
                        </span>
                      )}
                    </div>

                    {note.updatedAtCairo && (
                      <div className="mt-1 text-[10px] text-slate-400 font-mono-num">{note.updatedAtCairo}</div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Editor Panel */}
        <section
          className={`bg-white border border-slate-200 rounded-2xl overflow-hidden min-h-[460px] flex flex-col ${
            !mobileShowEditor && notes.length > 0 ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {!draft ? (
            <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-teal-50 text-teal-600 flex items-center justify-center">
                <NotebookPen className="w-7 h-7" />
              </div>
              <div className="space-y-1 max-w-md">
                <h3 className="text-base font-bold text-slate-900">
                  {previewMode ? 'مفكرة المشرف فارغة ومعزولة تماماً' : 'ابدأ مفكرتك الخاصة'}
                </h3>
                <p className="text-xs sm:text-sm text-slate-500">
                  {previewMode
                    ? user && userHasPermission(user, 'op.notebook.manage')
                      ? 'عندما يسجل هذا المشرف الدخول بحسابه سيتمكن من إنشاء ملاحظات نصية وجداول مصروفات خاصة به وحده دون رؤية أي بيانات من مفكرة المدير العام أو المشرفين الآخرين.'
                      : 'مفكرة هذا المشرف معزولة تماماً وفارغة؛ حالياً لديه صلاحية مشاهدة فقط دون إضافة أو تعديل.'
                    : 'يمكنك إنشاء ملفات نصية للملاحظات الحرة، أو جداول مثل الإكسل لتسجيل مصروفاتك الخاصة وجمعها تلقائياً مع إمكانية التصدير إلى Excel.'}
                </p>
              </div>
              {canManage && (
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleCreateNew('text')}
                    className="px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl flex items-center gap-2 cursor-pointer"
                  >
                    <FileText className="w-4 h-4 text-sky-600" />
                    ملف نصي جديد
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateNew('table')}
                    className="px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-xl flex items-center gap-2 cursor-pointer"
                  >
                    <Table2 className="w-4 h-4" />
                    جدول مصروفات جديد
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Editor Toolbar */}
              <div className="p-3.5 sm:p-4 border-b border-slate-200 space-y-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMobileShowEditor(false)}
                    className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer shrink-0"
                    aria-label="رجوع إلى القائمة"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {draft.kind === 'table' ? (
                      <Table2 className="w-5 h-5 text-teal-600 shrink-0" />
                    ) : (
                      <FileText className="w-5 h-5 text-sky-600 shrink-0" />
                    )}
                    <input
                      type="text"
                      value={draft.title}
                      readOnly={!canManage}
                      maxLength={MAX_NOTE_TITLE}
                      onChange={(e) => scheduleDraftUpdate({ ...draft, title: e.target.value })}
                      placeholder={draft.kind === 'table' ? 'اسم الجدول...' : 'عنوان الملاحظة...'}
                      className="w-full text-base sm:text-lg font-bold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-200 focus:border-teal-500 focus:outline-none py-0.5"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => void persistDraft(draft)}
                          disabled={saveState === 'saving'}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg flex items-center gap-1.5 cursor-pointer"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>حفظ</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleTogglePin}
                          title={draft.isPinned ? 'إلغاء التثبيت' : 'تثبيت بالأعلى'}
                          className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1 cursor-pointer ${
                            draft.isPinned
                              ? 'bg-amber-50 border-amber-300 text-amber-800'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Pin className="w-3.5 h-3.5" />
                          <span>{draft.isPinned ? 'مثبّت' : 'تثبيت'}</span>
                        </button>
                      </>
                    )}

                    {draft.kind === 'text' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleCopyText()}
                          className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                        >
                          {copiedNotice ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedNotice ? 'تم النسخ' : 'نسخ'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadPersonalTextFile(draft)}
                          className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>تنزيل TXT</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => exportPersonalTableToExcel(draft)}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 flex items-center gap-1 cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>تصدير Excel</span>
                      </button>
                    )}

                    {onPrintReport && (
                      <button
                        type="button"
                        onClick={() => onPrintReport(buildPrintableNoteSummary(draft))}
                        className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>طباعة</span>
                      </button>
                    )}

                    {canManage &&
                      (confirmDeleteId === draft.id ? (
                        <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                          <button
                            type="button"
                            disabled={deleting}
                            onClick={() => void handleDeleteNote(draft.id)}
                            className="text-xs font-bold text-rose-700 hover:text-rose-900 cursor-pointer disabled:opacity-60"
                          >
                            {deleting ? 'جارٍ الحذف...' : 'تأكيد الحذف'}
                          </button>
                          <span className="text-rose-200">|</span>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            إلغاء
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(draft.id)}
                          className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>حذف</span>
                        </button>
                      ))}
                  </div>

                  <div>{renderSaveIndicator()}</div>
                </div>

                {saveError && (
                  <div className="text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                    {saveError}
                  </div>
                )}
              </div>

              {/* Editor Body */}
              {draft.kind === 'text' ? (
                <div className="flex-1 flex flex-col p-4 gap-2">
                  <textarea
                    value={draft.content}
                    readOnly={!canManage}
                    maxLength={MAX_NOTE_CONTENT}
                    onChange={(e) => scheduleDraftUpdate({ ...draft, content: e.target.value })}
                    placeholder="اكتب ملاحظاتك، أفكارك، قوائمك أو أي نص تريده هنا... يتم الحفظ تلقائياً."
                    className="flex-1 min-h-[380px] w-full resize-y bg-slate-50/60 border border-slate-200 rounded-xl p-4 text-sm sm:text-base text-slate-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500 focus:bg-white"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      الكلمات: <strong className="font-mono-num text-slate-700">{wordCount}</strong> · الأحرف:{' '}
                      <strong className="font-mono-num text-slate-700">{draft.content.length}</strong> / {MAX_NOTE_CONTENT}
                    </span>
                    {draft.updatedAtCairo && <span className="font-mono-num">آخر حفظ: {draft.updatedAtCairo}</span>}
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col p-3.5 sm:p-4 gap-3.5">
                  {/* Table Summary KPIs */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="rounded-xl bg-teal-600 text-white px-3 py-2.5">
                      <div className="text-[11px] text-teal-100">إجمالي الجدول</div>
                      <div className="text-base sm:text-lg font-extrabold font-mono-num mt-0.5 truncate">
                        {formatPiasters(tableStats.totalPiasters)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5">
                      <div className="text-[11px] text-slate-500">عدد البنود</div>
                      <div className="text-base font-extrabold font-mono-num text-slate-900 mt-0.5">
                        {draft.rows.length}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5">
                      <div className="text-[11px] text-slate-500">متوسط البند</div>
                      <div className="text-base font-extrabold font-mono-num text-slate-900 mt-0.5 truncate">
                        {formatPiasters(tableStats.avgPiasters)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5">
                      <div className="text-[11px] text-slate-500">أعلى مصروف</div>
                      <div className="text-base font-extrabold font-mono-num text-rose-700 mt-0.5 truncate">
                        {formatPiasters(tableStats.maxPiasters)}
                      </div>
                    </div>
                  </div>

                  {/* Spreadsheet Table */}
                  <div className="border border-slate-300 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] border-collapse text-xs sm:text-sm">
                        <thead>
                          <tr className="bg-slate-100 text-slate-700 border-b border-slate-300">
                            <th className="w-10 px-2 py-2.5 text-center font-bold border-l border-slate-200">#</th>
                            <th className="w-36 px-2.5 py-2.5 text-right font-bold border-l border-slate-200">التاريخ</th>
                            <th className="min-w-[180px] px-2.5 py-2.5 text-right font-bold border-l border-slate-200">البند / الوصف</th>
                            <th className="w-32 px-2.5 py-2.5 text-right font-bold border-l border-slate-200">المبلغ (ج.م)</th>
                            <th className="min-w-[170px] px-2.5 py-2.5 text-right font-bold border-l border-slate-200">ملاحظات</th>
                            <th className="w-11 px-2 py-2.5 text-center font-bold">حذف</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                          {draft.rows.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-8 text-center text-xs sm:text-sm text-slate-500">
                                الجدول فارغ — اضغط على «إضافة صف جديد» بالأسفل لإدخال أول مصروف.
                              </td>
                            </tr>
                          ) : (
                            draft.rows.map((row, idx) => {
                              const isLast = idx === draft.rows.length - 1;
                              return (
                                <tr key={row.id} className="hover:bg-slate-50/70 focus-within:bg-teal-50/35">
                                  <td className="px-2 py-1.5 text-center text-xs font-mono-num text-slate-500 border-l border-slate-200 bg-slate-50/60">
                                    {idx + 1}
                                  </td>
                                  <td className="p-0 border-l border-slate-200">
                                    <input
                                      type="date"
                                      value={row.date}
                                      readOnly={!canManage}
                                      maxLength={MAX_ROW_DATE}
                                      onChange={(e) => handleUpdateRow(row.id, { date: e.target.value })}
                                      className="w-full px-2 py-2 text-xs font-mono-num bg-transparent focus:outline-none focus:bg-white"
                                    />
                                  </td>
                                  <td className="p-0 border-l border-slate-200">
                                    <input
                                      ref={isLast ? lastRowLabelRef : undefined}
                                      type="text"
                                      value={row.label}
                                      readOnly={!canManage}
                                      maxLength={MAX_ROW_LABEL}
                                      onChange={(e) => handleUpdateRow(row.id, { label: e.target.value })}
                                      placeholder="مثال: فاتورة كهرباء، مشتريات..."
                                      className="w-full px-2.5 py-2 text-xs sm:text-sm text-slate-900 bg-transparent focus:outline-none focus:bg-white"
                                    />
                                  </td>
                                  <td className="p-0 border-l border-slate-200">
                                    <input
                                      type="text"
                                      inputMode="decimal"
                                      dir="ltr"
                                      readOnly={!canManage}
                                      value={amountInputs[row.id] ?? piastersToEditableString(row.amountPiasters)}
                                      onChange={(e) => handleRowAmountChange(row.id, e.target.value)}
                                      onKeyDown={(e) => {
                                        if (canManage && e.key === 'Enter' && isLast && draft.rows.length < MAX_TABLE_ROWS) {
                                          e.preventDefault();
                                          handleAddRow();
                                        }
                                      }}
                                      placeholder="0.00"
                                      className="w-full px-2.5 py-2 text-xs sm:text-sm font-mono-num font-bold text-slate-900 text-left bg-transparent focus:outline-none focus:bg-white"
                                    />
                                  </td>
                                  <td className="p-0 border-l border-slate-200">
                                    <input
                                      type="text"
                                      value={row.note}
                                      readOnly={!canManage}
                                      maxLength={MAX_ROW_NOTE}
                                      onChange={(e) => handleUpdateRow(row.id, { note: e.target.value })}
                                      onKeyDown={(e) => {
                                        if (canManage && e.key === 'Enter' && isLast && draft.rows.length < MAX_TABLE_ROWS) {
                                          e.preventDefault();
                                          handleAddRow();
                                        }
                                      }}
                                      placeholder="ملاحظة اختيارية..."
                                      className="w-full px-2.5 py-2 text-xs sm:text-sm text-slate-700 bg-transparent focus:outline-none focus:bg-white"
                                    />
                                  </td>
                                  <td className="px-1.5 py-1.5 text-center">
                                    {canManage && (
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteRow(row.id)}
                                        title="حذف الصف"
                                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                        <tfoot>
                          <tr className="bg-teal-50 border-t-2 border-teal-300 text-teal-950 font-extrabold">
                            <td colSpan={3} className="px-3 py-3 text-right text-sm border-l border-teal-200">
                              الإجمالي النهائي للمصروفات
                            </td>
                            <td className="px-2.5 py-3 text-left font-mono-num text-base border-l border-teal-200" dir="ltr">
                              {formatPiasters(tableStats.totalPiasters)}
                            </td>
                            <td colSpan={2} className="px-3 py-3 text-xs font-medium text-teal-800">
                              {tableStats.nonZeroCount} {tableStats.nonZeroCount === 1 ? 'بند بمبلغ' : 'بنود بمبالغ'}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>

                  {/* Table Footer Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {canManage ? (
                      <button
                        type="button"
                        disabled={draft.rows.length >= MAX_TABLE_ROWS}
                        onClick={handleAddRow}
                        className="px-4 py-2 text-xs sm:text-sm font-semibold text-teal-900 bg-teal-50 hover:bg-teal-100 border border-teal-300 disabled:opacity-50 rounded-xl flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        <span>إضافة صف جديد</span>
                      </button>
                    ) : (
                      <span className="text-xs text-slate-500">عرض فقط</span>
                    )}

                    <div className="text-[11px] text-slate-500 flex items-center gap-3">
                      <span className="font-mono-num">
                        الصفوف: {draft.rows.length} / {MAX_TABLE_ROWS}
                      </span>
                      {draft.updatedAtCairo && <span className="font-mono-num">آخر حفظ: {draft.updatedAtCairo}</span>}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
};
