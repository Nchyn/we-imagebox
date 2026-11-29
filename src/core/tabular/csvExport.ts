/**
 * CSV 导出：固定表头 + UTF-8 BOM + 全字段引号 + 两位小数。
 */

import { dateForFile } from '../format';
import type { AssetRecord } from './records';

export const CSV_HEADERS = ['素材URL', '素材ID', '展现', '点击', '消费', '点击率'] as const;

function quote(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function fmt(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

export function exportCsvText(records: AssetRecord[]): string {
  const lines = [CSV_HEADERS.map(quote).join(',')];
  for (const record of records) {
    lines.push(
      [
        quote(record.url),
        quote(record.id),
        quote(fmt(record.impressions)),
        quote(fmt(record.clicks)),
        quote(fmt(record.cost)),
        quote(fmt(record.ctr)),
      ].join(','),
    );
  }
  return lines.join('\r\n');
}

export function csvFileName(date = new Date()): string {
  return `cards_${dateForFile(date)}.csv`;
}

export function downloadCsv(records: AssetRecord[], date = new Date()): void {
  const text = exportCsvText(records);
  const blob = new Blob(['\uFEFF' + text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = csvFileName(date);
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
