import * as XLSX from 'xlsx';

export function exportToExcel(
  sheetName: string,
  filename: string,
  headers: string[],
  rows: (string | number)[][]
): void {
  const aoa = [headers, ...rows];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!views'] = [{ rightToLeft: true }];
  ws['!cols'] = headers.map((h, i) => {
    const maxLen = Math.max(
      h.length,
      ...rows.map((r) => String(r[i] ?? '').length)
    );
    return { wch: Math.min(Math.max(maxLen + 4, 14), 44) };
  });

  const wb = XLSX.utils.book_new();
  if (!wb.Workbook) wb.Workbook = {};
  wb.Workbook.Views = [{ RTL: true }];
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, `${filename}.xlsx`);
}

export interface PrintableReportPage {
  title: string;
  subtitle?: string;
  generatedAt?: string;
  pageLabel?: string;
  summaryPairs?: { label: string; value: string }[];
  headers?: string[];
  rows?: (string | number)[][];
  emptyMessage?: string;
  minimalCenter?: {
    label: string;
    value: string;
    tone?: 'emerald' | 'rose' | 'neutral';
  };
  minimalBoxes?: {
    label: string;
    value?: string;
    highlightText?: string;
    subtext?: string;
    tone?: 'emerald' | 'rose' | 'indigo' | 'amber' | 'neutral';
    isNotice?: boolean;
  }[];
}

export interface PrintableReportData {
  title: string;
  subtitle: string;
  generatedAt: string;
  summaryPairs: { label: string; value: string }[];
  headers: string[];
  rows: (string | number)[][];
  pages?: PrintableReportPage[];
}

export function downloadJsonFile(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
