/**
 * XLSX / XLS 解析（含多工作表）。
 *
 * 设计取舍：
 * - 逐个工作表解析为独立的 ParsedTable，由调用方决定合并或切换。
 * - 复用与 CSV 相同的表头定位与单元格清洗逻辑，保证两种来源行为一致。
 * - SheetJS 的 sheet_to_json 默认会把首行当表头，这里改为读原始二维数组，
 *   再交给 detectHeaderIndex 判断，才能处理报表前置说明行。
 */

import * as XLSX from 'xlsx';
import { dedupeHeader, detectHeaderIndex, isSummaryRow, cleanCell } from './parse';
import type { Delimiter, ParsedTable } from './parse';

export interface SheetResult {
  /** 工作表名 */
  name: string;
  /** 解析出的表格（已定位表头、去重、剔除合计行） */
  table: ParsedTable;
  /** 原始行数（含表头与前置说明） */
  rawRowCount: number;
}

export interface WorkbookResult {
  sheets: SheetResult[];
  /** 文件是否为旧版 .xls */
  legacy: boolean;
}

const MAX_ROWS = 200_000;

/** 解析整个工作簿；无有效数据的工作表会被跳过。 */
export function parseWorkbook(buffer: ArrayBuffer, fileName = ''): WorkbookResult {
  const workbook = XLSX.read(buffer, {
    type: 'array',
    cellDates: false,
    cellText: true,
    sheetRows: MAX_ROWS,
  });

  const sheets: SheetResult[] = [];

  for (const name of workbook.SheetNames) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;

    const matrix = XLSX.utils.sheet_to_json<string[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: true,
    });

    const rows = matrix.map((row) =>
      (Array.isArray(row) ? row : []).map((cell) => cleanCell(String(cell ?? ''))),
    );

    if (rows.every((row) => row.every((cell) => cell === ''))) continue;

    const headerIndex = detectHeaderIndex(rows);
    const header = dedupeHeader(rows[headerIndex] ?? []);
    if (header.length === 0) continue;

    const width = header.length;
    const dataRows = rows
      .slice(headerIndex + 1)
      .filter((row) => row.some((cell) => cell !== ''))
      .filter((row) => !isSummaryRow(row))
      .map((row) => {
        const normalized = row.slice(0, width);
        while (normalized.length < width) normalized.push('');
        return normalized;
      });

    sheets.push({
      name,
      table: {
        header,
        rows: dataRows,
        // XLSX 无分隔符概念；沿用制表符仅用于 UI 文案展示
        delimiter: '\t' as Delimiter,
        headerIndex,
        preamble: rows
          .slice(0, headerIndex)
          .map((row) => row.join(' '))
          .filter((line) => line.trim() !== ''),
      },
      rawRowCount: rows.length,
    });
  }

  return {
    sheets,
    legacy: /\.xls$/i.test(fileName),
  };
}

/** 多工作表合并：列名取并集，缺失列填空，便于按素材聚合跨表统计。 */
export function mergeSheets(sheets: SheetResult[]): ParsedTable | null {
  if (sheets.length === 0) return null;
  if (sheets.length === 1) return sheets[0].table;

  const columns: string[] = [];
  const seen = new Set<string>();
  for (const sheet of sheets) {
    for (const name of sheet.table.header) {
      if (!seen.has(name)) {
        seen.add(name);
        columns.push(name);
      }
    }
  }

  const rows: string[][] = [];
  for (const sheet of sheets) {
    const indexOf = new Map(sheet.table.header.map((name, index) => [name, index]));
    for (const row of sheet.table.rows) {
      rows.push(
        columns.map((name) => {
          const index = indexOf.get(name);
          return index === undefined ? '' : (row[index] ?? '');
        }),
      );
    }
  }

  return {
    header: columns,
    rows,
    delimiter: '\t',
    headerIndex: 0,
    preamble: [],
  };
}

export function isWorkbookFile(file: File): boolean {
  return /\.(xlsx|xlsm|xls)$/i.test(file.name);
}
