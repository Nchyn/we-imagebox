import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parseWorkbook, mergeSheets, isWorkbookFile } from '../src/core/tabular/xlsx';

/** 构造一个含两张工作表的工作簿（ArrayBuffer）。 */
function buildWorkbook(): ArrayBuffer {
  const wb = XLSX.utils.book_new();

  const sheet1 = XLSX.utils.aoa_to_sheet([
    ['数据生成时间：2024-05-01'],
    [],
    ['素材URL', '素材ID', '展现', '点击', '消费', '点击率'],
    ['https://a.com/1.jpg', '素材 A', 1200, 30, 520.5, '2.5%'],
    ['https://a.com/2.jpg', '素材 B', 3000, 60, 800, '2%'],
  ]);
  XLSX.utils.book_append_sheet(wb, sheet1, '第一周');

  const sheet2 = XLSX.utils.aoa_to_sheet([
    ['素材URL', '素材ID', '展现', '点击', '消费', '点击率'],
    ['https://a.com/1.jpg', '素材 A', 800, 20, 300, '2.5%'],
  ]);
  XLSX.utils.book_append_sheet(wb, sheet2, '第二周');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return out as ArrayBuffer;
}

describe('xlsx 工作簿解析', () => {
  it('识别工作簿扩展名', () => {
    const make = (name: string) => new File([], name);
    expect(isWorkbookFile(make('a.xlsx'))).toBe(true);
    expect(isWorkbookFile(make('a.xls'))).toBe(true);
    expect(isWorkbookFile(make('a.csv'))).toBe(false);
  });

  it('解析全部工作表并跳过前置说明行', () => {
    const result = parseWorkbook(buildWorkbook(), 'report.xlsx');
    expect(result.sheets).toHaveLength(2);
    expect(result.legacy).toBe(false);

    const first = result.sheets[0];
    expect(first.name).toBe('第一周');
    expect(first.table.header).toEqual(['素材URL', '素材ID', '展现', '点击', '消费', '点击率']);
    expect(first.table.rows).toHaveLength(2);
    expect(first.table.headerIndex).toBe(2);

    const second = result.sheets[1];
    expect(second.name).toBe('第二周');
    expect(second.table.rows).toHaveLength(1);
  });

  it('保留数值与百分比文本', () => {
    const result = parseWorkbook(buildWorkbook(), 'report.xlsx');
    const row = result.sheets[0].table.rows[0];
    expect(row[2]).toBe('1200');
    expect(row[5]).toBe('2.5%');
  });

  it('合并多工作表时列取并集、行纵向拼接', () => {
    const result = parseWorkbook(buildWorkbook(), 'report.xlsx');
    const merged = mergeSheets(result.sheets);
    expect(merged).not.toBeNull();
    expect(merged!.rows).toHaveLength(3);
    expect(merged!.header).toEqual(['素材URL', '素材ID', '展现', '点击', '消费', '点击率']);
  });

  it('列不同时按并集补齐空单元格', () => {
    const a = {
      name: 'A',
      rawRowCount: 2,
      table: {
        header: ['素材URL', '展现'],
        rows: [['u1', '100']],
        delimiter: '\t' as const,
        headerIndex: 0,
        preamble: [],
      },
    };
    const b = {
      name: 'B',
      rawRowCount: 2,
      table: {
        header: ['素材ID', '点击'],
        rows: [['id1', '5']],
        delimiter: '\t' as const,
        headerIndex: 0,
        preamble: [],
      },
    };
    const merged = mergeSheets([a, b])!;
    expect(merged.header).toEqual(['素材URL', '展现', '素材ID', '点击']);
    expect(merged.rows[0]).toEqual(['u1', '100', '', '']);
    expect(merged.rows[1]).toEqual(['', '', 'id1', '5']);
  });

  it('空工作簿返回空数组', () => {
    const wb = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([['', '']]);
    XLSX.utils.book_append_sheet(wb, sheet, '空表');
    const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
    expect(parseWorkbook(buf).sheets).toHaveLength(0);
  });
});
