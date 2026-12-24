/**
 * TerminalView 生命周期回归测试:
 * 1. 会话断线时不销毁 xterm 实例(内容保留可复制);
 * 2. 切换编码不重建 xterm 或 PTY 通道;
 * 3. 远端 PTY 退出时展示恢复浮层,点击“重新打开”重开通道;
 * 4. 卸载后晚到的输出帧不再写入已 dispose 的终端。
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalClosedEvent } from "@/types";

const mockState = vi.hoisted(() => ({
  instances: [] as Array<{
    write: ReturnType<typeof vi.fn>;
    writeln: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    resize: ReturnType<typeof vi.fn>;
    paste: ReturnType<typeof vi.fn>;
  }>,
  openHandlers: [] as Array<(bytes: Uint8Array) => void>,
  openTerminal: vi.fn(),
  closeTerminal: vi.fn(),
  resizeTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  closedListener: null as ((event: TerminalClosedEvent) => void) | null,
  nextId: 0,
}));

vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

vi.mock("@xterm/xterm", () => {
  class MockTerminal {
    cols = 80;
    rows = 24;
    options: Record<string, unknown> = {};
    element: HTMLDivElement | null = null;
    textarea: HTMLTextAreaElement | null = null;
    unicode = { activeVersion: "6" };
    write = vi.fn();
    writeln = vi.fn();
    dispose = vi.fn();
    focus = vi.fn();
    resize = vi.fn((c: number, r: number) => {
      this.cols = c;
      this.rows = r;
    });
    paste = vi.fn();
    getSelection = vi.fn(() => "");
    onData = vi.fn(() => ({ dispose: vi.fn() }));
    onSelectionChange = vi.fn(() => ({ dispose: vi.fn() }));
    loadAddon = vi.fn();
    open(host: HTMLElement) {
      const el = document.createElement("div");
      const ta = document.createElement("textarea");
      el.appendChild(ta);
      host.appendChild(el);
      this.element = el;
      this.textarea = ta;
    }
    constructor() {
      mockState.instances.push({
        write: this.write,
        writeln: this.writeln,
        dispose: this.dispose,
        focus: this.focus,
        resize: this.resize,
        paste: this.paste,
      });
    }
  }
  return { Terminal: MockTerminal };
});

vi.mock("./base-addons", () => ({
  loadBaseAddons: () => ({
    fit: {
      proposeDimensions: () => ({ cols: 100, rows: 30 }),
      dispose: vi.fn(),
    },
    serialize: { dispose: vi.fn() },
  }),
}));

vi.mock("./webgl-addon", () => ({
  tryLoadWebglAddon: () => Promise.resolve(null),
}));

vi.mock("@/app/api", () => ({
  openTerminal: (...args: unknown[]) => mockState.openTerminal(...args),
  closeTerminal: (...args: unknown[]) => mockState.closeTerminal(...args),
  resizeTerminal: (...args: unknown[]) => mockState.resizeTerminal(...args),
  writeTerminal: (...args: unknown[]) => mockState.writeTerminal(...args),
  readClipboardText: vi.fn(() => Promise.resolve("")),
  writeClipboardText: vi.fn(() => Promise.resolve()),
  reconnectSession: vi.fn(),
}));

vi.mock("@/gateway", () => ({
  TERMINAL_EVENTS: { closed: "terminal-closed" },
  listenEvent: vi.fn(
    (event: string, handler: (payload: TerminalClosedEvent) => void) => {
      if (event === "terminal-closed") mockState.closedListener = handler;
      return Promise.resolve(() => {
        if (mockState.closedListener === handler) {
          mockState.closedListener = null;
        }
      });
    },
  ),
}));

import { TerminalView } from "./terminal-view";
import { useSessionsStore } from "@/stores/sessions";

class MockResizeObserver {
  observe = vi.fn();
  disconnect = vi.fn();
  unobserve = vi.fn();
}

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  vi.clearAllMocks();
  mockState.instances.length = 0;
  mockState.openHandlers.length = 0;
  mockState.closedListener = null;
  mockState.nextId = 0;
  vi.stubGlobal("ResizeObserver", MockResizeObserver);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    return setTimeout(() => cb(performance.now()), 0) as unknown as number;
  });
  mockState.openTerminal.mockImplementation(
    (_sessionId: string, _cols: number, _rows: number, onData: (b: Uint8Array) => void) => {
      mockState.openHandlers.push(onData);
      mockState.nextId += 1;
      return Promise.resolve({ terminalId: `term-${mockState.nextId}` });
    },
  );
  mockState.closeTerminal.mockResolvedValue(undefined);
  mockState.resizeTerminal.mockResolvedValue(undefined);
  mockState.writeTerminal.mockResolvedValue(undefined);
  useSessionsStore.setState({
    byId: {
      "s-1": {
        sessionId: "s-1",
        connId: "c-1",
        temporary: false,
        status: "online",
        serverInfo: null,
      },
    },
    onlineEpoch: { "s-1": 1 },
  });
});

async function flushAsync() {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) {
      await new Promise((r) => setTimeout(r, 0));
    }
  });
}

describe("TerminalView", () => {
  it("断线不销毁 xterm 实例,重连在同一实例上重开 PTY", async () => {
    render(<TerminalView sessionId="s-1" encoding="utf-8" />);
    await flushAsync();
    expect(mockState.instances).toHaveLength(1);
    expect(mockState.openTerminal).toHaveBeenCalledTimes(1);

    // 断线:显示保留内容提示,但绝不能 dispose xterm。
    act(() => {
      useSessionsStore.getState().upsert({
        sessionId: "s-1",
        connId: "c-1",
        temporary: false,
        status: "disconnected",
        serverInfo: null,
      });
    });
    await flushAsync();
    expect(screen.getByText("连接已断开")).toBeInTheDocument();
    expect(mockState.instances[0].dispose).not.toHaveBeenCalled();

    // 重连:仍复用同一 xterm 实例,只新开一条 PTY 并打印分隔线。
    act(() => {
      useSessionsStore.getState().upsert({
        sessionId: "s-1",
        connId: "c-1",
        temporary: false,
        status: "online",
        serverInfo: null,
      });
    });
    await flushAsync();
    expect(mockState.instances).toHaveLength(1);
    expect(mockState.openTerminal).toHaveBeenCalledTimes(2);
    expect(mockState.instances[0].writeln).toHaveBeenCalledWith(
      expect.stringContaining("已重新连接终端"),
    );
  });

  it("切换编码不销毁 xterm 也不重建 PTY", async () => {
    const { rerender } = render(
      <TerminalView sessionId="s-1" encoding="utf-8" />,
    );
    await flushAsync();
    expect(mockState.instances).toHaveLength(1);
    expect(mockState.openTerminal).toHaveBeenCalledTimes(1);

    rerender(<TerminalView sessionId="s-1" encoding="gbk" />);
    await flushAsync();
    expect(mockState.instances).toHaveLength(1);
    expect(mockState.instances[0].dispose).not.toHaveBeenCalled();
    expect(mockState.openTerminal).toHaveBeenCalledTimes(1);
  });

  it("远端 PTY 退出后提示并支持重新打开终端", async () => {
    render(<TerminalView sessionId="s-1" encoding="utf-8" />);
    await flushAsync();
    expect(mockState.openTerminal).toHaveBeenCalledTimes(1);

    act(() => {
      mockState.closedListener?.({
        terminalId: "term-1",
        sessionId: "s-1",
        reason: "remote_closed",
      });
    });
    expect(screen.getByText("终端已退出")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "重新打开" }));
    await flushAsync();
    expect(mockState.openTerminal).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("终端已退出")).not.toBeInTheDocument();
  });

  it("卸载后忽略晚到的输出字节", async () => {
    const { unmount } = render(
      <TerminalView sessionId="s-1" encoding="utf-8" />,
    );
    await flushAsync();
    const onData = mockState.openHandlers[0];
    const term = mockState.instances[0];
    unmount();

    onData(new TextEncoder().encode("late bytes"));
    expect(term.write).not.toHaveBeenCalled();
    expect(term.dispose).toHaveBeenCalledTimes(1);
  });
});
