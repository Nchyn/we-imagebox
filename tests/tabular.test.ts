import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseTabular, toNumber, dedupeHeader, detectHeaderIndex, isSummaryRow } from '../src/core/tabular/parse';
import { autoDetectColumns, buildRecords, totalsOf, applyFilters, stripQuery, isPlaceholder } from '../src/core/tabular/records';
import { exportCsvText } from '../src/core/tabular/csvExport';

const TSV = [
  '数据生成时间：2024-05-01',
  '',
  '素材URL\t素材ID\t展现\t点击\t消费\t点击率',
  'https://a.com/1.jpg\t素材 A\t1200\t30\t520.5\t2.5%',
  'https://a.com/2.jpg\t素材 B\t3000\t60\t800\t2%',
  'https://a.com/1.jpg\t素材 A\t800\t20\t300\t2.5%',
].join('\n');

describe('分隔符与解析', () => {
  it('识别制表符优先于逗号', () => {
    expect(detectDelimiter(TSV)).toBe('\t');
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
  });

  it('跳过多余前导行并定位表头', () => {
    const parsed = parseTabular(TSV);
    expect(parsed.header).toEqual(['素材URL', '素材ID', '展现', '点击', '消费', '点击率']);
    expect(parsed.headerIndex).toBe(2);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.preamble[0]).toContain('数据生成时间');
  });

  it('处理引号内逗号与换行', () => {
    const parsed = parseTabular('url,id,cost\n"https://a.com/x,1.jpg","素材, A","1,234.50"');
    expect(parsed.rows[0][0]).toBe('https://a.com/x,1.jpg');
    expect(parsed.rows[0][1]).toBe('素材, A');
    expect(toNumber(parsed.rows[0][2])).toBe(1234.5);
  });

  it('解开 Excel 文本前缀并清理全角空格', () => {
    const parsed = parseTabular('url,id\n="https://a.com/1.jpg","　素材　"');
    expect(parsed.rows[0][0]).toBe('https://a.com/1.jpg');
    expect(parsed.rows[0][1]).toBe('素材');
  });

  it('丢弃合计行', () => {
    expect(isSummaryRow(['合计', '100', '10'])).toBe(true);
    expect(isSummaryRow(['素材 A', '100', '10'])).toBe(false);
  });

  it('表头去重', () => {
    expect(dedupeHeader(['a', 'a', ''])).toEqual(['a', 'a_2', '列3']);
  });

  it('表头打分能跳过日期行', () => {
    const rows = [
      ['2024-05-01', '2024-05-02'],
      ['素材URL', '展现', '点击'],
    ];
    expect(detectHeaderIndex(rows)).toBe(1);
  });
});

describe('列映射', () => {
  it('点击率先于点击匹配', () => {
    const map = autoDetectColumns(['素材URL', '素材ID', '展现', '点击', '消费', '点击率']);
    expect(map.url).toBe(0);
    expect(map.id).toBe(1);
    expect(map.clicks).toBe(3);
    expect(map.ctr).toBe(5);
  });

  it('无 CTR 列时由点击/展现推算', () => {
    const parsed = parseTabular(TSV);
    const map = autoDetectColumns(parsed.header);
    const records = buildRecords(parsed.rows, parsed.header, { map, aggregate: false });
    expect(records[0].ctr).toBeCloseTo(2.5, 5);
  });
});

describe('聚合与统计', () => {
  it('按素材 ID 合并并重算 CTR', () => {
    const parsed = parseTabular(TSV);
    const map = autoDetectColumns(parsed.header);
    const records = buildRecords(parsed.rows, parsed.header, { map, aggregate: true });
    expect(records).toHaveLength(2);

    const a = records.find((record) => record.id === '素材 A');
    expect(a?.impressions).toBe(2000);
    expect(a?.clicks).toBe(50);
    expect(a?.cost).toBeCloseTo(820.5, 2);
    expect(a?.mergedRows).toBe(2);
    expect(a?.ctr).toBeCloseTo(2.5, 5);
  });

  it('关闭聚合时保留每一行', () => {
    const parsed = parseTabular(TSV);
    const map = autoDetectColumns(parsed.header);
    const records = buildRecords(parsed.rows, parsed.header, { map, aggregate: false });
    expect(records).toHaveLength(3);
    expect(records[0].mergedRows).toBe(1);
  });

  it('合计值正确', () => {
    const parsed = parseTabular(TSV);
    const map = autoDetectColumns(parsed.header);
    const records = buildRecords(parsed.rows, parsed.header, { map, aggregate: true });
    const totals = totalsOf(records);
    expect(totals.assets).toBe(2);
    expect(totals.impressions).toBe(5000);
    expect(totals.clicks).toBe(110);
    expect(totals.cost).toBeCloseTo(1620.5, 2);
  });

  it('快速筛选只保留高展现素材', () => {
    const parsed = parseTabular(TSV);
    const map = autoDetectColumns(parsed.header);
    const records = buildRecords(parsed.rows, parsed.header, { map, aggregate: false });
    expect(applyFilters(records, { mode: 'ctr' })).toHaveLength(2);
    expect(applyFilters(records, { mode: 'all' })).toHaveLength(3);
  });

  it('URL 去参数用于分组键', () => {
    expect(stripQuery('https://a.com/1.jpg?x=1#y')).toBe('https://a.com/1.jpg');
  });

  it('"-" 占位名不会被当成素材 ID 聚成一条', () => {
    // 真实报表里大量行的名称字段是 "-"，原实现会把它们全部合成一条
    const header = ['图片名称', '图片URL', '展现量', '点击量', '消费'];
    const rows = [
      ['-', 'https://a/1.jpg', '100', '5', '1'],
      ['-', 'https://a/2.jpg', '200', '8', '2'],
      ['-', 'https://a/3.jpg', '300', '9', '3'],
    ];
    const map = autoDetectColumns(header);
    const records = buildRecords(rows, header, { map, aggregate: true });
    expect(records).toHaveLength(3);
    expect(records.every((record) => record.id !== '-')).toBe(true);
    // ID 缺失时回落到 URL 末段
    expect(records[0].id).toBe('1.jpg');
  });

  it('既无 ID 也无 URL 的行各自独立，不会互相合并', () => {
    const header = ['图片名称', '图片URL', '展现量', '点击量', '消费'];
    const rows = [
      ['-', '-', '100', '5', '1'],
      ['-', '-', '100', '5', '1'],
      ['-', '-', '100', '5', '1'],
    ];
    const map = autoDetectColumns(header);
    const records = buildRecords(rows, header, { map, aggregate: true });
    // 三行内容完全相同，但不应合并成一条
    expect(records).toHaveLength(3);
    expect(totalsOf(records).impressions).toBe(300);
  });

  it('占位符判定覆盖常见写法', () => {
    for (const value of ['', ' ', '-', '—', '–', 'N/A', 'null', '/']) {
      expect(isPlaceholder(value)).toBe(true);
    }
    for (const value of ['素材A', 'a.jpg', '12345']) {
      expect(isPlaceholder(value)).toBe(false);
    }
  });

  it('每条记录的 key 唯一，可直接用作 React 列表 key', () => {
    // 大量重复的 id/url 是常态：报表里同一个素材会出现在多天多账户下
    const header = ['图片名称', '图片URL', '展现量', '点击量', '消费'];
    const rows = [
      ['-', '-', '100', '5', '1'],
      ['-', '-', '100', '5', '1'],
      ['素材A', 'https://a/1.jpg', '100', '5', '1'],
      ['素材A', 'https://a/1.jpg', '200', '8', '2'],
      ['素材B', 'https://a/1.jpg', '300', '9', '3'],
    ];
    const map = autoDetectColumns(header);

    for (const aggregate of [false, true]) {
      const records = buildRecords(rows, header, { map, aggregate });
      const keys = records.map((record) => record.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('聚合以 URL 为准：同名不同 URL 拆成两条', () => {
    const header = ['图片名称', '图片URL', '展现量', '点击量', '消费'];
    const rows = [
      ['同素材', 'https://a/1.jpg', '100', '5', '1'],
      ['同素材', 'https://a/2.jpg', '200', '8', '2'],
    ];
    const map = autoDetectColumns(header);
    const records = buildRecords(rows, header, { map, aggregate: true });
    expect(records).toHaveLength(2);
  });

  it('聚合以 URL 为准：不同名同 URL 合成一条', () => {
    const header = ['图片名称', '图片URL', '展现量', '点击量', '消费'];
    const rows = [
      ['旧名', 'https://a/1.jpg', '100', '5', '1'],
      ['新名', 'https://a/1.jpg', '200', '8', '2'],
    ];
    const map = autoDetectColumns(header);
    const records = buildRecords(rows, header, { map, aggregate: true });
    expect(records).toHaveLength(1);
    expect(records[0].impressions).toBe(300);
  });

  it('URL 带不同查询参数仍算同一素材', () => {
    const header = ['图片名称', '图片URL', '展现量', '点击量', '消费'];
    const rows = [
      ['A', 'https://a/1.jpg?utm=1', '100', '5', '1'],
      ['B', 'https://a/1.jpg?utm=2#hash', '200', '8', '2'],
    ];
    const map = autoDetectColumns(header);
    const records = buildRecords(rows, header, { map, aggregate: true });
    expect(records).toHaveLength(1);
    expect(records[0].impressions).toBe(300);
  });

  it('URL 为空时退回素材 ID 合并', () => {
    const header = ['图片名称', '图片URL', '展现量', '点击量', '消费'];
    const rows = [
      ['素材A', '-', '100', '5', '1'],
      ['素材A', '', '200', '8', '2'],
    ];
    const map = autoDetectColumns(header);
    const records = buildRecords(rows, header, { map, aggregate: true });
    expect(records).toHaveLength(1);
    expect(records[0].impressions).toBe(300);
  });
});

describe('CSV 导出', () => {
  it('输出固定表头、全引号与两位小数', () => {
    const records = [
      {
        url: 'https://a.com/1.jpg',
        id: '素材 "A"',
        impressions: 1200,
        clicks: 30,
        cost: 520.456,
        ctr: 2.5,
        mergedRows: 1,
        raw: [],
      },
    ];
    const text = exportCsvText(records);
    const lines = text.split('\r\n');
    expect(lines[0]).toBe('"素材URL","素材ID","展现","点击","消费","点击率"');
    expect(lines[1]).toBe('"https://a.com/1.jpg","素材 ""A""","1200","30","520.46","2.5"');
  });
});
