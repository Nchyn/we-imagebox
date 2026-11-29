/**
 * 拼接工具专用的文件夹导入。
 *
 * 与压缩器的目录逻辑刻意分开实现（两个工具相互解耦），
 * 这里只需要「选目录 → 递归收集图片」，不涉及回写。
 */

import { isImageFile } from './dropEntries';

/** 请求目录读取权限（仅 Chromium）。不支持或被取消时返回 null。 */
export async function pickImageDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (!('showDirectoryPicker' in window)) return null;
  const picker = (
    window as unknown as {
      showDirectoryPicker: (options?: {
        mode?: 'read' | 'readwrite';
      }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;
  try {
    return await picker({ mode: 'read' });
  } catch {
    return null;
  }
}

/** 递归收集目录下的图片；子目录会一并展开。 */
export async function collectImagesFromHandle(
  dir: FileSystemDirectoryHandle,
): Promise<File[]> {
  const out: File[] = [];
  // Chromium 支持异步迭代 values()，DOM 类型未覆盖
  for await (const entry of (dir as unknown as AsyncIterable<FileSystemHandle>)) {
    if (entry.kind === 'file') {
      const file = await (entry as FileSystemFileHandle).getFile();
      if (isImageFile(file)) out.push(file);
    } else {
      out.push(...(await collectImagesFromHandle(entry as FileSystemDirectoryHandle)));
    }
  }
  return out;
}

/** webkitdirectory 回退：从 input 的文件列表里筛图片。 */
export function filterImageFiles(files: File[]): File[] {
  return files.filter(isImageFile);
}
