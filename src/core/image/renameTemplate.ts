/**
 * 重命名模板引擎 —— 对齐 Figma「Rename Layers」交互模型：
 * Match（支持正则与 $1/$& 反向引用）+ Rename to（可插入 {name}/{n}/{N} 码）
 * + 顺序起始序号 / 倒序结束序号。纯函数，无 DOM 依赖。
 */

export interface RenameTemplateOptions {
  /** 匹配串；支持正则。空串 = 整名替换 */
  match: string;
  /** 命名文本；可含 {name}（当前名称）、{n}（顺序编号）、{N}（倒序编号） */
  renameTo: string;
  /** {n} 的起始序号（第一个文件） */
  startNumber: number;
  /** {N} 的结束序号（第一个文件，向下递减） */
  stopNumber: number;
}

const hasToken = (template: string, token: string): boolean => template.includes(token);

/**
 * 按原始文件名排序（自然排序：img2 排在 img10 之前）。
 * 编号前先排序，让编号与文件名的直觉顺序一致，而非导入顺序。
 */
export function sortNamesByName(names: readonly string[]): string[] {
  return [...names].sort((a, b) =>
    a.localeCompare(b, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' }),
  );
}

/**
 * 计算某个文件在排序后的编号。
 * 顺序 {n}：起始序号 + 排位
 * 倒序 {N}：起始序号 + 总数 - 排位 —— 首个文件（排位 0）为「起始序号 + 图片数量」
 */
export function numberingFor(
  sortedIndex: number,
  total: number,
  startNumber: number,
): { ascending: number; descending: number } {
  return {
    ascending: startNumber + sortedIndex,
    descending: startNumber + total - sortedIndex,
  };
}

/**
 * 对单个文件应用重命名模板。
 * @param baseName    不含扩展名的原始文件名（可选先做过「清除体积参数」处理）
 * @param sortedIndex 在「按文件名排序后」队列中的位置（0 起）
 * @param total       队列文件总数
 */
export function applyRenameTemplate(
  baseName: string,
  sortedIndex: number,
  total: number,
  options: RenameTemplateOptions,
): string {
  const numbers = numberingFor(sortedIndex, total, options.startNumber);
  const expand = (template: string): string =>
    template
      .replaceAll('{name}', baseName)
      .replaceAll('{n}', String(numbers.ascending))
      .replaceAll('{N}', String(numbers.descending));

  const match = options.match.trim();
  const renameTo = options.renameTo;
  const touchesAnything =
    match.length > 0 ||
    hasToken(renameTo, '{name}') ||
    hasToken(renameTo, '{n}') ||
    hasToken(renameTo, '{N}') ||
    renameTo.trim().length > 0;

  // 模板完全为空 → 保留原名
  if (!touchesAnything) return baseName;

  if (!match) {
    // 整名替换：命名文本即新名（展开码）；展开结果为空 → 保留原名
    const out = expand(renameTo);
    return out.length > 0 ? out : baseName;
  }

  // 部分替换：正则命中部分，renameTo 作为替换串（原生支持 $1 / $& 等）
  let replaced = baseName;
  try {
    const regex = new RegExp(match, 'gu');
    replaced = baseName.replace(regex, renameTo);
  } catch {
    // 非法正则 → 保留原名
    return baseName;
  }
  // 码在替换结果上做字面量展开（replaceAll 字符串参数不解释 $）
  return expand(replaced);
}

/** 生成整批文件的预览（原名 → 新名），内部先按文件名排序再编号。 */
export function previewRenameTemplates(
  baseNames: readonly string[],
  options: RenameTemplateOptions,
): { from: string; to: string }[] {
  const sorted = sortNamesByName(baseNames);
  const total = sorted.length;
  return sorted.map((name, index) => ({
    from: name,
    to: applyRenameTemplate(name, index, total, options),
  }));
}
