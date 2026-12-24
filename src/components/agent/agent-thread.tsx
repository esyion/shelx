/**
 * Agent 对话视图:按轮渲染的运行流、思维链与待批准。
 *
 * 覆盖 loading / 成功 / 空 / 失败 / 重试五态(AGENTS.md §6);待批准常驻可见,
 * 失败保留输入内容,不吞后端原文。滚动交给 shadcn `MessageScroller`(自动贴底 + 回到底部),
 * 空态示例做成可点的建议按钮。
 *
 * **一轮只有一条时间线**:轮次来自 `snapshot.runs`(提问 + 该轮已发布的事件日志),
 * 界面把日志交给与流式途中同一个归并器(`foldEvents` / `applyEvent`)还原成
 * 思考段 / 工具调用 / 回答段,按发生顺序交错排开(想 → 做 → 又想 → 再做…),
 * 思考与每次工具调用各占一行、默认折叠。回答因此天然排在过程之下,重开线程也看得到
 * 过程,不再需要判断"这一份回答由历史消息还是由流式缓冲呈现"(AGENTS.md §5 单点真源)。
 * 助手侧不套气泡、不带头像与"正在回答"抬头 —— 过程本身就是状态。
 */
"use client";

import { Fragment, useEffect, useState } from "react";
import { ArrowDown, ArrowUpRight, Sparkles } from "lucide-react";
import type { RunDto, TargetDto } from "@/types";
import { foldEvents } from "@/lib/agent-events";
import { chainSegments, type AgentSegment } from "@/lib/agent-chain";
import { resolveAgentTargets } from "@/app/api";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Marker, MarkerContent } from "@/components/ui/marker";
import { Message, MessageContent } from "@/components/ui/message";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller";
import { ServiceErrorText } from "@/components/service-error-text";
import { Skeleton } from "@/components/ui/skeleton";
import { useConnectionsStore } from "@/stores/connections";
import { useSettingsStore } from "@/stores/settings";
import { useAgentStore } from "@/stores/agent";
import { AgentAnswer } from "./answer";
import { ApprovalCard } from "./approval-card";
import { Reasoning } from "./reasoning";
import { ThreadComposer } from "./thread-composer";
import { ThreadHeader } from "./thread-header";
import { ToolStep } from "./tool-step";

/**
 * 空态的可点建议(Suggestion pattern:点一下就把这句话发出去)。
 * 带主机名的建议用真实连接名,点了就能跑通;一台机器都没有时退化为
 * 不点名的问题,由 Agent 如实回答当前能看到什么。
 *
 * @param exemplarName 示例主机显示名(优先取在线的一台),没有可用机器时为 null。
 */
function buildSuggestions(exemplarName: string | null): string[] {
  if (!exemplarName) {
    return [
      "你现在能看到哪些服务器",
      "把所有机器磁盘使用率超过 80% 的列出来",
      "每台机器现在负载怎么样",
    ];
  }
  return [
    `${exemplarName} 现在为什么这么慢`,
    "把所有机器磁盘使用率超过 80% 的列出来",
    `看看 ${exemplarName} 的 nginx 配置里 upstream 长什么样`,
  ];
}

/** 一屏里的一轮:用户的提问 + 这一轮的时间线。 */
type TurnView = {
  /** 该轮的运行记录。 */
  run: RunDto;
  /** 渲染段(思考 / 工具步 / 回答),顺序即发生顺序。 */
  segments: AgentSegment[];
  /** 这一段是否仍在流出(只有当前轮为真)。 */
  live: boolean;
};

/**
 * 单个线程的完整对话面板。
 *
 * @param threadId 线程 ID。
 */
export function AgentThread({ threadId }: { threadId: string }) {
  const openThread = useAgentStore((state) => state.openThread);
  const closeThread = useAgentStore((state) => state.closeThread);
  const snapshot = useAgentStore((state) => state.snapshots[threadId] ?? null);
  const stream = useAgentStore((state) => state.streams[threadId]);
  const send = useAgentStore((state) => state.send);
  const resume = useAgentStore((state) => state.resume);
  const error = useAgentStore((state) => state.error);
  const loadSettings = useSettingsStore((state) => state.load);
  const settings = useSettingsStore((state) => state.settings);
  const tree = useConnectionsStore((state) => state.tree);
  const [scope, setScope] = useState<{
    targets: TargetDto[];
    error: string | null;
  }>({
    targets: [],
    error: null,
  });

  /** 作用域口径与工具侧同源:由后端解析「全部已配置」。 */
  useEffect(() => {
    let active = true;
    resolveAgentTargets({ mode: "allConfigured" })
      .then((targets) => {
        if (active) setScope({ targets, error: null });
      })
      .catch((reason: unknown) => {
        if (active)
          setScope({
            targets: [],
            error:
              reason instanceof Error ? reason.message : "无法读取服务器列表",
          });
      });
    return () => {
      active = false;
    };
  }, [tree]);

  /** 审批档位候选来自设置契约,抬头需要它已加载。 */
  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    void openThread(threadId);
    return () => closeThread();
  }, [threadId, openThread, closeThread]);

  const running = snapshot?.running ?? [];
  const busy = running.length > 0;
  const lastKind = stream?.lastKind;
  /** 设置项 `agent.showReasoning`:关掉后不显示思考原文。 */
  const showReasoning = settings?.agent?.showReasoning ?? true;
  /** 仍在流出的那一轮:它的时间线是缓冲;其余轮次一律读该轮已发布的日志。 */
  const liveRunId = busy ? running[0] : undefined;
  /** 与后端 `check_budget` 同口径:整段对话累计 = 已结束各轮落库用量 + 进行中这一轮的实时用量。 */
  const usedTokens = (snapshot?.runs ?? []).reduce(
    (sum, run) =>
      sum +
      (run.runId === liveRunId
        ? (stream?.usage?.totalTokens ?? 0)
        : (run.usage?.totalTokens ?? 0)),
    0,
  );
  /** 用量条的分母:这个对话所用模型的窗口(后端模型目录带出)。 */
  const contextWindow = snapshot?.thread.contextWindow ?? null;
  const turns: TurnView[] = (snapshot?.runs ?? []).map((run) => ({
    run,
    segments: chainSegments(
      run.runId === liveRunId
        ? (stream?.parts ?? [])
        : foldEvents(run.timeline).parts,
    ),
    live: run.runId === liveRunId,
  }));
  /** 空态判据:一轮都没有,缓冲里也还没有回答。 */
  const hasAnswer = turns.some((turn) =>
    turn.segments.some((segment) => segment.kind === "text"),
  );
  /** 空态建议的示例主机:优先挑一台在线的,点了就能跑通。 */
  const exemplarName =
    (scope.targets.find((target) => target.online) ?? scope.targets[0])
      ?.connName ?? null;
  const suggestions = buildSuggestions(exemplarName);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ThreadHeader
        threadId={threadId}
        snapshot={snapshot}
        targets={scope.targets}
        scopeError={scope.error}
      />

      <div className="min-h-0 flex-1">
        <MessageScrollerProvider
          autoScroll
          defaultScrollPosition="end"
          scrollMargin={16}
        >
          <MessageScroller>
            <MessageScrollerViewport aria-label="对话记录" className="px-3.5 py-3">
              <MessageScrollerContent className="gap-4">
                {!snapshot && (
                  <MessageScrollerItem>
                    <div className="flex flex-col gap-3">
                      <Skeleton className="h-14 w-full rounded-xl" />
                      <Skeleton className="h-4 w-2/3" />
                      <Skeleton className="h-20 w-full rounded-xl" />
                    </div>
                  </MessageScrollerItem>
                )}
                {snapshot && turns.length === 0 && !hasAnswer && (
                  <MessageScrollerItem>
                    <Empty className="py-10">
                      <EmptyHeader>
                        <EmptyMedia variant="icon" className="rounded-xl bg-dock-surface">
                          <Sparkles />
                        </EmptyMedia>
                        <EmptyTitle>问点什么?</EmptyTitle>
                        <EmptyDescription>
                          {snapshot.thread.lifecycle === "draft"
                            ? "发第一条消息后,这个对话会自动命名并出现在对话列表里。"
                            : undefined}
                        </EmptyDescription>
                      </EmptyHeader>
                      <EmptyContent className="w-full max-w-full items-stretch gap-2 pt-2">
                        {suggestions.map((text) => (
                          <Button
                            key={text}
                            variant="outline"
                            size="sm"
                            className="group h-auto justify-between gap-2 rounded-xl border-border/60 bg-dock-surface/40 px-3 py-2.5 text-left text-[13px] font-normal whitespace-normal text-foreground/90 hover:border-border hover:bg-dock-surface"
                            disabled={busy}
                            onClick={() => void send(text)}
                          >
                            <span className="min-w-0 flex-1">{text}</span>
                            <ArrowUpRight
                              data-icon="inline-end"
                              className="shrink-0 text-dock-faint transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                            />
                          </Button>
                        ))}
                      </EmptyContent>
                    </Empty>
                  </MessageScrollerItem>
                )}
                {turns.map((turn) => {
                  /** 只有当前轮的最后一段可能是"正在流出"的那一块。 */
                  const isTail = (index: number) =>
                    turn.live && index === turn.segments.length - 1;
                  return (
                    <Fragment key={turn.run.runId}>
                      <MessageScrollerItem
                        messageId={`${turn.run.runId}:user`}
                        scrollAnchor
                      >
                        <Message align="start">
                          <MessageContent className="w-full">
                            {/* Antigravity 风格:全宽浅灰圆角提问块,保持阅读流左对齐。 */}
                            <Bubble
                              align="start"
                              variant="muted"
                              className="w-full max-w-full"
                            >
                              <BubbleContent className="w-full rounded-xl border border-border/70 bg-dock-surface px-3.5 py-2.5 text-[13.5px] leading-relaxed text-foreground">
                                <p className="whitespace-pre-wrap">
                                  {turn.run.prompt}
                                </p>
                              </BubbleContent>
                            </Bubble>
                          </MessageContent>
                        </Message>
                      </MessageScrollerItem>
                      {turn.segments.length > 0 && (
                        // 一轮的回答是一个 `Message`:思考、每次工具调用、回答按发生顺序
                        // 交错排在同一个 `MessageContent` 里(一条时间线,不按类别归并)。
                        <MessageScrollerItem
                          messageId={`${turn.run.runId}:agent`}
                        >
                          <Message align="start">
                            <MessageContent className="w-full gap-1.5">
                              {turn.segments.map((segment, index) => {
                                if (segment.kind === "reasoning") {
                                  if (!showReasoning) return null;
                                  return (
                                    <Reasoning
                                      key={segment.id}
                                      text={segment.text}
                                      thinking={
                                        isTail(index) &&
                                        busy &&
                                        lastKind === "reasoning_delta"
                                      }
                                    />
                                  );
                                }
                                if (segment.kind === "tool") {
                                  return (
                                    <ToolStep
                                      key={segment.id}
                                      step={segment.step}
                                      active={isTail(index) && busy}
                                    />
                                  );
                                }
                                return (
                                  <AgentAnswer
                                    key={segment.id}
                                    text={segment.text}
                                    streaming={isTail(index) && busy}
                                  />
                                );
                              })}
                            </MessageContent>
                          </Message>
                        </MessageScrollerItem>
                      )}
                      {turn.run.state === "failed" && turn.run.error && (
                        <MessageScrollerItem
                          messageId={`${turn.run.runId}:failed`}
                        >
                          <Alert variant="destructive" className="rounded-xl">
                            <AlertDescription>
                              <ServiceErrorText text={turn.run.error} />
                            </AlertDescription>
                            <AlertAction>
                              <Button
                                size="sm"
                                variant="outline"
                                aria-label="照原问题重试"
                                title="照原问题重试"
                                disabled={busy}
                                onClick={() => void send(turn.run.prompt)}
                              >
                                重试
                              </Button>
                            </AlertAction>
                          </Alert>
                        </MessageScrollerItem>
                      )}
                      {turn.run.state === "paused" && (
                        <MessageScrollerItem
                          messageId={`${turn.run.runId}:paused`}
                        >
                          <Alert className="rounded-xl border-border/70 bg-dock-surface/60">
                            <AlertDescription>
                              {turn.run.error ??
                                "已连续执行多轮还没收尾,已暂停;可以继续接着跑。"}
                            </AlertDescription>
                            <AlertAction>
                              <Button
                                size="sm"
                                className="rounded-full"
                                disabled={busy}
                                onClick={() => void resume(turn.run.runId)}
                              >
                                继续这一轮
                              </Button>
                            </AlertAction>
                          </Alert>
                        </MessageScrollerItem>
                      )}
                      {turn.run.state === "cancelled" && (
                        <MessageScrollerItem
                          messageId={`${turn.run.runId}:cancelled`}
                        >
                          <Marker variant="separator">
                            <MarkerContent>
                              这一轮已停止;已发出的命令不会自动撤回
                            </MarkerContent>
                          </Marker>
                        </MessageScrollerItem>
                      )}
                    </Fragment>
                  );
                })}
                {snapshot?.pending.map((approval) => (
                  <MessageScrollerItem key={approval.requestId}>
                    <ApprovalCard approval={approval} />
                  </MessageScrollerItem>
                ))}
              </MessageScrollerContent>
            </MessageScrollerViewport>
            <MessageScrollerButton direction="end">
              <ArrowDown />
              <span className="sr-only">回到底部</span>
            </MessageScrollerButton>
          </MessageScroller>
        </MessageScrollerProvider>
      </div>

      <div className="flex shrink-0 flex-col gap-2 px-3 pb-3 pt-1.5">
        {error && (
          <Alert variant="destructive" className="rounded-xl">
            <AlertDescription>{error}</AlertDescription>
            <AlertAction>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void openThread(threadId)}
              >
                重试
              </Button>
            </AlertAction>
          </Alert>
        )}

        <ThreadComposer
          threadId={threadId}
          busy={busy}
          runningId={running[0] ?? null}
          profileId={snapshot?.thread.profileId ?? ""}
          model={snapshot?.thread.model ?? ""}
          approvalMode={snapshot?.thread.approvalMode ?? "manual"}
          workspaceId={snapshot?.thread.workspaceId ?? null}
          used={usedTokens}
          contextWindow={contextWindow}
          usage={stream?.usage}
        />
      </div>
    </div>
  );
}
