import { describe, expect, it, beforeEach, vi } from 'vitest';

/**
 * settings.ts 依赖 localStorage，这里用一个最小实现替身，
 * 只验证「默认值 / 越界收敛 / 只写变化字段」这三件事。
 */

const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  });
});

async function settings() {
  vi.resetModules();
  return import('../src/core/settings');
}

describe('拼接背景', () => {
  it('没有记录时默认 auto', async () => {
    const { loadStitchBackground } = await settings();
    expect(loadStitchBackground()).toBe('auto');
  });

  it('记录后读回相同的值', async () => {
    const { loadStitchBackground, saveStitchBackground } = await settings();
    saveStitchBackground('dark');
    expect(loadStitchBackground()).toBe('dark');
  });

  it('存了非法值时回落到 auto', async () => {
    store.set('toolbox.ui.stitchBackground', JSON.stringify('purple'));
    const { loadStitchBackground } = await settings();
    expect(loadStitchBackground()).toBe('auto');
  });
});

describe('拼接参数偏好', () => {
  it('无记录时给出与旧版一致的默认值', async () => {
    const { loadStitchPreferences } = await settings();
    expect(loadStitchPreferences()).toEqual({
      mode: 'by-height',
      gap: 15,
      margin: 15,
      showLabels: true,
      columns: 3,
    });
  });

  it('只写变化的字段，其余保持原值', async () => {
    const { loadStitchPreferences, saveStitchPreferences } = await settings();
    saveStitchPreferences({ gap: 24 });
    saveStitchPreferences({ margin: 8 });
    const prefs = loadStitchPreferences();
    expect(prefs.gap).toBe(24);
    expect(prefs.margin).toBe(8);
    expect(prefs.mode).toBe('by-height');
  });

  it('越界数值被夹到合法区间', async () => {
    store.set(
      'toolbox.settings.stitch',
      JSON.stringify({ gap: -50, margin: 9999, columns: 42 }),
    );
    const { loadStitchPreferences } = await settings();
    const prefs = loadStitchPreferences();
    expect(prefs.gap).toBe(0);
    expect(prefs.margin).toBe(400);
    expect(prefs.columns).toBe(10);
  });
});

describe('压缩参数偏好', () => {
  it('无记录时默认值与界面初始值一致', async () => {
    const { loadCompressPreferences } = await settings();
    expect(loadCompressPreferences()).toEqual({
      mode: 'filename',
      manualKb: 300,
      fallbackKb: 300,
      useResolutionTable: true,
      resTableAutoDisabled: false,
      convertPngToJpeg: true,
      halveLarge: false,
      noAutoDownload: false,
      stripParams: false,
      presetOpen: false,
    });
  });

  it('preset 模式可被持久化', async () => {
    const { loadCompressPreferences, saveCompressPreferences } = await settings();
    saveCompressPreferences({ mode: 'preset' });
    expect(loadCompressPreferences().mode).toBe('preset');
  });

  it('关闭 PNG 转 JPG 后读回 false', async () => {
    const { loadCompressPreferences, saveCompressPreferences } = await settings();
    saveCompressPreferences({ convertPngToJpeg: false });
    expect(loadCompressPreferences().convertPngToJpeg).toBe(false);
  });

  it('模式非法时回落到 filename', async () => {
    store.set('toolbox.settings.compress', JSON.stringify({ mode: 'weird' }));
    const { loadCompressPreferences } = await settings();
    expect(loadCompressPreferences().mode).toBe('filename');
  });

  it('「自动关闭」来源标记能跨会话保留', async () => {
    const { loadCompressPreferences, saveCompressPreferences } = await settings();
    saveCompressPreferences({
      mode: 'manual',
      useResolutionTable: false,
      resTableAutoDisabled: true,
    });
    const reloaded = loadCompressPreferences();
    expect(reloaded.resTableAutoDisabled).toBe(true);
    expect(reloaded.useResolutionTable).toBe(false);
  });

  it('用户手动改开关会清掉来源标记', async () => {
    const { loadCompressPreferences, saveCompressPreferences } = await settings();
    saveCompressPreferences({ resTableAutoDisabled: true, useResolutionTable: false });
    saveCompressPreferences({ useResolutionTable: true, resTableAutoDisabled: false });
    expect(loadCompressPreferences().resTableAutoDisabled).toBe(false);
  });

  it('预设表折叠状态会被记住', async () => {
    const { loadCompressPreferences, saveCompressPreferences } = await settings();
    saveCompressPreferences({ presetOpen: true });
    expect(loadCompressPreferences().presetOpen).toBe(true);
  });
});
