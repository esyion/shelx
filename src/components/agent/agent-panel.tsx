/**
 * AI 助手停靠右栏(M5,docs/AGENT_DESIGN.md §12.1)。
 *
 * 形态是 `<AppShell>` 里的第三列(ResizablePanel,挤压工作区),不是覆盖层:
 * 打开时终端收窄重排(xterm ResizeObserver → fit → pty window_change),
 * 两边同屏可见 —— 覆盖层抽屉只解决"能点能滚",解决不了"被盖住看不见"。
 * 不占路由,收起也不打断后台运行:事件由 hub 缓冲,重开时按 `seq` 补发。
 * 记忆与模型配置是低频管理动作,在 设置 → AI(不挤在这里)。
 *
 * 头部只有一行:对话切换(线程即标题,见 `thread-selector.tsx`)占满剩余宽度,
 * 右侧依次是「搜索对话」「操作记录」「新对话」「关闭」四颗图标键。操作记录
 * 不再占一个常驻页签 —— 点时钟键切到操作记录、再点切回对话,切到记录时输入区
 * 一起收起。面板不常驻"AI 助手"大标题与副标题;跨线程的待批准由侧栏徽章与正文
 * 卡片兜住,标题徽章不再重复一份。
 */
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { History, Plus, Search, X } from "lucide-react";
import type { ApprovalDto } from "@/types";
import { listPendingApprovals } from "@/app/api";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { ServiceErrorText } from "@/components/service-error-text";
import { toolActionLabel, WARNING_CARD_CLASS } from "@/lib/agent-events";
import { cn } from "@/lib/utils";
import { useAgentStore } from "@/stores/agent";
import { useUiStore } from "@/stores/ui";
import { AgentThread } from "./agent-thread";
import { ArchivedThreadsDialog } from "./archived-threads-dialog";
import { ConversationSearchDialog } from "./conversation-search-dialog";
import { AuditList } from "./audit-list";
import { ThreadSelector } from "./thread-selector";

/** AI 助手停靠右栏(挂在 AppShell 第三列,跨路由存活)。 */
export function AgentPanel() {
  const router = useRouter();
  const open = useUiStore((state) => state.agentOpen);
  const setAgentOpen = useUiStore((state) => state.setAgentOpen);
  const threads = useAgentStore((state) => state.threads);
  const profiles = useAgentStore((state) => state.profiles);
  const activeThreadId = useAgentStore((state) => state.activeThreadId);
  const loading = useAgentStore((state) => state.loading);
  const error = useAgentStore((state) => state.error);
  const load = useAgentStore((state) => state.load);
  const createThread = useAgentStore((state) => state.createThread);
  const creating = useAgentStore((state) => state.creatingThread !== null);
  const openThread = useAgentStore((state) => state.openThread);
  const dismissError = useAgentStore((state) => state.dismissError);
  /** 其他对话里等你批准的操作(后台运行不会因为你收起面板而停下)。 */
  const [elsewhere, setElsewhere] = useState<ApprovalDto[]>([]);
  /** 当前视图(对话 / 操作记录):对话页自己会显示错误,面板级错误只在操作记录出现,避免同一条报两遍。 */
  const [tab, setTab] = useState<"chat" | "audit">("chat");
  /** 新对话被挡住的原因:一个可用接入点都没有,指引去设置页添加。 */
  const [needProfile, setNeedProfile] = useState(false);
  /** 归档弹窗(恢复/彻底删除的入口,常驻在对话选择器底部)。 */
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  /** 打开时才拉数据:收着面板不产生额外 IPC 与网络。 */
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  /** 配置好可用接入点后自动撤掉指引,不用手动关。 */
  useEffect(() => {
    if (
      profiles.some(
        (profile) =>
          profile.enabled && profile.hasKey && profile.models.length > 0,
      )
    ) {
      setNeedProfile(false);
    }
  }, [profiles]);

  /** 待批准轮询:让"等你决定"这件事一直看得见。 */
  useEffect(() => {
    if (!open) return;
    let active = true;
    async function poll(): Promise<void> {
      try {
        const pending = await listPendingApprovals();
        if (active)
          setElsewhere(
            pending.filter((item) => item.threadId !== activeThreadId),
          );
      } catch {
        // 轮询失败保留上一次结果:当前线程的待批准卡片仍由快照渲染。
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [open, activeThreadId]);

  /** 新建对话(用默认模型起步;一个可用模型都没有就指引去设置页,不在这里报死)。 */
  async function create(): Promise<void> {
    const usable = profiles.some(
      (profile) =>
        profile.enabled && profile.hasKey && profile.models.length > 0,
    );
    if (!usable) {
      setNeedProfile(true);
      return;
    }
    setTab("chat");
    await createThread();
  }

  if (!open) return null;

  return (
    <aside
      aria-label="AI 助手"
      className="relative flex h-full min-w-0 flex-col bg-background text-sm text-foreground"
    >
      <header className="flex h-11 shrink-0 items-center gap-0.5 border-b border-border/60 px-2.5">
        <ThreadSelector
          threads={threads}
          activeThreadId={activeThreadId}
          onSelect={(threadId) => void openThread(threadId)}
          onOpenArchived={() => setArchivedOpen(true)}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0 rounded-lg text-dock-muted hover:bg-dock-surface hover:text-foreground"
          aria-label="搜索对话"
          title="按意思搜索历史对话(本机离线)"
          onClick={() => setSearchOpen(true)}
        >
          <Search />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className={cn(
            "shrink-0 rounded-lg text-dock-muted hover:bg-dock-surface hover:text-foreground",
            tab === "audit" && "bg-dock-surface text-foreground",
          )}
          aria-label="操作记录"
          aria-pressed={tab === "audit"}
          title="操作记录"
          onClick={() => setTab(tab === "audit" ? "chat" : "audit")}
        >
          <History />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0 rounded-lg text-dock-muted hover:bg-dock-surface hover:text-foreground"
          aria-label="新对话"
          title={creating ? "正在创建…" : "新对话"}
          disabled={creating || loading}
          onClick={() => void create()}
        >
          <Plus />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="shrink-0 rounded-lg text-dock-muted hover:bg-dock-surface hover:text-foreground"
          onClick={() => setAgentOpen(false)}
        >
          <X />
          <span className="sr-only">关闭 AI 助手</span>
        </Button>
      </header>

      <ArchivedThreadsDialog
        open={archivedOpen}
        onOpenChange={setArchivedOpen}
      />
      <ConversationSearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {((error && !(tab === "chat" && activeThreadId)) ||
          elsewhere.length > 0 ||
          needProfile) && (
          <div className="flex shrink-0 flex-col gap-2 px-3 pt-2.5">
            {error && !(tab === "chat" && activeThreadId) && (
              <Alert variant="destructive">
                <AlertDescription>
                  <ServiceErrorText text={error} />
                </AlertDescription>
                <AlertAction>
                  <Button size="sm" variant="outline" onClick={dismissError}>
                    知道了
                  </Button>
                </AlertAction>
              </Alert>
            )}

            {elsewhere.length > 0 && (
              <Card className={WARNING_CARD_CLASS}>
                <CardContent className="flex flex-col gap-2 py-2 text-sm">
                  <p className="font-medium">
                    {`还有 ${elsewhere.length} 个操作在别的对话里等你批准`}
                  </p>
                  <ItemGroup className="gap-2">
                    {elsewhere.slice(0, 3).map((item) => (
                      <Item key={item.requestId} size="xs" variant="outline">
                        <ItemContent>
                          <ItemTitle>{`${toolActionLabel(item.toolName)} · ${item.targets.length} 台`}</ItemTitle>
                          <ItemDescription>{item.reason}</ItemDescription>
                        </ItemContent>
                        <ItemActions>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setTab("chat");
                              void openThread(item.threadId);
                            }}
                          >
                            去做决定
                          </Button>
                        </ItemActions>
                      </Item>
                    ))}
                  </ItemGroup>
                </CardContent>
              </Card>
            )}

            {needProfile && (
              <Alert>
                <AlertDescription>
                  还没有可用的模型接入点:先到 设置 → AI → 模型配置
                  添加并填好密钥,再回来新建对话。
                </AlertDescription>
                <AlertAction>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => router.push("/settings/ai/models")}
                  >
                    去添加
                  </Button>
                </AlertAction>
              </Alert>
            )}
          </div>
        )}

        {tab === "audit" ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
            <AuditList threadId={activeThreadId} />
          </div>
        ) : activeThreadId ? (
          <AgentThread threadId={activeThreadId} />
        ) : (
          <Empty className="px-6">
            <EmptyHeader>
              <EmptyTitle>
                {loading ? "正在加载…" : "选一个对话继续,或新建一个"}
              </EmptyTitle>
              {!loading && (
                <EmptyDescription>
                  告诉 AI
                  你要排查什么,它会在你选定的服务器上动手;新对话用默认模型,
                  输入框右下角可以随时切换。
                </EmptyDescription>
              )}
            </EmptyHeader>
            {!loading && (
              <EmptyContent>
                <Button
                  size="sm"
                  className="rounded-full px-4"
                  disabled={creating || loading}
                  onClick={() => void create()}
                >
                  <Plus data-icon="inline-start" />
                  新对话
                </Button>
              </EmptyContent>
            )}
          </Empty>
        )}
      </div>
    </aside>
  );
}
