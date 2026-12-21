import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  setDoc,
  where,
} from 'firebase/firestore';
import * as XLSX from 'xlsx';
import { formatPiasters, getCairoNow } from '../shared/money.ts';
import { OperationType, auth, db, handleFirestoreError } from './firebase.ts';

export type PersonalNoteKind = 'text' | 'table';

export interface PersonalTableRow {
  id: string;
  date: string;
  label: string;
  amountPiasters: number;
  note: string;
}

export interface PersonalNote {
  id: string;
  ownerUid: string;
  title: string;
  kind: PersonalNoteKind;
  content: string;
  rows: PersonalTableRow[];
  isPinned: boolean;
  totalPiasters: number;
  createdAtCairo: string;
  updatedAtCairo: string;
  updatedAtMs: number;
}

export const MAX_NOTE_TITLE = 160;
export const MAX_NOTE_CONTENT = 50000;
export const MAX_TABLE_ROWS = 250;
export const MAX_ROW_LABEL = 200;
export const MAX_ROW_NOTE = 400;
export const MAX_ROW_DATE = 32;

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export function generateSafeNoteId(prefix: string): string {
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '') || 'n';
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${cleanPrefix}_${ts}_${rand}`.slice(0, 64);
}

export function sanitizeRow(raw: Partial<PersonalTableRow>): PersonalTableRow {
  const rawId = String(raw.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const amountPiasters = Number.isFinite(Number(raw.amountPiasters))
    ? Math.round(Number(raw.amountPiasters))
    : 0;
  return {
    id: rawId && SAFE_ID_REGEX.test(rawId) ? rawId : generateSafeNoteId('r'),
    date: String(raw.date || '').slice(0, MAX_ROW_DATE),
    label: String(raw.label || '').slice(0, MAX_ROW_LABEL),
    amountPiasters,
    note: String(raw.note || '').slice(0, MAX_ROW_NOTE),
  };
}

export function computeTableTotalPiasters(rows: PersonalTableRow[]): number {
  return rows.reduce((sum, row) => sum + (Number.isFinite(row.amountPiasters) ? Math.round(row.amountPiasters) : 0), 0);
}

export function parseAmountInputToPiasters(raw: string): number {
  const normalized = String(raw || '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/[٬,\s]/g, '')
    .replace(/[^0-9.-]/g, '');
  if (!normalized || normalized === '-' || normalized === '.' || normalized === '-.') return 0;
  const num = Number(normalized);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function piastersToEditableString(piasters: number): string {
  if (!Number.isFinite(piasters) || piasters === 0) return '';
  const val = piasters / 100;
  return Number.isInteger(val) ? String(val) : val.toFixed(2).replace(/\.?0+$/, '');
}

function getAuthenticatedUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid || !SAFE_ID_REGEX.test(uid)) {
    throw new Error('يرجى تسجيل الدخول مرة أخرى للوصول إلى مفكرتك.');
  }
  return uid;
}

export async function listPersonalNotes(): Promise<PersonalNote[]> {
  const uid = getAuthenticatedUid();
  const path = `users/${uid}/personalNotes`;
  try {
    const q = query(
      collection(db, 'users', uid, 'personalNotes'),
      where('ownerUid', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    const items: PersonalNote[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const rowsRaw = Array.isArray(d.rows) ? (d.rows as Partial<PersonalTableRow>[]) : [];
      const rows = rowsRaw.slice(0, MAX_TABLE_ROWS).map(sanitizeRow);
      const kind: PersonalNoteKind = d.kind === 'table' ? 'table' : 'text';
      items.push({
        id: String(d.id || docSnap.id),
        ownerUid: String(d.ownerUid || uid),
        title: String(d.title || 'بدون عنوان').slice(0, MAX_NOTE_TITLE),
        kind,
        content: String(d.content || '').slice(0, MAX_NOTE_CONTENT),
        rows,
        isPinned: Boolean(d.isPinned),
        totalPiasters: kind === 'table' ? computeTableTotalPiasters(rows) : 0,
        createdAtCairo: String(d.createdAtCairo || ''),
        updatedAtCairo: String(d.updatedAtCairo || ''),
        updatedAtMs: Number.isFinite(Number(d.updatedAtMs)) ? Number(d.updatedAtMs) : 0,
      });
    });
    return items.sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      return b.updatedAtMs - a.updatedAtMs;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function savePersonalNote(note: PersonalNote): Promise<PersonalNote> {
  const uid = getAuthenticatedUid();
  const noteId = SAFE_ID_REGEX.test(note.id) ? note.id.slice(0, 128) : generateSafeNoteId('note');
  const path = `users/${uid}/personalNotes/${noteId}`;
  const nowCairo = getCairoNow().cairoDisplay.slice(0, 32);
  const nowMs = Date.now();
  const rows = note.kind === 'table' ? note.rows.slice(0, MAX_TABLE_ROWS).map(sanitizeRow) : [];
  const totalPiasters = note.kind === 'table' ? computeTableTotalPiasters(rows) : 0;
  const cleanTitle = (note.title || '').trim().slice(0, MAX_NOTE_TITLE) || (note.kind === 'table' ? 'جدول مصروفات جديد' : 'ملاحظة نصية جديدة');
  const payload: PersonalNote = {
    id: noteId,
    ownerUid: uid,
    title: cleanTitle,
    kind: note.kind === 'table' ? 'table' : 'text',
    content: note.kind === 'text' ? String(note.content || '').slice(0, MAX_NOTE_CONTENT) : '',
    rows,
    isPinned: Boolean(note.isPinned),
    totalPiasters,
    createdAtCairo: (note.createdAtCairo || nowCairo).slice(0, 32),
    updatedAtCairo: nowCairo,
    updatedAtMs: nowMs,
  };
  try {
    await setDoc(doc(db, 'users', uid, 'personalNotes', noteId), payload);
    return payload;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deletePersonalNote(noteId: string): Promise<void> {
  const uid = getAuthenticatedUid();
  if (!SAFE_ID_REGEX.test(noteId)) {
    throw new Error('معرّف الملاحظة غير صالح.');
  }
  const path = `users/${uid}/personalNotes/${noteId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'personalNotes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function exportPersonalTableToExcel(note: PersonalNote): void {
  const sheetRows: (string | number)[][] = [
    [note.title],
    [`تاريخ التحديث: ${note.updatedAtCairo || getCairoNow().cairoDisplay}`],
    [],
    ['م', 'التاريخ', 'البند / الوصف', 'المبلغ (ج.م)', 'ملاحظات'],
  ];
  note.rows.forEach((row, idx) => {
    sheetRows.push([
      idx + 1,
      row.date || '',
      row.label || '',
      Number((row.amountPiasters / 100).toFixed(2)),
      row.note || '',
    ]);
  });
  sheetRows.push([]);
  sheetRows.push(['', '', 'الإجمالي', Number((computeTableTotalPiasters(note.rows) / 100).toFixed(2)), '']);

  const ws = XLSX.utils.aoa_to_sheet(sheetRows);
  ws['!cols'] = [{ wch: 6 }, { wch: 14 }, { wch: 32 }, { wch: 16 }, { wch: 36 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'المصروفات');
  const safeName = note.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'table';
  XLSX.writeFile(wb, `${safeName}.xlsx`);
}

export function downloadPersonalTextFile(note: PersonalNote): void {
  const header = `${note.title}\nآخر تحديث: ${note.updatedAtCairo || getCairoNow().cairoDisplay}\n${'─'.repeat(40)}\n\n`;
  const blob = new Blob(['\uFEFF' + header + note.content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = note.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'note';
  a.href = url;
  a.download = `${safeName}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildPrintableNoteSummary(note: PersonalNote) {
  const generatedAt = getCairoNow().cairoDisplay;
  if (note.kind === 'table') {
    const total = computeTableTotalPiasters(note.rows);
    return {
      title: note.title,
      subtitle: 'مفكرتي الخاصة — جدول مصروفات مستقل عن حسابات البرنامج',
      generatedAt,
      summaryPairs: [
        { label: 'إجمالي المصروفات', value: formatPiasters(total) },
        { label: 'عدد البنود', value: String(note.rows.length) },
        { label: 'آخر تحديث', value: note.updatedAtCairo || generatedAt },
      ],
      headers: ['م', 'التاريخ', 'البند / الوصف', 'المبلغ', 'ملاحظات'],
      rows: [
        ...note.rows.map((r, i) => [
          String(i + 1),
          r.date || '-',
          r.label || '-',
          formatPiasters(r.amountPiasters),
          r.note || '-',
        ]),
        ['', '', 'الإجمالي الكلي', formatPiasters(total), ''],
      ],
    };
  }
  return {
    title: note.title,
    subtitle: 'مفكرتي الخاصة — ملف نصي مستقل عن حسابات البرنامج',
    generatedAt,
    summaryPairs: [
      { label: 'النوع', value: 'ملاحظة نصية' },
      { label: 'عدد الكلمات', value: String(note.content.trim() ? note.content.trim().split(/\s+/).length : 0) },
      { label: 'آخر تحديث', value: note.updatedAtCairo || generatedAt },
    ],
    headers: ['المحتوى'],
    rows: [[note.content || '—']],
  };
}
