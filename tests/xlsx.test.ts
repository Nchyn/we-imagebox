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

  it('图片/视频换名的同类列会归一到一列', () => {
    const mk = (name: string, header: string[], row: string[]) => ({
      name,
      rawRowCount: 2,
      table: {
        header,
        rows: [row],
        delimiter: '\t' as const,
        headerIndex: 0,
        preamble: [],
      },
    });

    const img = mk(
      '图片',
      ['日期', '图片名称', '图片URL', '展现量'],
      ['d1', 'pic-1.jpg', 'https://a/1.jpg', '100'],
    );
    const vid = mk(
      '视频',
      ['日期', '视频名称', '视频URL', '展现量'],
      ['d1', 'vid-1.mp4', 'https://a/1.mp4', '200'],
    );

    const merged = mergeSheets([img, vid])!;
    // 两个介质各有一份名称/URL 列，合并后应只剩一组
    expect(merged.header).toEqual(['日期', '名称', 'URL', '展现量']);
    expect(merged.rows).toEqual([
      ['d1', 'pic-1.jpg', 'https://a/1.jpg', '100'],
      ['d1', 'vid-1.mp4', 'https://a/1.mp4', '200'],
    ]);
  });

  it('不相关的业务列不会被错误归一', () => {
    const mk = (name: string, header: string[], row: string[]) => ({
      name,
      rawRowCount: 2,
      table: {
        header,
        rows: [row],
        delimiter: '\t' as const,
        headerIndex: 0,
        preamble: [],
      },
    });

    const a = mk('A', ['素材URL', '图片比例'], ['u1', '16:9']);
    const b = mk('B', ['素材URL', '点击区域'], ['u2', 'main']);
    const merged = mergeSheets([a, b])!;
    // 只有一列命中后缀时不归一，保持原列名
    expect(merged.header).toEqual(['素材URL', '图片比例', '点击区域']);
  });
});
