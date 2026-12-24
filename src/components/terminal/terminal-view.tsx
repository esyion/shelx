/**
 * xterm.js 6.0.0 终端宿主组件(F7,PRD §6.3)。
 *
 * 架构边界:
 * 1. **xterm 实例生命周期**与**PTY 通道生命周期**彻底解耦:
 *    - 断线时不销毁终端,滚屏内容完整保留供回看与复制;
 *    - 切换编码(`utf-8` ↔ `gbk`)仅重置解码器,不重建终端或 PTY;
 *    - 会话重连(`onlineEpoch` 变化)或远端 shell 退出后点“重新打开”时,
 *      在同一终端实例内重开 PTY 通道并写入分隔线。
 * 2. **尺寸单一出口**(`TerminalSizeController`):
 *    - 先等待容器可测量并算出合法尺寸再 `openTerminal`;
 *    - 拦截隐藏态/`0px`/瞬态极小值(杜绝 2–6 列错位换行);
 *    - `openTerminal` 完成后补同步一次,消除首屏尺寸竞态。
 * 3. **输入串行分块**(`TerminalInputQueue`):
 *    - 保证输入严格 FIFO,大粘贴自动按 16 KiB 分块,右键粘贴走
 *      `terminal.paste()` 自动兼容 bracketed paste 模式。
 */
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { loadBaseAddons } from "./base-addons";
import { attachImeGuard, shouldAttachImeGuard } from "./ime-guard";
import { useTerminalSettingsHotApply } from "./use-terminal-settings";
import { tryLoadWebglAddon } from "./webgl-addon";
import {
  TerminalSizeController,
  waitForMeasurableHost,
} from "./terminal-size";
import { TerminalInputQueue } from "./terminal-input-queue";
import {
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  scheduleFontSizePersist,
} from "./font-size-sync";
import { SessionStatusOverlay } from "./session-status-overlay";
import { resolveTerminalTheme } from "@/lib/terminal-schemes";
import { encodeInput, initGbkEncoder, StreamDecoder } from "@/lib/codec";
import {
  closeTerminal,
  openTerminal,
  readClipboardText,
  resizeTerminal,
  writeClipboardText,
  writeTerminal,
} from "@/app/api";
import { listenEvent, TERMINAL_EVENTS } from "@/gateway";
import { useSessionsStore } from "@/stores/sessions";
import { useSettingsStore } from "@/stores/settings";
import type { TerminalClosedEvent } from "@/types";

/** 终端视图属性。 */
export interface TerminalViewProps {
  /** 会话 ID。 */
  sessionId: string;
  /** 连接编码。 */
  encoding: "utf-8" | "gbk";
}

/** xterm 宿主组件:每实例对应一个标签页的终端缓冲区,按需绑定 PTY 通道。 */
export function TerminalView({ sessionId, encoding }: TerminalViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const sizeControllerRef = useRef<TerminalSizeController | null>(null);
  const inputQueueRef = useRef<TerminalInputQueue | null>(null);
  const decoderRef = useRef<StreamDecoder>(new StreamDecoder(encoding));
  const encodingRef = useRef<"utf-8" | "gbk">(encoding);
  const terminalIdRef = useRef<string | null>(null);
  const hasOpenedOnceRef = useRef(false);
  const [terminalReady, setTerminalReady] = useState(false);
  const [ptyExited, setPtyExited] = useState(false);
  const [reopenEpoch, setReopenEpoch] = useState(0);

  const onlineEpoch = useSessionsStore((s) => s.onlineEpoch[sessionId] ?? 0);
  const status = useSessionsStore((s) => s.byId[sessionId]?.status);
  const isOnline = status === "online";

  useTerminalSettingsHotApply({ terminalRef, sizeControllerRef });

  // 编码切换:只重置解码器状态与按需初始化 GBK 编码器,不清屏也不重建终端。
  useEffect(() => {
    encodingRef.current = encoding;
    decoderRef.current.reset(encoding);
    if (encoding === "gbk") {
      void initGbkEncoder();
    }
  }, [encoding]);

  // 1) xterm 实例生命周期:只随 sessionId(或组件卸载)重建。
  //    断线/重连/改编码期间实例始终保留,滚屏历史可继续回看与复制。
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const prefs = useSettingsStore.getState().settings?.terminal;

    const terminal = new Terminal({
      fontFamily: prefs?.fontFamily ?? "Cascadia Mono, Consolas, monospace",
      fontSize: prefs?.fontSize ?? 13,
      lineHeight: prefs?.lineHeight ?? 1.2,
      cursorStyle: prefs?.cursorStyle ?? "bar",
      scrollback: prefs?.scrollback ?? 5000,
      theme: resolveTerminalTheme(prefs?.colorScheme),
      allowProposedApi: true,
    });
    terminalRef.current = terminal;
    const { fit } = loadBaseAddons(terminal);
    terminal.open(host);
    // 内边距加在 xterm 自建元素上:FitAddon 会减去该元素的 padding,
    // 主题底色铺满整个 padding box,避免浅色外壳与暗色终端之间出现白边。
    terminal.element?.classList.add("h-full", "px-3", "py-2");

    let disposed = false;

    // WKWebView 专用 IME 守卫(xtermjs/xterm.js#5887);Windows/Linux 不拦截。
    const imeGuard = shouldAttachImeGuard() ? attachImeGuard(terminal) : null;

    // 尺寸控制器:统一管理测量、最小合理阈值校验、去重与防抖同步。
    const sizeController = new TerminalSizeController({
      host,
      terminal,
      fit,
      onResize: (cols, rows) => {
        const activeId = terminalIdRef.current;
        if (!activeId) return false;
        void resizeTerminal(activeId, cols, rows).catch((err) => {
          console.warn("[shelx] 终端缩放同步失败:", err);
        });
        return true;
      },
    });
    sizeControllerRef.current = sizeController;

    // 输入串行队列:保序 + 大粘贴分块 + 代际隔离。
    const inputQueue = new TerminalInputQueue({
      send: (activeId, chunk) => writeTerminal(activeId, chunk),
      onError: (err) => {
        console.warn("[shelx] 终端输入写入失败:", err);
      },
    });
    inputQueueRef.current = inputQueue;

    // WebGL 渲染器(带异步释放守卫与上下文丢失回退 DOM)。
    let webglAddon: { dispose: () => void } | null = null;
    void tryLoadWebglAddon(terminal, {
      isDisposed: () => disposed,
      onContextLoss: () => {
        webglAddon = null;
      },
    }).then((addon) => {
      if (!disposed && addon) {
        webglAddon = addon;
      } else if (disposed && addon) {
        try {
          addon.dispose();
        } catch {
          // 已销毁实例的 addon 释放异常忽略。
        }
      }
    });

    // 字体异步加载完成后补测一次字宽,修正首屏可能的度量偏差。
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!disposed) sizeController.syncNow(false);
      });
    }

    // 首次测量(若容器尚未完成布局,ResizeObserver 会接管)。
    sizeController.measureAndFit();

    const dataDisposable = terminal.onData((text) => {
      inputQueue.enqueue(encodeInput(text, encodingRef.current));
    });

    // 选中即复制(PRD §6.3);开关实时读取设置。
    const selectionDisposable = terminal.onSelectionChange(() => {
      if (!(useSettingsStore.getState().settings?.terminal.copyOnSelect ?? true))
        return;
      const selection = terminal.getSelection();
      if (!selection) return;
      void writeClipboardText(selection).catch((err) => {
        console.warn("[shelx] 选中复制写入剪贴板失败:", err);
      });
    });

    // 尺寸监听:统一交由尺寸控制器防抖 + 合法性过滤 + 去重。
    const resizeObserver = new ResizeObserver(() => {
      sizeController.scheduleSync();
    });
    resizeObserver.observe(host);

    // Ctrl+滚轮缩放:对齐后端 8–32 区间,走尺寸控制器同步 PTY。
    const wheelHandler = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const current = terminal.options.fontSize ?? 13;
      const next = Math.min(
        FONT_SIZE_MAX,
        Math.max(FONT_SIZE_MIN, current + (event.deltaY < 0 ? 1 : -1)),
      );
      terminal.options.fontSize = next;
      sizeController.syncNow(false);
      scheduleFontSizePersist(next, (fallback) => {
        terminal.options.fontSize = fallback;
        sizeController.syncNow(false);
      });
    };
    host.addEventListener("wheel", wheelHandler, {
      passive: false,
      capture: true,
    });

    // 右键粘贴:走 xterm 6 内置 `terminal.paste()`,自动适配 bracketed paste 与换行。
    const contextMenuHandler = (event: MouseEvent) => {
      if (
        !(useSettingsStore.getState().settings?.terminal.rightClickPaste ?? true)
      )
        return;
      event.preventDefault();
      void readClipboardText()
        .then((text) => {
          if (!disposed && text && terminalIdRef.current) {
            terminal.paste(text);
          }
        })
        .catch((err) => {
          console.warn("[shelx] 右键粘贴读取剪贴板失败:", err);
        });
    };
    host.addEventListener("contextmenu", contextMenuHandler);

    hasOpenedOnceRef.current = false;
    setTerminalReady(true);

    return () => {
      disposed = true;
      setTerminalReady(false);
      sizeController.dispose();
      sizeControllerRef.current = null;
      inputQueue.clear();
      inputQueueRef.current = null;
      resizeObserver.disconnect();
      host.removeEventListener("wheel", wheelHandler, {
        capture: true,
      } as EventListenerOptions);
      host.removeEventListener("contextmenu", contextMenuHandler);
      dataDisposable.dispose();
      selectionDisposable.dispose();
      imeGuard?.dispose();
      try {
        webglAddon?.dispose();
      } catch {
        // 忽略二次 dispose 异常。
      }
      webglAddon = null;
      terminalRef.current = null;
      try {
        fit.dispose();
      } catch {
        // 同上。
      }
      terminal.dispose();
    };
  }, [sessionId]);

  // 2) PTY 通道生命周期:仅在会话在线时打开,断线/重连/重开只替换通道,不动 xterm 实例。
  useEffect(() => {
    const terminal = terminalRef.current;
    const host = hostRef.current;
    const sizeController = sizeControllerRef.current;
    const inputQueue = inputQueueRef.current;
    if (!terminalReady || !terminal || !host || !sizeController || !inputQueue) {
      return;
    }
    if (!isOnline) {
      inputQueue.setTarget(null);
      return;
    }

    let active = true;
    let openedId: string | null = null;
    let unlistenClosed: (() => void) | undefined;

    setPtyExited(false);
    sizeController.reset();

    // 订阅远端 PTY 关闭事件(例如用户输入 exit),避免停留在僵尸终端。
    void listenEvent<TerminalClosedEvent>(TERMINAL_EVENTS.closed, (event) => {
      if (!active) return;
      if (event.terminalId !== openedId) return;
      terminalIdRef.current = null;
      inputQueue.setTarget(null);
      if (event.reason === "remote_closed") {
        setPtyExited(true);
      }
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenClosed = fn;
    });

    void (async () => {
      // 等待容器完成首次布局后再算真实尺寸打开 PTY,避免永远以 80×24 启动。
      await waitForMeasurableHost(host, () => !active);
      if (!active) return;
      const initial = sizeController.resolveInitialSize();
      sizeController.markOpened(initial);

      if (hasOpenedOnceRef.current) {
        terminal.writeln("\r\n\x1b[90m── 已重新连接终端 ──\x1b[0m");
      }

      try {
        const handle = await openTerminal(
          sessionId,
          initial.cols,
          initial.rows,
          (bytes) => {
            if (!active) return;
            terminal.write(decoderRef.current.decode(bytes));
          },
        );
        if (!active) {
          void closeTerminal(handle.terminalId).catch((err) => {
            console.warn("[shelx] 关闭过期终端通道失败:", err);
          });
          return;
        }
        hasOpenedOnceRef.current = true;
        openedId = handle.terminalId;
        terminalIdRef.current = handle.terminalId;
        inputQueue.setTarget(handle.terminalId);
        // 补同步:若开通道期间容器尺寸已变化,立即把最新行列发给后端。
        sizeController.syncAfterOpen();
        terminal.focus();
      } catch (err) {
        if (!active) return;
        console.warn("[shelx] 终端通道打开失败:", err);
        terminal.writeln(
          `\r\n\x1b[31m终端通道打开失败:${String(err instanceof Error ? err.message : err)}\x1b[0m`,
        );
      }
    })();

    return () => {
      active = false;
      unlistenClosed?.();
      inputQueue.setTarget(null);
      const idToClose = openedId;
      openedId = null;
      if (terminalIdRef.current === idToClose) {
        terminalIdRef.current = null;
      }
      if (idToClose) {
        void closeTerminal(idToClose).catch((err) => {
          console.warn("[shelx] 关闭终端通道失败:", err);
        });
      }
    };
  }, [terminalReady, sessionId, isOnline, onlineEpoch, reopenEpoch]);

  const handleReopenTerminal = useCallback(() => {
    setReopenEpoch((n) => n + 1);
  }, []);

  return (
    <div className="relative h-full w-full bg-background">
      <div
        ref={hostRef}
        className="h-full w-full text-[13px] leading-[1.2]"
        aria-label="终端"
      />
      <SessionStatusOverlay
        sessionId={sessionId}
        status={status}
        ptyExited={ptyExited}
        onReopenTerminal={handleReopenTerminal}
      />
    </div>
  );
}
