/**
 * 文件名解析与改写。
 * 规则顺序与旧版 getFilenameTargetMatch 一致：关键词优先，其次体积参数，最后保底值。
 */

export const FILENAME_PREVIEW_KB = 20000;
export const FILENAME_LANDING_KB = 2000;

/** 文件名 / 路径中的体积参数，例如 `-300KB`、`_0.5MB`、` 1.2 mb`。 */
const SIZE_PARAM = /(?:^|[-_\s])((?:\d+(?:\.\d+)?|\.\d+))\s*(KB|MB)(?=$|[-_\s.]|\()/i;

/** 仅用于清洗：位于扩展名之前的体积后缀（-300KB / _0.5MB）。 */
const SIZE_SUFFIX_BEFORE_EXT = /[-_](?:\d+(?:\.\d+)?|\.\d+)\s*(?:KB|MB)(?=\.[^.]+$)/i;

const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;

export interface FilenameMatch {
  kb: number;
  /** 命中来源，便于在 UI 里解释「为什么是 300KB」 */
  source: 'keyword-preview' | 'keyword-landing' | 'size-param';
  /** 从文件名中解析到的原始片段，例如 "-300KB" */
  token?: string;
}

/** 从完整文件名（可含路径）推断目标体积。 */
export function matchFilenameTarget(fileName: string): FilenameMatch | null {
  const baseName = fileName.split(/[\\/]/).pop() ?? fileName;

  if (baseName.includes('预览')) {
    return { kb: FILENAME_PREVIEW_KB, source: 'keyword-preview', token: '预览' };
  }
  if (baseName.includes('落地页')) {
    return { kb: FILENAME_LANDING_KB, source: 'keyword-landing', token: '落地页' };
  }

  const matched = baseName.match(SIZE_PARAM);
  if (matched) {
    const value = Number(matched[1]);
    if (Number.isFinite(value) && value > 0) {
      const multiplier = matched[2].toUpperCase() === 'MB' ? 1000 : 1;
      return {
        kb: value * multiplier,
        source: 'size-param',
        token: matched[0].trim(),
      };
    }
  }

  return null;
}

/** 去掉文件名中的体积参数，保留其余部分；不会改变扩展名。 */
export function stripSizeParam(fileName: string): string {
  return fileName.replace(SIZE_SUFFIX_BEFORE_EXT, '');
}

/** 替换扩展名；ext 可带或不带前导点。 */
export function replaceExtension(fileName: string, ext: string): string {
  const normalized = ext.startsWith('.') ? ext : `.${ext}`;
  if (IMAGE_EXT.test(fileName)) return fileName.replace(IMAGE_EXT, normalized);
  return `${fileName}${normalized}`;
}

export function isSupportedImageName(fileName: string): boolean {
  return IMAGE_EXT.test(fileName);
}

export function baseName(fileName: string): string {
  return fileName.split(/[\\/]/).pop() ?? fileName;
}

/**
 * 去掉扩展名的文件名（重命名拼接用，避免出现 a.png.jpg）。
 * stemName('a/b/photo.png') → 'photo'
 */
export function stemName(fileName: string): string {
  const base = baseName(fileName);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

/** 图片格式简写，用于表格徽标。 */
export function imageFormatOf(fileName: string): 'JPEG' | 'PNG' | 'WebP' | '—' {
  const match = fileName.toLowerCase().match(IMAGE_EXT);
  if (!match) return '—';
  const ext = match[1];
  if (ext === 'png') return 'PNG';
  if (ext === 'webp') return 'WebP';
  return 'JPEG';
}

/** PNG 转 JPG 时的中缀，避免与同名文件冲突。 */
export function withJpegExtension(fileName: string): string {
  return replaceExtension(fileName, '.jpg');
}
