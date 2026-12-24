/**
 * 终端尺寸测量与 PTY 同步控制器(单一出口)。
 *
 * 根治两类缺陷:
 * 1. 容器瞬态偏窄 / 隐藏(`display: none`)/ 字体度量未稳时,FitAddon 默认
 *    `Math.max(2, ...)` 会把终端和远端 PTY 缩到 2–6 列,导致 bash/readline
 *    把提示符折成多行并残留在滚屏里;
 * 2. `openTerminal` 先按 80×24 启动而 `ResizeObserver` 防抖回调因
 *    `terminalId` 尚未就绪被丢弃,完成后又不补发 resize,导致远端 PTY 尺寸错位。
 */
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";

/** 终端列/行尺寸。 */
export interface TerminalSize {
  /** 列数。 */
  cols: number;
  /** 行数。 */
  rows: number;
}

/** 终端尺寸上限(与后端 `MAX_DIMENSION` 对齐)。 */
export const MAX_TERMINAL_DIMENSION = 1000;
/** 避免容器瞬态收缩/隐藏时误把 PTY 缩到几列的最小合法列数。 */
export const MIN_VALID_COLS = 10;
/** 避免容器瞬态收缩/隐藏时误把 PTY 缩到 1 行的最小合法行数。 */
export const MIN_VALID_ROWS = 4;
/** 容器尚不可测量时的回退列数。 */
export const DEFAULT_COLS = 80;
/** 容器尚不可测量时的回退行数。 */
export const DEFAULT_ROWS = 24;
/** ResizeObserver 防抖间隔(ms)。 */
export const RESIZE_DEBOUNCE_MS = 120;

/** 控制器依赖的最小 xterm 接口(便于单测注入 stub)。 */
export type ResizableTerminalLike = Pick<Terminal, "cols" | "rows" | "resize">;

/** 控制器依赖的最小 FitAddon 接口(便于单测注入 stub)。 */
export type FitAddonLike = Pick<FitAddon, "proposeDimensions">;

/** 尺寸控制器构造参数。 */
export interface TerminalSizeControllerOptions {
  /** 终端宿主容器。 */
  host: HTMLElement;
  /** xterm 实例(或其最小接口)。 */
  terminal: ResizableTerminalLike;
  /** FitAddon 实例(或其最小接口)。 */
  fit: FitAddonLike;
  /**
   * 尺寸变更回调(仅在有效且与上次发送不同时触发)。
   * 返回 `false` 表示当前尚无可用通道未实际发出,控制器不会记录为 `lastSent`,
   * 以便通道就绪后的 `syncAfterOpen()` 补发。
   */
  onResize: (cols: number, rows: number) => boolean | void;
  /** 最小合法列数(默认 MIN_VALID_COLS)。 */
  minCols?: number;
  /** 最小合法行数(默认 MIN_VALID_ROWS)。 */
  minRows?: number;
  /** 防抖间隔毫秒(默认 RESIZE_DEBOUNCE_MS)。 */
  debounceMs?: number;
}

/**
 * 判断宿主容器当前是否处于可测量状态(已挂载且非零宽高/`display: none`)。
 *
 * @param host 宿主元素
 */
export function isHostMeasurable(host: HTMLElement | null): boolean {
  if (!host || !host.isConnected) return false;
  return host.clientWidth > 0 && host.clientHeight > 0;
}

/**
 * 校验并规整候选行列数:拦截 NaN、无穷大、零/负值与瞬态极小值,并夹取上限。
 *
 * @param dims FitAddon 给出的建议尺寸
 * @param minCols 最小合法列数
 * @param minRows 最小合法行数
 */
export function sanitizeTerminalSize(
  dims: Partial<TerminalSize> | null | undefined,
  minCols = MIN_VALID_COLS,
  minRows = MIN_VALID_ROWS,
): TerminalSize | null {
  if (!dims) return null;
  const cols = Math.floor(dims.cols ?? NaN);
  const rows = Math.floor(dims.rows ?? NaN);
  if (!Number.isFinite(cols) || !Number.isFinite(rows)) return null;
  if (cols < minCols || rows < minRows) return null;
  return {
    cols: Math.min(MAX_TERMINAL_DIMENSION, cols),
    rows: Math.min(MAX_TERMINAL_DIMENSION, rows),
  };
}

/**
 * 统一管理 xterm fit、尺寸去重与防抖同步到远端 PTY 的控制器。
 */
export class TerminalSizeController {
  private readonly host: HTMLElement;
  private readonly terminal: ResizableTerminalLike;
  private readonly fit: FitAddonLike;
  private readonly onResize: (cols: number, rows: number) => boolean | void;
  private readonly minCols: number;
  private readonly minRows: number;
  private readonly debounceMs: number;
  private lastSent: TerminalSize | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  /** 构造尺寸控制器。 */
  constructor(options: TerminalSizeControllerOptions) {
    this.host = options.host;
    this.terminal = options.terminal;
    this.fit = options.fit;
    this.onResize = options.onResize;
    this.minCols = options.minCols ?? MIN_VALID_COLS;
    this.minRows = options.minRows ?? MIN_VALID_ROWS;
    this.debounceMs = options.debounceMs ?? RESIZE_DEBOUNCE_MS;
  }

  /**
   * 测量容器并仅在尺寸合法时调整 xterm 自身网格;不会直接发后端。
   * 容器隐藏、尚未布局或算出瞬态极小值时返回 null 并保持当前网格不变。
   */
  measureAndFit(): TerminalSize | null {
    if (this.disposed || !isHostMeasurable(this.host)) return null;
    let proposed: TerminalSize | undefined;
    try {
      proposed = this.fit.proposeDimensions();
    } catch {
      return null;
    }
    const next = sanitizeTerminalSize(proposed, this.minCols, this.minRows);
    if (!next) return null;
    if (this.terminal.cols !== next.cols || this.terminal.rows !== next.rows) {
      this.terminal.resize(next.cols, next.rows);
    }
    return next;
  }

  /**
   * 解析开终端时应使用的初始尺寸:优先使用实测合法尺寸,否则回退 80×24。
   */
  resolveInitialSize(): TerminalSize {
    const fitted = this.measureAndFit();
    if (fitted) return fitted;
    const current = sanitizeTerminalSize(
      { cols: this.terminal.cols, rows: this.terminal.rows },
      this.minCols,
      this.minRows,
    );
    return current ?? { cols: DEFAULT_COLS, rows: DEFAULT_ROWS };
  }

  /** 记录 `openTerminal` 实际发送的初始尺寸,避免无意义重复 resize。 */
  markOpened(size: TerminalSize): void {
    this.lastSent = { cols: size.cols, rows: size.rows };
  }

  /**
   * 立即测量、调整 xterm 并仅在尺寸相对上次同步有变化时回调后端。
   *
   * @param force 设为 true 时忽略 `lastSent` 强制同步一次
   */
  syncNow(force = false): TerminalSize | null {
    const next = this.measureAndFit();
    if (!next) return null;
    const unchanged =
      this.lastSent !== null &&
      this.lastSent.cols === next.cols &&
      this.lastSent.rows === next.rows;
    if (!force && unchanged) return next;
    const sent = this.onResize(next.cols, next.rows);
    if (sent !== false) {
      this.lastSent = next;
    }
    return next;
  }

  /**
   * `openTerminal` 完成后补同步:若开通道期间容器尺寸变化过,立刻补发 resize。
   */
  syncAfterOpen(): TerminalSize | null {
    return this.syncNow(false);
  }

  /** 安排一次防抖尺寸同步(供 ResizeObserver 调用)。 */
  scheduleSync(): void {
    if (this.disposed) return;
    if (this.pendingTimer) clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null;
      this.syncNow(false);
    }, this.debounceMs);
  }

  /** 清空已同步尺寸快照(重连/重开 PTY 通道时调用)。 */
  reset(): void {
    this.lastSent = null;
  }

  /** 释放防抖定时器并停止后续回调。 */
  dispose(): void {
    this.disposed = true;
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }
}

/**
 * 等待宿主容器出现有效尺寸(最多等待 `maxFrames` 帧),供开 PTY 前首次对齐尺寸使用。
 *
 * @param host 宿主元素
 * @param isCancelled 取消判定(组件卸载/重连代际切换)
 * @param maxFrames 最多等待的动画帧数
 */
export function waitForMeasurableHost(
  host: HTMLElement,
  isCancelled: () => boolean,
  maxFrames = 6,
): Promise<boolean> {
  if (isHostMeasurable(host)) return Promise.resolve(true);
  if (typeof requestAnimationFrame === "undefined") {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let frames = 0;
    const step = () => {
      if (isCancelled()) {
        resolve(false);
        return;
      }
      if (isHostMeasurable(host)) {
        resolve(true);
        return;
      }
      frames += 1;
      if (frames >= maxFrames) {
        resolve(false);
        return;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}
