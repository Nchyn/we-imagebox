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

/**
 * 多工作表合并：列名取并集，缺失列填空，便于按素材聚合跨表统计。
 *
 * 报表里同一含义的列常按介质换名（图片URL / 视频URL、图片名称 / 视频名称）。
 * 若原样取并集，自动列映射只能命中第一个（图片URL），其余介质的行
 * 就会丢 URL 与名称，聚合后连成一条。这里先按语义把这类列归一。
 */
export function mergeSheets(sheets: SheetResult[]): ParsedTable | null {
  if (sheets.length === 0) return null;
  if (sheets.length === 1) return sheets[0].table;

  const rawNames: string[] = [];
  const rawSeen = new Set<string>();
  for (const sheet of sheets) {
    for (const name of sheet.table.header) {
      if (!rawSeen.has(name)) {
        rawSeen.add(name);
        rawNames.push(name);
      }
    }
  }
  const alias = buildColumnAlias(rawNames);

  const columns: string[] = [];
  const seen = new Set<string>();
  for (const name of rawNames) {
    const canonical = alias.get(name) ?? name;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    columns.push(canonical);
  }

  const rows: string[][] = [];
  for (const sheet of sheets) {
    const indexOf = new Map<string, number>();
    sheet.table.header.forEach((name, index) => {
      const canonical = alias.get(name) ?? name;
      // 同一张表里若两列归一到同一名，保留先出现的那列
      if (!indexOf.has(canonical)) indexOf.set(canonical, index);
    });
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

/**
 * 把同一语义的多列名映射到统一名。
 * 只处理「介质前缀 + 固定后缀」这类换名，不做模糊合并，
 * 以免把「图片比例」之类的真正不同列也吞掉。
 */
function buildColumnAlias(names: string[]): Map<string, string> {
  const alias = new Map<string, string>();
  const bySuffix = new Map<string, string[]>();
  for (const name of names) {
    for (const suffix of SHARED_COLUMN_SUFFIXES) {
      if (name.endsWith(suffix) && name !== suffix) {
        const list = bySuffix.get(suffix) ?? [];
        list.push(name);
        bySuffix.set(suffix, list);
        break;
      }
    }
  }

  for (const [suffix, list] of bySuffix) {
    if (list.length < 2) continue;
    // 统一名取后缀本身：图片URL / 视频URL → URL
    for (const name of list) alias.set(name, suffix);
  }

  return alias;
}

/** 会因介质的「图片 / 视频」前缀而换名、但语义相同的列后缀。 */
const SHARED_COLUMN_SUFFIXES = ['名称', 'URL', '内容预览', '预览', '比例'];

export function isWorkbookFile(file: File): boolean {
  return /\.(xlsx|xlsm|xls)$/i.test(file.name);
}
