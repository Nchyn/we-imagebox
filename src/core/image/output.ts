/**
 * 输出通道：ZIP 打包、目录回写、浏览器下载。
 */

import JSZip from 'jszip';
import { timestampForFile } from '../format';

export interface OutputFile {
  name: string;
  blob: Blob;
}

export interface ZipResult {
  blob: Blob;
  fileName: string;
  entries: number;
  /** 目录结构是否保留 */
  folderAware: boolean;
}

/**
 * 打包为 ZIP。若文件名包含相对路径（含 /），会保留目录层级。
 * 重名时自动追加 (1)(2)。
 */
export async function buildZip(files: OutputFile[], date = new Date()): Promise<ZipResult> {
  const zip = new JSZip();
  const used = new Map<string, number>();
  let folderAware = false;

  for (const file of files) {
    const safeName = file.name.replace(/^[/\\]+/, '');
    if (safeName.includes('/')) folderAware = true;
    const unique = uniqueEntryName(used, safeName);
    zip.file(unique, file.blob);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'STORE',
    platform: 'DOS',
  });

  return {
    blob,
    fileName: `compressed_${timestampForFile(date)}.zip`,
    entries: files.length,
    folderAware,
  };
}

function uniqueEntryName(used: Map<string, number>, name: string): string {
  const count = used.get(name) ?? 0;
  used.set(name, count + 1);
  if (count === 0) return name;

  const dot = name.lastIndexOf('.');
  const slash = name.lastIndexOf('/');
  if (dot > slash + 1) {
    return `${name.slice(0, dot)} (${count})${name.slice(dot)}`;
  }
  return `${name} (${count})`;
}

/** 直接触发浏览器下载。 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export interface FileSystemSupport {
  directoryPicker: boolean;
  fileSystemAccess: boolean;
}

export function detectFileSystemSupport(): FileSystemSupport {
  return {
    directoryPicker: 'showDirectoryPicker' in window,
    fileSystemAccess: 'showSaveFilePicker' in window,
  };
}

export type DirectoryPermission = 'granted' | 'denied' | 'dismissed';

/** 请求目录写入权限（Chromium）。 */
export async function pickDirectory(): Promise<FileSystemDirectoryHandle | null> {
  if (!('showDirectoryPicker' in window)) return null;
  const picker = (
    window as unknown as {
      showDirectoryPicker: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;
  try {
    return await picker({ mode: 'readwrite' });
  } catch {
    return null;
  }
}

/**
 * 在目标目录里写文件；subPath 支持 a/b/c.png 的层级。
 *
 * 覆盖已存在的文件时，Windows 上若该文件仍被其他句柄占用
 * （例如浏览器为预览持有的对象 URL），createWritable 会立刻失败。
 * 这里对这类瞬时错误做一次短暂重试。
 */
export async function writeFileToDirectory(
  root: FileSystemDirectoryHandle,
  relativePath: string,
  blob: Blob,
): Promise<void> {
  const segments = relativePath.split('/').filter(Boolean);
  const fileName = segments.pop() ?? 'output';
  let dir = root;
  for (const segment of segments) {
    dir = await dir.getDirectoryHandle(segment, { create: true });
  }

  const write = async () => {
    const handle = await dir.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
  };

  try {
    await write();
  } catch (error) {
    // 文件句柄尚未释放：等一小会儿再试一次
    const message = error instanceof Error ? error.message : String(error);
    if (!/could not be read|permission|正在使用|being used/i.test(message)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 150));
    await write();
  }
}

/**
 * 在同一目录里删除指定文件（PNG→JPG 后移除旧 .png）。
 * 文件或目录不存在时静默忽略。
 */
export async function removeFileFromDirectory(
  root: FileSystemDirectoryHandle,
  relativePath: string,
): Promise<void> {
  const segments = relativePath.split('/').filter(Boolean);
  const fileName = segments.pop();
  if (!fileName) return;

  let dir = root;
  for (const segment of segments) {
    try {
      dir = await dir.getDirectoryHandle(segment);
    } catch {
      return;
    }
  }

  try {
    await dir.removeEntry(fileName);
  } catch {
    /* 已不存在，忽略 */
  }
}

/** 递归收集目录下的图片文件（用于拼接工具的文件夹导入）。 */
export async function collectImagesFromDirectory(
  dir: FileSystemDirectoryHandle,
): Promise<File[]> {
  const out: File[] = [];
  // @ts-expect-error Chromium 支持 values() 异步迭代，DOM 类型未覆盖
  for await (const entry of dir.values()) {
    if (entry.kind === 'file') {
      const file = await (entry as FileSystemFileHandle).getFile();
      if (file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(file.name)) {
        out.push(file);
      }
    } else if (entry.kind === 'directory') {
      out.push(...(await collectImagesFromDirectory(entry as FileSystemDirectoryHandle)));
    }
  }
  return out;
}
