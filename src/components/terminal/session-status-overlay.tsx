/**
 * 终端会话状态浮层(F7,PRD §6.3):连接中 / 已断开 / 远端 shell 已退出
 * 常驻在终端顶部。
 *
 * 断开或 shell 退出时终端实例保持挂载,历史内容保留可继续复制,并提供
 * 明确的一键恢复入口(AGENTS.md §4.1.1:不允许死状态)。
 */
"use client";

import { RotateCwIcon, TerminalIcon, UnplugIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { reconnectSession } from "@/app/api";
import { useSessionsStore } from "@/stores/sessions";
import type { SessionStatus } from "@/types";

/** 状态浮层属性。 */
export interface SessionStatusOverlayProps {
  /** 会话 ID(重新连接使用)。 */
  sessionId: string;
  /** 当前会话状态。 */
  status: SessionStatus | undefined;
  /** SSH 仍在线但远端 PTY 已主动退出。 */
  ptyExited?: boolean;
  /** 重新打开 PTY 回调(仅 ptyExited 时使用)。 */
  onReopenTerminal?: () => void;
}

/** 会话状态浮层:在线且 PTY 正常时不渲染。 */
export function SessionStatusOverlay({
  sessionId,
  status,
  ptyExited = false,
  onReopenTerminal,
}: SessionStatusOverlayProps) {
  if (status === "online" && !ptyExited) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-3 z-10 flex justify-center">
      <div className="pointer-events-auto flex animate-in fade-in slide-in-from-top-2 items-center gap-2 rounded-full border border-border/60 bg-background/80 py-1 pl-1.5 pr-1.5 shadow-lg shadow-black/5 backdrop-blur-md">
        {status === "connecting" ? (
          <>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
              <Spinner className="size-3 text-muted-foreground" />
            </span>
            <span className="pr-1.5 text-xs text-muted-foreground">
              连接中…
            </span>
          </>
        ) : status === "online" && ptyExited ? (
          <>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
              <TerminalIcon className="size-3 text-muted-foreground" />
            </span>
            <span className="whitespace-nowrap text-xs">
              <span className="font-medium">终端已退出</span>
              <span className="text-muted-foreground"> · 内容保留可复制</span>
            </span>
            {onReopenTerminal && (
              <Button
                size="xs"
                className="ml-0.5 rounded-full"
                onClick={onReopenTerminal}
              >
                <RotateCwIcon data-icon="inline-start" />
                重新打开
              </Button>
            )}
          </>
        ) : (
          <>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-destructive/10">
              <UnplugIcon className="size-3 text-destructive" />
            </span>
            <span className="whitespace-nowrap text-xs">
              <span className="font-medium">连接已断开</span>
              <span className="text-muted-foreground"> · 内容保留可复制</span>
            </span>
            <Button
              size="xs"
              className="ml-0.5 rounded-full"
              onClick={() => void reconnectAndSync(sessionId)}
            >
              <RotateCwIcon data-icon="inline-start" />
              重新连接
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** 重连会话并把最新状态同步回 store;失败时 toast 告知,不影响已保留的终端内容。 */
async function reconnectAndSync(sessionId: string): Promise<void> {
  try {
    useSessionsStore.getState().upsert(await reconnectSession(sessionId));
  } catch (err) {
    const { useUiStore } = await import("@/stores/ui");
    useUiStore
      .getState()
      .toast(err instanceof Error ? err.message : "重连失败", "error");
  }
}
