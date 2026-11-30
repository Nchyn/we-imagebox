import { describe, expect, it } from 'vitest';
import {
  applyRenameTemplate,
  numberingFor,
  previewRenameTemplates,
  sortNamesByName,
} from '../src/core/image/renameTemplate';

const base = { match: '', renameTo: '', startNumber: 1, stopNumber: 1 };

describe('sortNamesByName', () => {
  it('自然排序：数字按数值大小而非字典序', () => {
    expect(sortNamesByName(['img10', 'img2', 'img1'])).toEqual(['img1', 'img2', 'img10']);
  });
  it('不修改原数组', () => {
    const src = ['b', 'a'];
    sortNamesByName(src);
    expect(src).toEqual(['b', 'a']);
  });
});

describe('numberingFor', () => {
  it('顺序编号 = 起始序号 + 排位', () => {
    expect(numberingFor(0, 3, 1).ascending).toBe(1);
    expect(numberingFor(2, 3, 1).ascending).toBe(3);
    expect(numberingFor(0, 3, 10).ascending).toBe(10);
  });

  it('倒序编号首值 = 起始序号 + 图片数量', () => {
    // 起始 1、3 张 → 首个文件编号 1+3=4，依次 3、2
    expect(numberingFor(0, 3, 1).descending).toBe(4);
    expect(numberingFor(1, 3, 1).descending).toBe(3);
    expect(numberingFor(2, 3, 1).descending).toBe(2);
  });

  it('倒序编号支持自定义起始序号', () => {
    // 起始 10、2 张 → 11、10
    expect(numberingFor(0, 2, 10).descending).toBe(12);
    expect(numberingFor(1, 2, 10).descending).toBe(11);
  });
});

describe('applyRenameTemplate', () => {
  it('模板完全为空时保留原名', () => {
    expect(applyRenameTemplate('photo', 0, 3, base)).toBe('photo');
  });

  it('整名替换：Match 留空、命名文本为纯文本', () => {
    expect(applyRenameTemplate('photo', 0, 3, { ...base, renameTo: '素材' })).toBe('素材');
  });

  it('{name} 插入当前名称（前缀场景）', () => {
    expect(applyRenameTemplate('photo', 0, 3, { ...base, renameTo: '品牌_{name}' })).toBe('品牌_photo');
  });

  it('{n} 顺序编号从起始值递增', () => {
    const options = { ...base, renameTo: 'img_{n}', startNumber: 5 };
    expect(applyRenameTemplate('a', 0, 3, options)).toBe('img_5');
    expect(applyRenameTemplate('b', 1, 3, options)).toBe('img_6');
    expect(applyRenameTemplate('c', 2, 3, options)).toBe('img_7');
  });

  it('{N} 倒序编号：首值 = 起始序号 + 总数，逐张递减', () => {
    const options = { ...base, renameTo: 'x_{N}', startNumber: 1 };
    expect(applyRenameTemplate('a', 0, 3, options)).toBe('x_4');
    expect(applyRenameTemplate('b', 1, 3, options)).toBe('x_3');
    expect(applyRenameTemplate('c', 2, 3, options)).toBe('x_2');
  });

  it('Match 非空 = 部分替换', () => {
    expect(
      applyRenameTemplate('Icon_003', 0, 1, { ...base, match: 'Icon_', renameTo: 'Image_' }),
    ).toBe('Image_003');
  });

  it('Match 支持正则与反向引用', () => {
    expect(
      applyRenameTemplate('Icon_003', 0, 1, {
        ...base,
        match: '([a-zA-Z]+)_(\\d+)',
        renameTo: '$2_$1',
      }),
    ).toBe('003_Icon');
  });

  it('非法正则保留原名', () => {
    expect(applyRenameTemplate('photo', 0, 1, { ...base, match: '([', renameTo: 'x' })).toBe('photo');
  });
});

describe('previewRenameTemplates', () => {
  it('按文件名排序后再编号', () => {
    const preview = previewRenameTemplates(['b', 'a', 'c'], { ...base, renameTo: '{n}' });
    expect(preview.map((item) => item.from)).toEqual(['a', 'b', 'c']);
    expect(preview.map((item) => item.to)).toEqual(['1', '2', '3']);
  });

  it('倒序预览首值为起始序号 + 数量', () => {
    const preview = previewRenameTemplates(['x2', 'x10', 'x1'], { ...base, renameTo: '{N}' });
    // 排序后 x1, x2, x10；起始 1 + 3 = 4 起递减
    expect(preview.map((item) => item.from)).toEqual(['x1', 'x2', 'x10']);
    expect(preview.map((item) => item.to)).toEqual(['4', '3', '2']);
  });
});
