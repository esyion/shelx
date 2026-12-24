/**
 * 终端设置热更新 hook(PRD §6.7):订阅设置 store,把配色方案、字体、
 * 字号、行距、光标样式与回滚行数即时应用到已开终端,不重建 pty 通道;
 * 字体度量变化后经 `TerminalSizeController` 单一出口重排并同步 pty 行列。
 */
"use client";

import { useEffect, type RefObject } from "react";
import type { Terminal } from "@xterm/xterm";
import { resolveTerminalTheme } from "@/lib/terminal-schemes";
import { useSettingsStore } from "@/stores/settings";
import type { TerminalSizeController } from "./terminal-size";

/** hook 属性:宿主组件持有的终端实例与尺寸控制器引用。 */
export interface TerminalSettingsHotApplyProps {
  /** xterm 实例引用。 */
  terminalRef: RefObject<Terminal | null>;
  /** 尺寸控制器引用(度量变化后统一重排与同步 pty)。 */
  sizeControllerRef: RefObject<TerminalSizeController | null>;
}

/** 订阅终端设置并热应用到已开终端。 */
export function useTerminalSettingsHotApply({
  terminalRef,
  sizeControllerRef,
}: TerminalSettingsHotApplyProps): void {
  const colorScheme = useSettingsStore(
    (s) => s.settings?.terminal.colorScheme ?? "github_light",
  );
  const terminalPrefs = useSettingsStore((s) => s.settings?.terminal);

  // 配色方案变化:仅热更新主题,不重建 pty 通道(WebGL 下同样生效)。
  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.theme = resolveTerminalTheme(colorScheme);
  }, [colorScheme, terminalRef]);

  // 字体/字号/行距/光标/回滚变化:热更新已开终端;度量变化后经尺寸控制器
  // 统一重排并去重同步(容器隐藏时安全跳过,重新可见时由 ResizeObserver 补齐)。
  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal || !terminalPrefs) return;
    let metricsChanged = false;
    if (terminal.options.fontFamily !== terminalPrefs.fontFamily) {
      terminal.options.fontFamily = terminalPrefs.fontFamily;
      metricsChanged = true;
    }
    if (terminal.options.fontSize !== terminalPrefs.fontSize) {
      terminal.options.fontSize = terminalPrefs.fontSize;
      metricsChanged = true;
    }
    if (terminal.options.lineHeight !== terminalPrefs.lineHeight) {
      terminal.options.lineHeight = terminalPrefs.lineHeight;
      metricsChanged = true;
    }
    if (terminal.options.cursorStyle !== terminalPrefs.cursorStyle) {
      terminal.options.cursorStyle = terminalPrefs.cursorStyle;
    }
    if (terminal.options.scrollback !== terminalPrefs.scrollback) {
      terminal.options.scrollback = terminalPrefs.scrollback;
    }
    if (!metricsChanged) return;
    sizeControllerRef.current?.syncNow(false);
  }, [terminalPrefs, terminalRef, sizeControllerRef]);
}
