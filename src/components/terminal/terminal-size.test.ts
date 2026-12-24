/**
 * 终端尺寸控制器单元测试:覆盖极窄瞬态/隐藏容器防护(6 列折行回归)、
 * 尺寸去重、open 后补同步与 `onResize` 返回 false 时不误记 lastSent。
 */
import { describe, expect, it, vi, afterEach } from "vitest";
import {
  DEFAULT_COLS,
  DEFAULT_ROWS,
  MAX_TERMINAL_DIMENSION,
  TerminalSizeController,
  sanitizeTerminalSize,
} from "./terminal-size";

/** 构造可自定义 clientWidth/clientHeight 的宿主元素。 */
function createHost(width: number, height: number): HTMLDivElement {
  const el = document.createElement("div");
  Object.defineProperty(el, "clientWidth", { get: () => width, configurable: true });
  Object.defineProperty(el, "clientHeight", { get: () => height, configurable: true });
  document.body.appendChild(el);
  return el;
}

/** 构造最小 xterm stub。 */
function createTerminalStub(cols = 80, rows = 24) {
  const resizes: Array<[number, number]> = [];
  return {
    cols,
    rows,
    resizes,
    resize(nextCols: number, nextRows: number) {
      this.cols = nextCols;
      this.rows = nextRows;
      resizes.push([nextCols, nextRows]);
    },
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("sanitizeTerminalSize", () => {
  it("拒绝极小瞬态尺寸(如 2×1 或 6×24),防止 PTY 被缩烂", () => {
    expect(sanitizeTerminalSize({ cols: 2, rows: 1 })).toBeNull();
    expect(sanitizeTerminalSize({ cols: 6, rows: 24 })).toBeNull();
    expect(sanitizeTerminalSize({ cols: 80, rows: 3 })).toBeNull();
    expect(sanitizeTerminalSize({ cols: NaN, rows: 24 })).toBeNull();
    expect(sanitizeTerminalSize(undefined)).toBeNull();
  });

  it("向下取整并夹取到后端上限", () => {
    expect(sanitizeTerminalSize({ cols: 120.8, rows: 40.9 })).toEqual({
      cols: 120,
      rows: 40,
    });
    expect(sanitizeTerminalSize({ cols: 2500, rows: 1500 })).toEqual({
      cols: MAX_TERMINAL_DIMENSION,
      rows: MAX_TERMINAL_DIMENSION,
    });
  });
});

describe("TerminalSizeController", () => {
  it("隐藏/0px 容器不调整 xterm 也不发 resize", () => {
    const host = createHost(0, 0);
    const terminal = createTerminalStub(80, 24);
    const onResize = vi.fn();
    const ctrl = new TerminalSizeController({
      host,
      terminal,
      fit: { proposeDimensions: () => ({ cols: 2, rows: 1 }) },
      onResize,
    });

    expect(ctrl.measureAndFit()).toBeNull();
    expect(ctrl.syncNow()).toBeNull();
    expect(terminal.resizes).toEqual([]);
    expect(onResize).not.toHaveBeenCalled();
    expect(ctrl.resolveInitialSize()).toEqual({
      cols: DEFAULT_COLS,
      rows: DEFAULT_ROWS,
    });
    ctrl.dispose();
  });

  it("可见但瞬态算出 6 列时跳过 resize,保留原尺寸", () => {
    const host = createHost(85, 600);
    const terminal = createTerminalStub(80, 24);
    const onResize = vi.fn();
    const ctrl = new TerminalSizeController({
      host,
      terminal,
      fit: { proposeDimensions: () => ({ cols: 6, rows: 30 }) },
      onResize,
    });

    expect(ctrl.syncNow()).toBeNull();
    expect(terminal.cols).toBe(80);
    expect(onResize).not.toHaveBeenCalled();
    ctrl.dispose();
  });

  it("相同尺寸去重,open 后尺寸变化立即补同步", () => {
    const host = createHost(1200, 700);
    const terminal = createTerminalStub(80, 24);
    let proposed = { cols: 120, rows: 36 };
    const onResize = vi.fn();
    const ctrl = new TerminalSizeController({
      host,
      terminal,
      fit: { proposeDimensions: () => proposed },
      onResize,
    });

    const initial = ctrl.resolveInitialSize();
    expect(initial).toEqual({ cols: 120, rows: 36 });
    ctrl.markOpened(initial);

    // 尺寸未变:不重复通知后端。
    ctrl.syncAfterOpen();
    expect(onResize).not.toHaveBeenCalled();

    // 开通道期间容器变宽:补同步一次。
    proposed = { cols: 140, rows: 42 };
    ctrl.syncAfterOpen();
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledWith(140, 42);
    ctrl.dispose();
  });

  it("onResize 返回 false 时不记录 lastSent,通道就绪后能补发", () => {
    const host = createHost(1200, 700);
    const terminal = createTerminalStub(80, 24);
    let ready = false;
    const sent: Array<[number, number]> = [];
    const ctrl = new TerminalSizeController({
      host,
      terminal,
      fit: { proposeDimensions: () => ({ cols: 132, rows: 38 }) },
      onResize: (cols, rows) => {
        if (!ready) return false;
        sent.push([cols, rows]);
        return true;
      },
    });

    ctrl.syncNow();
    expect(sent).toEqual([]);

    ready = true;
    ctrl.syncAfterOpen();
    expect(sent).toEqual([[132, 38]]);
    ctrl.dispose();
  });

  it("ResizeObserver 防抖合并连续变化", () => {
    vi.useFakeTimers();
    const host = createHost(1000, 600);
    const terminal = createTerminalStub(80, 24);
    let proposed = { cols: 100, rows: 30 };
    const onResize = vi.fn();
    const ctrl = new TerminalSizeController({
      host,
      terminal,
      fit: { proposeDimensions: () => proposed },
      onResize,
      debounceMs: 120,
    });

    ctrl.scheduleSync();
    proposed = { cols: 110, rows: 32 };
    ctrl.scheduleSync();
    proposed = { cols: 125, rows: 35 };
    ctrl.scheduleSync();

    vi.advanceTimersByTime(119);
    expect(onResize).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledWith(125, 35);
    ctrl.dispose();
  });
});
