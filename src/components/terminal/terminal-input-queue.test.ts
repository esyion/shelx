/**
 * 终端输入串行队列单元测试:分块、FIFO 保序、代际隔离与错误容错。
 */
import { describe, expect, it, vi } from "vitest";
import { chunkBytes, TerminalInputQueue } from "./terminal-input-queue";

describe("chunkBytes", () => {
  it("空数组返回空列表,超长数组按上限切块", () => {
    expect(chunkBytes(new Uint8Array())).toEqual([]);
    const data = new Uint8Array([1, 2, 3, 4, 5]);
    const chunks = chunkBytes(data, 2);
    expect(chunks.map((c) => Array.from(c))).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe("TerminalInputQueue", () => {
  it("严格 FIFO 串行发送", async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const queue = new TerminalInputQueue({
      send: async (_id, chunk) => {
        const text = new TextDecoder().decode(chunk);
        order.push(`start:${text}`);
        if (text === "a") {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        order.push(`end:${text}`);
      },
    });

    queue.setTarget("t1");
    queue.enqueue(new TextEncoder().encode("a"));
    queue.enqueue(new TextEncoder().encode("b"));
    await Promise.resolve();
    expect(order).toEqual(["start:a"]);

    releaseFirst();
    await queue.flush();
    expect(order).toEqual(["start:a", "end:a", "start:b", "end:b"]);
  });

  it("切换目标或清空后丢弃旧代际未发送块", async () => {
    const sent: Array<[string, string]> = [];
    let releaseFirst!: () => void;
    const queue = new TerminalInputQueue({
      send: async (id, chunk) => {
        const text = new TextDecoder().decode(chunk);
        sent.push([id, text]);
        if (text === "1") {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
      },
    });

    queue.setTarget("t1");
    queue.enqueue(new TextEncoder().encode("1"));
    queue.enqueue(new TextEncoder().encode("2"));
    await Promise.resolve();
    queue.setTarget("t2");
    queue.enqueue(new TextEncoder().encode("3"));

    releaseFirst();
    await queue.flush();
    expect(sent).toEqual([
      ["t1", "1"],
      ["t2", "3"],
    ]);
  });

  it("单块发送失败经 onError 报告,不阻断后续输入", async () => {
    const onError = vi.fn();
    const sent: string[] = [];
    const queue = new TerminalInputQueue({
      send: async (_id, chunk) => {
        const text = new TextDecoder().decode(chunk);
        if (text === "bad") throw new Error("boom");
        sent.push(text);
      },
      onError,
    });

    queue.setTarget("t1");
    queue.enqueue(new TextEncoder().encode("bad"));
    queue.enqueue(new TextEncoder().encode("ok"));
    await queue.flush();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(["ok"]);
  });
});
