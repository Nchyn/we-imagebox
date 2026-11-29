/**
 * 分隔符探测与带引号的表格解析。
 * 支持：制表符 / 逗号 / 分号；字段内换行；"" 转义；Excel 的 ="123" 文本前缀。
 */

export type Delimiter = '\t' | ',' | ';';

export interface ParsedTable {
  header: string[];
  rows: string[][];
  delimiter: Delimiter;
  /** 表头所在的原始行号（0 基） */
  headerIndex: number;
  /** 表头之前的原始行（通常是报表说明），保留用于展示 */
  preamble: string[];
}

export const MAX_HEADER_SCAN = 60;

/** 统计引号外的分隔符数量，制表符权重更高（表格数据里逗号常出现在金额中）。 */
export function detectDelimiter(text: string): Delimiter {
  const sample = text.slice(0, 20000);
  let inQuotes = false;
  const counts: Record<Delimiter, number> = { '\t': 0, ',': 0, ';': 0 };

  for (let i = 0; i < sample.length; i += 1) {
    const ch = sample[i];
    if (ch === '"') {
      if (inQuotes && sample[i + 1] === '"') {
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === '\t' || ch === ',' || ch === ';') counts[ch] += 1;
  }

  if (counts['\t'] > 0 && counts['\t'] >= counts[',']) return '\t';
  if (counts[','] > 0) return ',';
  if (counts[';'] > 0) return ';';
  return '\t';
}

/** 把整段文本切成行（保留引号内的换行，由 parseDelimited 处理）。 */
export function splitLines(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n');
}

/** 解析为二维数组；不处理表头语义。 */
export function parseDelimited(text: string, delimiter: Delimiter): string[][] {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === delimiter) {
      row.push(cleanCell(field));
      field = '';
      continue;
    }
    if (ch === '\n') {
      row.push(cleanCell(field));
      rows.push(row);
      row = [];
      field = '';
      continue;
    }
    if (ch === '\r') continue;
    field += ch;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(cleanCell(field));
    rows.push(row);
  }

  return rows;
}

/** 去掉 BOM / 全角空格，并解开 Excel 的 ="..." 包裹。 */
export function cleanCell(value: string): string {
  let out = value.replace(/^\uFEFF/, '').replace(/\u3000/g, ' ').trim();
  // Excel 导出纯文本列时会写成 ="值"（引号已被解析器消费，剩下 =值）
  if (out.startsWith('=')) {
    const unwrapped = out.slice(1).trim();
    if (unwrapped.startsWith('"') && unwrapped.endsWith('"') && unwrapped.length >= 2) {
      out = unwrapped.slice(1, -1).replace(/""/g, '"').trim();
    } else if (unwrapped.startsWith('"')) {
      out = unwrapped.slice(1).replace(/""/g, '"').trim();
    } else {
      out = unwrapped;
    }
  }
  return out;
}

const HEADER_KEYWORDS = [
  '素材',
  'url',
  '链接',
  '地址',
  'id',
  '编号',
  '名称',
  '展现',
  '曝光',
  '展示',
  'impression',
  '点击',
  'click',
  '消费',
  '花费',
  '成本',
  'cost',
  'spend',
  '点击率',
  'ctr',
  '日期',
  '日期范围',
];

const PREAMBLE_HINTS = ['数据生成', '时间范围', '统计时间', '导出时间', '报表名称', '账户', '筛选条件'];
const TOTAL_HINTS = ['合计', '总计', '汇总', '小计', 'total', 'sum'];

function keywordScore(row: string[]): number {
  let score = 0;
  const joined = row.join(' ').toLowerCase();
  for (const keyword of HEADER_KEYWORDS) {
    if (joined.includes(keyword)) score += 2;
  }
  // 表头通常没有数字单元格
  const numericCells = row.filter((cell) => cell !== '' && /^-?[\d.,%]+$/.test(cell)).length;
  score -= numericCells * 1.5;
  // 单元格数量太少不像表头
  if (row.length < 3) score -= 3;
  return score;
}

/** 在前 MAX_HEADER_SCAN 行里找出最像表头的一行。 */
export function detectHeaderIndex(rows: string[][]): number {
  const limit = Math.min(rows.length, MAX_HEADER_SCAN);
  let bestIndex = 0;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < limit; i += 1) {
    const row = rows[i];
    if (!row || row.every((cell) => cell === '')) continue;
    let score = keywordScore(row);
    const joined = row.join('');
    if (PREAMBLE_HINTS.some((hint) => joined.includes(hint))) score -= 6;
    if (TOTAL_HINTS.some((hint) => joined.toLowerCase().includes(hint))) score -= 8;
    if (/^\d{4}[-/年]\d{1,2}/.test(joined)) score -= 5;

    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }

  return bestIndex;
}

/** 表头去重：空列补 "列N"，重名追加序号。 */
export function dedupeHeader(header: string[]): string[] {
  const seen = new Map<string, number>();
  return header.map((raw, index) => {
    const name = raw === '' ? `列${index + 1}` : raw;
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    return count === 0 ? name : `${name}_${count + 1}`;
  });
}

export interface ParseOptions {
  /** 只保留表头之后、单元格非空的行 */
  trimTrailingEmptyRows?: boolean;
}

/** 高层解析：分隔符 → 表头定位 → 去重 → 数据行。 */
export function parseTabular(
  text: string,
  options: { delimiter?: Delimiter } & ParseOptions = {},
): ParsedTable {
  const delimiter = options.delimiter ?? detectDelimiter(text);
  // 先保留原始行号（含空行），这样 headerIndex 与实际文件行一致
  const allRows = parseDelimited(text, delimiter);
  const headerIndex = detectHeaderIndex(allRows);
  const headerRaw = allRows[headerIndex] ?? [];
  const header = dedupeHeader(headerRaw);
  const width = header.length;

  const rows = allRows
    .slice(headerIndex + 1)
    .filter((row) => row.some((cell) => cell !== ''))
    .filter((row) => !isSummaryRow(row))
    .map((row) => {
      const normalized = row.slice(0, width);
      while (normalized.length < width) normalized.push('');
      return normalized;
    });

  return {
    header,
    rows,
    delimiter,
    headerIndex,
    preamble: allRows
      .slice(0, headerIndex)
      .map((row) => row.join(delimiter))
      .filter((line) => line.trim() !== ''),
  };
}

/** 数据区里的合计行（放在最后一行时常见）。 */
export function isSummaryRow(row: string[]): boolean {
  const joined = row.join('').toLowerCase();
  if (!joined) return false;
  const first = row.find((cell) => cell !== '') ?? '';
  return TOTAL_HINTS.some((hint) => first.toLowerCase().includes(hint) || joined.startsWith(hint));
}

/** 单元格转数字：清理货币符号、千分位、百分号、全角数字。 */
export function toNumber(raw: string): number {
  if (!raw) return 0;
  const normalized = raw
    .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s,¥$€£%]/g, '')
    .replace(/[（(]/g, '-')
    .replace(/[）)]/g, '');
  const value = Number(normalized);
  return Number.isFinite(value) ? value : 0;
}

/** 数值字段：保留 2 位小数，避免浮点尾巴。 */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
