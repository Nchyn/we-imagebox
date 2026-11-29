/**
 * 拼接工具专用的拖入收集。
 *
 * 浏览器默认只把「文件」放进 dataTransfer.files，拖入文件夹时那里是空的，
 * 必须经 webkitGetAsEntry 递归读取目录。此实现刻意与本工具的其它逻辑一起
 * 维护，不依赖压缩器的同名逻辑（两个工具相互解耦）。
 */

const IMAGE_NAME = /\.(jpe?g|png|webp)$/i;

export interface DroppedImage {
  file: File;
  /** 相对拖入根目录的路径，仅用于生成默认导出名，不参与写盘 */
  relativePath: string;
}

/** 从一次 drop 事件里取出所有图片，文件夹会递归展开。 */
export async function collectDroppedImages(dataTransfer: DataTransfer): Promise<DroppedImage[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const entries: FileSystemEntry[] = [];

  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(entry);
  }

  // 有些浏览器（或合成事件）不暴露 entry，退回扁平文件列表
  if (entries.length === 0) {
    return Array.from(dataTransfer.files ?? [])
      .filter(isImageFile)
      .map((file) => ({ file, relativePath: file.name }));
  }

  const out: DroppedImage[] = [];
  for (const entry of entries) {
    await walk(entry, '', 0, out);
  }
  return out;
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_NAME.test(file.name);
}

function readFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

/** readEntries 单次最多 100 条，必须循环读到空数组为止。 */
function readAllDirEntries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const reader = dir.createReader();
    const all: FileSystemEntry[] = [];
    const next = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(all);
          return;
        }
        all.push(...batch);
        next();
      }, reject);
    };
    next();
  });
}

/**
 * depth 0 是拖入的顶层目录本身，它的名字不计入相对路径，
 * 这样拼接结果默认文件名只取图片名，不会带上多余的目录前缀。
 */
async function walk(
  entry: FileSystemEntry,
  prefix: string,
  depth: number,
  out: DroppedImage[],
): Promise<void> {
  if (entry.isFile) {
    const file = await readFile(entry as FileSystemFileEntry);
    if (isImageFile(file)) out.push({ file, relativePath: `${prefix}${file.name}` });
    return;
  }
  if (entry.isDirectory) {
    const children = await readAllDirEntries(entry as FileSystemDirectoryEntry);
    const nextPrefix = depth === 0 ? prefix : `${prefix}${entry.name}/`;
    for (const child of children) {
      await walk(child, nextPrefix, depth + 1, out);
    }
  }
}
