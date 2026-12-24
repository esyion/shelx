/**
 * 对话抬头:作用域可见性 + 本轮状态 + 绑定会话选择。
 *
 * 作用域用一枚"可操作 N 台"的 Popover 触发键承载:键上是一眼要的数字,点开是
 * 具体哪几台(在线点亮,数值都来自后端 `resolve_agent_targets`,界面不复制一份
 * 取值,AGENTS.md §5)。"在线会话 N 个"的计数徽章不再单列 —— 绑定会话下拉本身
 * 就列出在线会话,计数属于重复。选择器按 AI Elements 的 Model Selector pattern 用
 * `DropdownMenu` + `DropdownMenuRadioGroup`。模型选择与审批档位不在这里 —— 它们
 * 跟着输入区(见 `model-selector.tsx` / `mode-selector.tsx`),上下文用量同理
 * (见 `context-usage.tsx`):在哪打字,就在哪选模型、定边界、看代价。
 */
"use client";

import { useMemo } from "react";
import { ChevronDown, Link2, Server } from "lucide-react";
import type { SessionInfo, TargetDto, ThreadSnapshotDto } from "@/types";
import { RUN_STATE_DISPLAY, TONE_BADGE, TONE_CLASS } from "@/lib/agent-events";
import { findConnectionName } from "@/lib/connection-tree";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { useAgentStore } from "@/stores/agent";
import { useConnectionsStore } from "@/stores/connections";
import { useSessionsStore } from "@/stores/sessions";
import { useTabsStore } from "@/stores/tabs";

/**
 * 解析在线会话的人类可读展示名与次要地址信息(禁止裸 sessionId 进界面,AGENTS.md §4.1.1)。
 * 优先级:后端目标清单连接名 → 连接树名称 → 已开标签标题(兼容快速连接)→ 主机名 → "临时会话"。
 */
function resolveSessionDisplay(
  session: SessionInfo,
  targets: TargetDto[],
  tree: ReturnType<typeof useConnectionsStore.getState>["tree"],
  tabs: ReturnType<typeof useTabsStore.getState>["tabs"],
): { label: string; detail: string | null } {
  const target = session.connId
    ? targets.find((item) => item.connId === session.connId)
    : undefined;
  const connName = target?.connName ?? findConnectionName(tree, session.connId);
  const tabTitle = tabs.find((tab) => tab.sessionId === session.sessionId)?.title;
  const hostname = session.serverInfo?.hostname || null;
  const label = connName || tabTitle || hostname || (session.temporary ? "临时会话" : "已连接会话");
  const candidateDetail = target?.host || hostname;
  const detail = candidateDetail && candidateDetail !== label ? candidateDetail : null;
  return { label, detail };
}

/**
 * 渲染对话抬头。
 *
 * @param threadId 当前线程 ID。
 * @param snapshot 线程快照(未加载完成时为 null)。
 * @param targets 后端解析出的可操作主机清单(点开作用域键展示)。
 * @param scopeError 主机清单解析失败原因(失败时触发键上直接说明)。
 */
export function ThreadHeader({
  threadId,
  snapshot,
  targets,
  scopeError,
}: {
  threadId: string;
  snapshot: ThreadSnapshotDto | null;
  targets: TargetDto[];
  scopeError: string | null;
}) {
  const patchThread = useAgentStore((state) => state.patchThread);
  const sessions = useSessionsStore((state) => state.byId);
  const tree = useConnectionsStore((state) => state.tree);
  const tabs = useTabsStore((state) => state.tabs);

  const running = snapshot?.running ?? [];
  const busy = running.length > 0;
  const onlineSessions = useMemo(
    () => Object.values(sessions).filter((session) => session.status === "online"),
    [sessions],
  );

  const activeRun = snapshot?.runs.find((run) => run.runId === running[0]);
  const state = activeRun ? RUN_STATE_DISPLAY[activeRun.state] : null;
  const stateBadge = state ? TONE_BADGE[state.tone] : null;
  const activeSession = onlineSessions.find(
    (session) => session.sessionId === snapshot?.thread.boundSessionId,
  );
  const activeDisplay = activeSession
    ? resolveSessionDisplay(activeSession, targets, tree, tabs)
    : null;

  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-1 border-b border-border/50 px-2.5 py-1 text-xs">
      {scopeError ? (
        <Badge variant="outline" title={scopeError}>
          {`服务器列表读取失败：${scopeError}`}
        </Badge>
      ) : (
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                className="rounded-md px-2 text-dock-muted hover:bg-dock-surface hover:text-foreground"
                title="它能操作哪些服务器"
              />
            }
          >
            <Server data-icon="inline-start" />
            {`可操作 ${targets.length} 台`}
            <ChevronDown data-icon="inline-end" />
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 gap-2">
            <p className="text-xs font-medium text-popover-foreground">
              不必先连上,它能看到全部已配置的服务器
            </p>
            <ItemGroup className="gap-1">
              {targets.map((target) => (
                <Item key={target.connId} size="xs">
                  <span
                    aria-label={target.online ? "在线" : "未连接"}
                    className={cn(
                      "size-1.5 shrink-0 rounded-full bg-current",
                      target.online ? TONE_CLASS.success : TONE_CLASS.neutral,
                    )}
                  />
                  <ItemContent>
                    <ItemTitle>{target.connName}</ItemTitle>
                    {target.host && <ItemDescription>{target.host}</ItemDescription>}
                  </ItemContent>
                </Item>
              ))}
              {targets.length === 0 && (
                <p className="px-2 py-1 text-xs text-muted-foreground">
                  还没有配置任何服务器。
                </p>
              )}
            </ItemGroup>
          </PopoverContent>
        </Popover>
      )}

      <Separator orientation="vertical" className="mx-0.5 h-3.5" />

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="xs"
              className="rounded-md px-2 text-dock-muted hover:bg-dock-surface hover:text-foreground"
              disabled={busy}
            />
          }
        >
          <Link2 data-icon="inline-start" />
          <span className="max-w-40 truncate">
            {activeDisplay ? `已绑定：${activeDisplay.label}` : "不绑定会话"}
          </span>
          <ChevronDown data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-56">
          <DropdownMenuGroup>
            <DropdownMenuRadioGroup
              value={snapshot?.thread.boundSessionId ?? ""}
              onValueChange={(value) => void patchThread(threadId, { boundSessionId: value || null })}
            >
              <DropdownMenuRadioItem value="" closeOnClick>
                不绑定会话
              </DropdownMenuRadioItem>
              {onlineSessions.map((session) => {
                const { label, detail } = resolveSessionDisplay(
                  session,
                  targets,
                  tree,
                  tabs,
                );
                return (
                  <DropdownMenuRadioItem
                    key={session.sessionId}
                    value={session.sessionId}
                    closeOnClick
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate">{label}</span>
                      {detail && (
                        <span className="truncate text-xs text-muted-foreground">
                          {detail}
                        </span>
                      )}
                    </span>
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {state && stateBadge && (
        <Badge
          variant={stateBadge.variant}
          className={cn("ml-auto", stateBadge.className)}
        >
          {state.label}
        </Badge>
      )}
    </div>
  );
}
