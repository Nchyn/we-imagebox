import { planCompression, chooseSmaller, type CompressOutcome } from './compressPlan';
import { replaceExtension, stripSizeParam } from './filename';
import type { CompressRequest, CompressResponse } from '../../workers/compress.worker';

export interface PipelineOptions {
  targetBytes: number;
  convertPngToJpeg: boolean;
  /** 超过该体积时尺寸减半（0 表示关闭） */
  halveAboveBytes: number;
  /** 减半生效时强制压到该体积以内；缺省沿用 targetBytes */
  pasteLimitBytes?: number;
  /** 文件名中是否清除体积参数 */
  stripParams: boolean;
}

export interface PipelineResult {
  outcome: CompressOutcome | null;
  blob: Blob;
  blobBytes: number;
  outputName: string;
  skipped: boolean;
  reason?: string;
  action: 'skip' | 'convert' | 'compress' | 'keep-original';
}

interface PendingJob {
  request: CompressRequest;
  resolve: (result: CompressResponse) => void;
  reject: (error: Error) => void;
}

/**
 * 轻量 Worker 池：每个 Worker 串行处理一个任务，池大小由硬件并发决定。
 * 任何 Worker 崩溃时只影响当前任务，其余任务继续。
 */
export class CompressWorkerPool {
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly queue: PendingJob[] = [];
  private readonly pending = new Map<Worker, PendingJob>();

  constructor(size = Math.min(4, Math.max(2, navigator.hardwareConcurrency || 4))) {
    for (let i = 0; i < size; i += 1) {
      const worker = new Worker(new URL('../../workers/compress.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.addEventListener('message', (event: MessageEvent<CompressResponse>) => {
        const job = this.pending.get(worker);
        if (!job) return;
        this.pending.delete(worker);
        job.resolve(event.data);
        this.release(worker);
      });
      worker.addEventListener('error', (event) => {
        const job = this.pending.get(worker);
        if (job) {
          this.pending.delete(worker);
          job.reject(new Error(event.message || '压缩线程异常'));
        }
        this.release(worker);
      });
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  get size(): number {
    return this.workers.length;
  }

  get pendingCount(): number {
    return this.pending.size + this.queue.length;
  }

  run(request: CompressRequest): Promise<CompressResponse> {
    return new Promise<CompressResponse>((resolve, reject) => {
      const job: PendingJob = { request, resolve, reject };
      const worker = this.idle.pop();
      if (worker) this.dispatch(worker, job);
      else this.queue.push(job);
    });
  }

  private dispatch(worker: Worker, job: PendingJob): void {
    this.pending.set(worker, job);
    worker.postMessage(job.request);
  }

  private release(worker: Worker): void {
    const next = this.queue.shift();
    if (next) this.dispatch(worker, next);
    else this.idle.push(worker);
  }

  dispose(): void {
    for (const worker of this.workers) worker.terminate();
    this.workers.length = 0;
    this.idle.length = 0;
    this.queue.length = 0;
    this.pending.clear();
  }
}

export async function decodeToBitmap(file: Blob): Promise<ImageBitmap> {
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}

/**
 * 处理单张图片：判定 → 解码 → 送 Worker 压缩 → 比较体积 → 决定输出名。
 */
export async function processImage(
  pool: CompressWorkerPool,
  file: File,
  options: PipelineOptions,
): Promise<PipelineResult> {
  const plan = planCompression({
    fileName: file.name,
    bytes: file.size,
    targetBytes: options.targetBytes,
    convertPngToJpeg: options.convertPngToJpeg,
    halveAboveBytes: options.halveAboveBytes,
    pasteLimitBytes: options.pasteLimitBytes,
  });

  const outputBase = options.stripParams ? stripSizeParam(file.name) : file.name;

  if (plan.action === 'skip') {
    return {
      outcome: null,
      /**
       * 复制成独立的内存 Blob，而不是直接返回 File。
       * File 依附于磁盘上的原始路径，源文件被覆盖/删除后就不可读；
       * 剪贴板与留档都要在覆盖之后继续用它。
       */
      blob: await snapshot(file),
      blobBytes: file.size,
      outputName: file.name,
      skipped: true,
      reason: 'already-below-target',
      action: 'skip',
    };
  }

  const bitmap = await decodeToBitmap(file);
  const response = await pool.run({
    id: nextJobId(),
    bitmap,
    action: plan.action,
    // 减半模式下这里已被改写成贴入上限，worker 据此继续等比缩放
    targetBytes: plan.effectiveTargetBytes,
    mimeType: plan.mimeType,
    halveDimensions: plan.halveDimensions,
  });

  if (!response.ok) throw new Error(response.error);

  const outcome = chooseSmaller(file.size, {
    bytes: response.blob.size,
    mimeType: response.blob.type || plan.mimeType,
    width: response.width,
    height: response.height,
    quality: response.quality,
    scale: response.scale,
  });

  if (outcome.keptOriginal) {
    return {
      outcome,
      blob: await snapshot(file),
      blobBytes: file.size,
      outputName: file.name,
      skipped: false,
      reason: 'would-grow',
      action: 'keep-original',
    };
  }

  const extension = plan.extension;
  const outputName = replaceExtension(outputBase, extension);

  return {
    outcome,
    blob: response.blob,
    blobBytes: response.blob.size,
    outputName,
    skipped: false,
    action: plan.action,
  };
}

let jobCounter = 0;
function nextJobId(): number {
  jobCounter += 1;
  return jobCounter;
}

/**
 * 把 File 复制成不依附磁盘路径的 Blob。
 *
 * File 只是磁盘文件的一个句柄：源文件被覆盖、移动或删除后，
 * 再读就会抛「The requested file could not be read」。
 * 需要跨覆盖操作继续使用的场景（剪贴板、缓存留档）必须拿独立副本。
 */
async function snapshot(file: File): Promise<Blob> {
  const buffer = await file.arrayBuffer();
  return new Blob([buffer], { type: file.type });
}
