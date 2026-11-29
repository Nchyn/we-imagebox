import { describe, expect, it } from 'vitest';
import { matchFilenameTarget, stripSizeParam, replaceExtension, imageFormatOf } from '../src/core/image/filename';
import { matchResolution, RESOLUTION_TARGETS } from '../src/core/image/resolutionTargets';
import { resolveTarget } from '../src/core/image/targetResolver';
import { planCompression, chooseSmaller, savingsPercent } from '../src/core/image/compressPlan';
import { scaledSize } from '../src/core/image/qualitySearch';

describe('文件名规则', () => {
  it('关键词 预览 / 落地页 优先于体积参数', () => {
    expect(matchFilenameTarget('首页预览-300KB.png')?.kb).toBe(20000);
    expect(matchFilenameTarget('落地页_banner.jpg')?.kb).toBe(2000);
  });

  it('解析体积参数并区分 KB / MB', () => {
    expect(matchFilenameTarget('logo-300KB.png')?.kb).toBe(300);
    expect(matchFilenameTarget('banner_0.5MB.png')?.kb).toBe(500);
    expect(matchFilenameTarget('a 1.2 mb.jpg')?.kb).toBe(1200);
  });

  it('不把无关数字当成体积', () => {
    expect(matchFilenameTarget('2024-05-01.png')).toBeNull();
    expect(matchFilenameTarget('photo-300x200.png')).toBeNull();
  });

  it('清洗体积后缀保留扩展名', () => {
    expect(stripSizeParam('logo-300KB.png')).toBe('logo.png');
    expect(stripSizeParam('banner_0.5MB.jpg')).toBe('banner.jpg');
    expect(stripSizeParam('plain.png')).toBe('plain.png');
  });

  it('替换扩展名并识别格式', () => {
    expect(replaceExtension('a.png', '.jpg')).toBe('a.jpg');
    expect(replaceExtension('a', 'webp')).toBe('a.webp');
    expect(imageFormatOf('a.PNG')).toBe('PNG');
    expect(imageFormatOf('a.webp')).toBe('WebP');
    expect(imageFormatOf('a.txt')).toBe('—');
  });
});

describe('分辨率对照表', () => {
  it('包含 14 条旧版规则', () => {
    expect(RESOLUTION_TARGETS).toHaveLength(14);
  });

  it('忽略朝向匹配', () => {
    expect(matchResolution(1140, 640)).toBe(300);
    expect(matchResolution(640, 1140)).toBe(300);
    expect(matchResolution(1080, 1920)).toBe(500);
    // 竖图的规则同样适用于横图（归一化后同一条）
    expect(matchResolution(1920, 1080)).toBe(500);
    expect(matchResolution(1280, 720)).toBeNull();
  });
});

describe('目标体积解析', () => {
  const base = { fallbackKb: 300, useResolutionTable: true };

  it('文件名模式按 关键词 → 分辨率 → 回退 顺序', () => {
    const keyword = resolveTarget({ fileName: '预览.png', width: 100, height: 100 }, { mode: 'filename', manualKb: 500, ...base });
    expect(keyword.source).toBe('filename-keyword');
    expect(keyword.kb).toBe(20000);

    const resolution = resolveTarget({ fileName: 'x.png', width: 1140, height: 640 }, { mode: 'filename', manualKb: 500, ...base });
    expect(resolution.source).toBe('resolution');
    expect(resolution.kb).toBe(300);

    const fallback = resolveTarget({ fileName: 'x.png', width: 101, height: 103 }, { mode: 'filename', manualKb: 500, ...base });
    expect(fallback.source).toBe('fallback');
    expect(fallback.kb).toBe(300);
  });

  it('手动模式忽略文件名规则', () => {
    const result = resolveTarget({ fileName: '预览.png', width: 100, height: 100 }, { mode: 'manual', manualKb: 480, ...base });
    expect(result.source).toBe('manual');
    expect(result.kb).toBe(480);
  });

  it('关闭分辨率表后手动模式直接使用统一值', () => {
    const result = resolveTarget(
      { fileName: 'x.png', width: 1140, height: 640 },
      { mode: 'manual', manualKb: 700, fallbackKb: 300, useResolutionTable: false },
    );
    expect(result.kb).toBe(700);
  });
});

describe('压缩策略', () => {
  it('已小于目标时跳过', () => {
    const plan = planCompression({
      fileName: 'a.jpg',
      bytes: 100_000,
      targetBytes: 300_000,
      convertPngToJpeg: false,
      halveAboveBytes: 0,
    });
    expect(plan.action).toBe('skip');
    expect(plan.reason).toBe('already-below-target');
  });

  it('PNG 已达标但开启转 JPG 时仍然转换', () => {
    const plan = planCompression({
      fileName: 'small.png',
      bytes: 100_000,
      targetBytes: 300_000,
      convertPngToJpeg: true,
      halveAboveBytes: 0,
    });
    expect(plan.action).toBe('convert');
    expect(plan.extension).toBe('.jpg');
    expect(plan.mimeType).toBe('image/jpeg');
    expect(plan.reason).toBeUndefined();
  });

  it('PNG 未开转 JPG 且已达标时跳过', () => {
    const plan = planCompression({
      fileName: 'small.png',
      bytes: 100_000,
      targetBytes: 300_000,
      convertPngToJpeg: false,
      halveAboveBytes: 0,
    });
    expect(plan.action).toBe('skip');
    expect(plan.extension).toBe('.png');
  });

  it('PNG 转 JPG 输出 jpg 扩展名', () => {
    const plan = planCompression({
      fileName: 'a.png',
      bytes: 900_000,
      targetBytes: 300_000,
      convertPngToJpeg: true,
      halveAboveBytes: 0,
    });
    expect(plan.action).toBe('convert');
    expect(plan.extension).toBe('.jpg');
    expect(plan.mimeType).toBe('image/jpeg');
  });

  it('超过阈值时减半尺寸', () => {
    const plan = planCompression({
      fileName: 'a.jpg',
      bytes: 50_000_000,
      targetBytes: 2_000_000,
      convertPngToJpeg: false,
      halveAboveBytes: 40_000_000,
    });
    expect(plan.halveDimensions).toBe(true);
  });

  it('结果更大时保留原图', () => {
    const outcome = chooseSmaller(1000, {
      bytes: 1200,
      mimeType: 'image/jpeg',
      width: 10,
      height: 10,
      quality: 0.9,
      scale: 1,
    });
    expect(outcome.keptOriginal).toBe(true);
    expect(outcome.bytes).toBe(1000);
  });

  it('节省比例使用原始体积作分母', () => {
    expect(savingsPercent(1000, 250)).toBeCloseTo(-75, 5);
  });

  it('缩放尺寸至少 1px', () => {
    expect(scaledSize(100, 50, 0.5)).toEqual({ width: 50, height: 25 });
    expect(scaledSize(1, 1, 0.1)).toEqual({ width: 1, height: 1 });
  });
});
