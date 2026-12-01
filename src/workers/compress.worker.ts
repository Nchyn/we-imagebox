/// <reference lib="webworker" />
/**
 * 压缩 Worker：接收 ImageBitmap，做质量 / 缩放二分搜索，返回编码后的 Blob。
 * 使用 OffscreenCanvas，全程离开主线程。
 */

import {
  guessInitialQuality,
  isUndershoot,
  searchHigherQuality,
  searchLargestUnderTarget,
  searchPngScale,
  scaledSize,
} from '../core/image/qualitySearch';
import type { CompressAction } from '../core/image/compressPlan';

export interface CompressRequest {
  id: number;
  bitmap: ImageBitmap;
  action: CompressAction;
  targetBytes: number;
  mimeType: 'image/jpeg' | 'image/webp' | 'image/png';
  halveDimensions: boolean;
}

export interface CompressSuccess {
  id: number;
  ok: true;
  blob: Blob;
  width: number;
  height: number;
  quality: number | null;
  scale: number;
}

export interface CompressFailure {
  id: number;
  ok: false;
  error: string;
}

export type CompressResponse = CompressSuccess | CompressFailure;

async function encode(
  canvas: OffscreenCanvas,
  mimeType: string,
  quality: number,
): Promise<Blob> {
  const blob = await canvas.convertToBlob(
    mimeType === 'image/png' ? { type: mimeType } : { type: mimeType, quality },
  );
  return blob;
}

function drawTo(
  bitmap: ImageBitmap,
  width: number,
  height: number,
): OffscreenCanvas {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 OffscreenCanvas 2D 上下文');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  return canvas;
}

async function compress(request: CompressRequest): Promise<CompressSuccess> {
  const { bitmap, targetBytes, mimeType, halveDimensions } = request;

  let width = bitmap.width;
  let height = bitmap.height;
  if (halveDimensions) {
    width = Math.max(1, Math.round(width / 2));
    height = Math.max(1, Math.round(height / 2));
  }

  if (mimeType === 'image/png') {
    let scale = 1;
    let canvas = drawTo(bitmap, width, height);
    let blob = await encode(canvas, mimeType, 1);

    if (blob.size > targetBytes) {
      const result = await searchPngScale(targetBytes, async (candidateScale) => {
        const size = scaledSize(width, height, candidateScale);
        const probe = drawTo(bitmap, size.width, size.height);
        const probeBlob = await encode(probe, mimeType, 1);
        return probeBlob.size;
      });
      scale = result.value;
      if (scale < 1) {
        const size = scaledSize(width, height, scale);
        canvas = drawTo(bitmap, size.width, size.height);
        blob = await encode(canvas, mimeType, 1);
        width = size.width;
        height = size.height;
      }
    }
    return { id: request.id, ok: true, blob, width, height, quality: null, scale };
  }

  const initial = guessInitialQuality(width * height, targetBytes);
  let quality = initial;
  let canvas = drawTo(bitmap, width, height);
  let blob = await encode(canvas, mimeType, quality);

  if (blob.size > targetBytes) {
    const result = await searchLargestUnderTarget(
      { targetBytes, min: 0.1, max: initial, maxIterations: 10, tolerance: 0.05 },
      async (candidateQuality) => {
        const probeBlob = await encode(canvas, mimeType, candidateQuality);
        return probeBlob.size;
      },
    );
    quality = result.value;
    blob = await encode(canvas, mimeType, quality);
  } else if (isUndershoot(blob.size, targetBytes)) {
    /*
     * 起始质量就达标，但离目标还很远 —— 说明这张图比估算的更好压。
     * 原逻辑到这里就收工，实测有图只用到目标体积的 31%（900KB 目标压出 279KB）。
     * 这里往回补探，把预算用掉：先试 1.0，超了再在 [初始, 1.0] 之间二分。
     */
    const boosted = await searchHigherQuality(targetBytes, quality, async (candidateQuality) => {
      const probeBlob = await encode(canvas, mimeType, candidateQuality);
      return probeBlob.size;
    });
    if (boosted.value > quality) {
      quality = boosted.value;
      blob = await encode(canvas, mimeType, quality);
    }
  }

  return { id: request.id, ok: true, blob, width, height, quality, scale: 1 };
}

self.addEventListener('message', (event: MessageEvent<CompressRequest>) => {
  const request = event.data;
  compress(request)
    .then((result) => {
      (self as unknown as Worker).postMessage(result);
    })
    .catch((error: unknown) => {
      const failure: CompressFailure = {
        id: request.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
      (self as unknown as Worker).postMessage(failure);
    })
    .finally(() => {
      request.bitmap.close();
    });
});
