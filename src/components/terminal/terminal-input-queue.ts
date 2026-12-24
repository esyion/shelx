/**
 * 终端输入串行队列与大粘贴分块发送器。
 *
 * 解决两个缺陷:
 * 1. `writeTerminal` 此前是并发 fire-and-forget,高负载或快速输入时包序不可控;
 * 2. 大文本粘贴整包经 JSON 数字数组序列化传输,容易阻塞 WebView 或触发窗口限制。
 *
 * 队列按通道代际(`generation`)隔离:重连/重开通道后,旧代际残留的未发送块
 * 会自动丢弃,不会串写进新 shell。
 */

/** 单次写入后端的最大字节块大小(16 KiB)。 */
export const WRITE_CHUNK_BYTES = 16 * 1024;

/** 将字节数组按固定上限切块;空数组返回空列表。 */
export function chunkBytes(
  bytes: Uint8Array,
  chunkSize = WRITE_CHUNK_BYTES,
): Uint8Array[] {
  if (bytes.length === 0) return [];
  const size = Math.max(1, Math.floor(chunkSize));
  if (bytes.length <= size) return [bytes];
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.length; offset += size) {
    chunks.push(bytes.subarray(offset, offset + size));
  }
  return chunks;
}

/** 输入队列构造参数。 */
export interface TerminalInputQueueOptions {
  /** 实际发送单个字节块的异步函数。 */
  send: (terminalId: string, chunk: Uint8Array) => Promise<void>;
  /** 单块发送失败回调(用于日志与错误提示,不抛出 unhandledRejection)。 */
  onError?: (err: unknown, terminalId: string) => void;
  /** 分块字节上限(默认 WRITE_CHUNK_BYTES)。 */
  chunkSize?: number;
}

/** 串行 FIFO 的终端输入队列。 */
export class TerminalInputQueue {
  private readonly send: (terminalId: string, chunk: Uint8Array) => Promise<void>;
  private readonly onError?: (err: unknown, terminalId: string) => void;
  private readonly chunkSize: number;
  private terminalId: string | null = null;
  private generation = 0;
  private tail: Promise<void> = Promise.resolve();

  /** 构造输入队列。 */
  constructor(options: TerminalInputQueueOptions) {
    this.send = options.send;
    this.onError = options.onError;
    this.chunkSize = options.chunkSize ?? WRITE_CHUNK_BYTES;
  }

  /**
   * 更新当前目标终端句柄;传 null 表示断开/暂停发送并推进代际丢弃旧待发块。
   */
  setTarget(terminalId: string | null): void {
    if (this.terminalId === terminalId) return;
    this.terminalId = terminalId;
    this.generation += 1;
  }

  /**
   * 入队一段原始字节,按 chunkSize 切块并严格串行发送。
   * 未绑定终端句柄或字节为空时忽略。
   */
  enqueue(bytes: Uint8Array): void {
    const targetId = this.terminalId;
    if (!targetId || bytes.length === 0) return;
    const expectedGen = this.generation;
    const chunks = chunkBytes(bytes, this.chunkSize);
    for (const chunk of chunks) {
      this.tail = this.tail.then(async () => {
        if (this.generation !== expectedGen || this.terminalId !== targetId) {
          return;
        }
        try {
          await this.send(targetId, chunk);
        } catch (err) {
          this.onError?.(err, targetId);
        }
      });
    }
  }

  /** 等待当前队列排空(主要用于测试)。 */
  flush(): Promise<void> {
    return this.tail;
  }

  /** 清空目标并作废后续待发块。 */
  clear(): void {
    this.setTarget(null);
  }
}
