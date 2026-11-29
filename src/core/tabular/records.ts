/**
 * 列自动映射与记录聚合。
 */

import { round2, roundTo, toNumber } from './parse';

export interface ColumnMap {
  url: number;
  id: number;
  impressions: number;
  clicks: number;
  cost: number;
  ctr: number;
}

export const EMPTY_MAP: ColumnMap = {
  url: -1,
  id: -1,
  impressions: -1,
  clicks: -1,
  cost: -1,
  ctr: -1,
};

const PATTERNS: Record<keyof ColumnMap, RegExp> = {
  url: /素材url|素材地址|素材链接|创意url|video_?url|image_?url|url|链接|地址|落地页/i,
  id: /素材id|素材编号|创意id|创意编号|广告id|素材名称|创意名称|图片名称|视频名称|名称|主题|标题|^id$/i,
  impressions: /展现|曝光|展示|impression|show/i,
  clicks: /点击|click/i,
  cost: /消费|花费|成本|金额|cost|spend/i,
  ctr: /点击率|ctr/i,
};

export const FIELD_LABELS: Record<keyof ColumnMap, string> = {
  url: '素材 URL',
  id: '素材 ID',
  impressions: '展现',
  clicks: '点击',
  cost: '消费',
  ctr: '点击率',
};

/** 按优先顺序匹配列；CLICKS 先于 CTR，避免「点击率」被「点击」抢走。 */
export function autoDetectColumns(header: string[]): ColumnMap {
  const map: ColumnMap = { ...EMPTY_MAP };
  const taken = new Set<number>();

  const order: (keyof ColumnMap)[] = ['url', 'id', 'ctr', 'impressions', 'clicks', 'cost'];

  for (const field of order) {
    for (let i = 0; i < header.length; i += 1) {
      if (taken.has(i)) continue;
      if (PATTERNS[field].test(header[i])) {
        map[field] = i;
        taken.add(i);
        break;
      }
    }
  }

  return map;
}

export interface AssetRecord {
  /**
   * 记录的唯一标识，供 React 列表 key 使用。
   * id/url 可能重复（报表里大量行的名称为空或 "-"），
   * 直接拿它们拼 key 会让 React 复用错节点。
   */
  key: string;
  url: string;
  id: string;
  impressions: number;
  clicks: number;
  cost: number;
  ctr: number;
  /** 聚合时记录合并了多少行 */
  mergedRows: number;
  /** 原始首行，用于详情面板 */
  raw: string[];
}

export interface BuildOptions {
  map: ColumnMap;
  aggregate: boolean;
}

/** 把表格行转成素材记录；可选按素材聚合。 */
export function buildRecords(rows: string[][], header: string[], options: BuildOptions): AssetRecord[] {
  const { map } = options;
  const idLabel = map.id >= 0 ? header[map.id] : '';

  const records: AssetRecord[] = rows.map((row, rowIndex) => {
    const pick = (index: number) => (index >= 0 && index < row.length ? row[index] : '');
    const impressions = toNumber(pick(map.impressions));
    const clicks = toNumber(pick(map.clicks));
    const cost = toNumber(pick(map.cost));
    const rawCtr = toNumber(pick(map.ctr));
    const ctr = rawCtr > 0 ? rawCtr : impressions > 0 ? roundTo((clicks / impressions) * 100, 6) : 0;

    const url = pick(map.url).trim();
    // "-"、"—" 之类是报表里的空值占位，不能当成素材 ID，
    // 否则几百条无关的行会因为同名 "-" 被聚成一条。
    const idFromColumn = pick(map.id).trim();
    const id = isPlaceholder(idFromColumn) ? '' : idFromColumn;

    return {
      // 原始行序号保证唯一：即便 id 与 url 都为空或重复
      key: rowIndex.toString(36),
      url: isPlaceholder(url) ? '' : url,
      id: id || fallbackId(isPlaceholder(url) ? '' : url),
      impressions,
      clicks,
      cost,
      ctr: roundTo(ctr, 6),
      mergedRows: 1,
      raw: row,
    };
  });

  void idLabel;

  if (!options.aggregate) return records;

  const grouped = new Map<string, AssetRecord>();
  for (const record of records) {
    const key = recordKey(record);
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { ...record, raw: record.raw });
      continue;
    }
    existing.impressions += record.impressions;
    existing.clicks += record.clicks;
    existing.cost += record.cost;
    existing.mergedRows += 1;
    if (!existing.url && record.url) existing.url = record.url;
    existing.ctr =
      existing.impressions > 0 ? roundTo((existing.clicks / existing.impressions) * 100, 6) : existing.ctr;
  }

  return [...grouped.values()].map((record) => ({ ...record, cost: round2(record.cost) }));
}

/**
 * 聚合键：以素材 URL 为准。
 *
 * URL 是素材的真实身份 —— 同一张图重新上传到 CDN 会得到新 URL，
 * 若按名称合并会把它们错并成一条并丢掉后一个 URL。
 * URL 归一（去掉 ?query / #hash）后仍为空时才退回素材 ID。
 */
function recordKey(record: AssetRecord): string {
  if (record.url) return `url:${stripQuery(record.url)}`;
  if (record.id) return `id:${record.id}`;
  // 既无 URL 也无 ID：每条都当成独立素材，不要用整行内容当键。
  // 报表里很多行内容完全相同（同一天同账户的同类投放），
  // 用行内容做键会把它们错误地合成一条。
  return `row:${record.raw.join('\u0001')}#${nextAnonymousId()}`;
}

/** 报表中表示「无值」的占位符。 */
export function isPlaceholder(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return /^[-—–_/\\|.．·]+$/.test(trimmed) || /^(null|n\/a|na|none|-)$/i.test(trimmed);
}

let anonymousSeq = 0;
function nextAnonymousId(): number {
  anonymousSeq += 1;
  return anonymousSeq;
}

export function stripQuery(url: string): string {
  if (!url) return '';
  return url.split('#')[0].split('?')[0];
}

function fallbackId(url: string): string {
  if (!url) return '';
  const cleaned = stripQuery(url);
  const last = cleaned.split('/').filter(Boolean).pop() ?? '';
  return last.slice(0, 40);
}

export type SortField = 'cost' | 'impressions' | 'ctr';
export type SortDirection = 'asc' | 'desc';

export interface FilterOptions {
  /** 仅显示展现 > 1000 的素材 */
  minImpressions?: number;
}

export type QuickFilter = 'all' | 'ctr' | 'impressions' | 'cost';

/**
 * 快速筛选（UI 用的预设档位）。
 * ctr：展现 > 1000（排除低样本造成的异常 CTR）
 * impressions：展现 > 10000
 * cost：消费 > 100
 */
export function applyFilters(
  records: AssetRecord[],
  options: { mode: QuickFilter; sortField?: SortField },
): AssetRecord[] {
  switch (options.mode) {
    case 'ctr':
      return records.filter((record) => record.impressions > 1000);
    case 'impressions':
      return records.filter((record) => record.impressions > 10000);
    case 'cost':
      return records.filter((record) => record.cost > 100);
    case 'all':
    default:
      return records;
  }
}

export function sortRecords(records: AssetRecord[], field: SortField, direction: SortDirection): AssetRecord[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...records].sort((a, b) => (a[field] - b[field]) * factor);
}

export function filterRecords(records: AssetRecord[], options: FilterOptions): AssetRecord[] {
  const min = options.minImpressions;
  if (!min) return records;
  return records.filter((record) => record.impressions > min);
}

export interface RecordTotals {
  assets: number;
  impressions: number;
  clicks: number;
  cost: number;
  ctr: number;
}

export function totalsOf(records: AssetRecord[]): RecordTotals {
  const totals = records.reduce(
    (acc, record) => {
      acc.impressions += record.impressions;
      acc.clicks += record.clicks;
      acc.cost += record.cost;
      return acc;
    },
    { impressions: 0, clicks: 0, cost: 0 },
  );

  return {
    assets: records.length,
    impressions: totals.impressions,
    clicks: totals.clicks,
    cost: round2(totals.cost),
    ctr: totals.impressions > 0 ? roundTo((totals.clicks / totals.impressions) * 100, 4) : 0,
  };
}
