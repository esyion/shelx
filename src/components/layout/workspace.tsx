/**
 * 主工作区(PRD §6.1):激活标签的三视图切换(终端/监控/文件)。
 * 终端视图由 TerminalView 自行按会话在线 epoch 挂载/重开(F7/F9)。
 */
"use client";

import { motion } from "motion/react";
import { Monitor, FolderCode, TerminalSquare, List } from "lucide-react";
import { SPRING_INDICATOR } from "@/lib/motion";
import { Button } from "@/components/ui/button";
import { TerminalView } from "@/components/terminal/terminal-view";
import { FileManager } from "@/components/files/file-manager";
import { MonitorView } from "@/components/monitor/monitor-view";
import { ProcessView } from "@/components/monitor/process-view";
import { cn } from "@/lib/utils";
import { useTabsStore, type WorkspaceView } from "@/stores/tabs";

/** 视图清单(顺序对应 Alt+1/2/3/4)。 */
const VIEWS: { key: WorkspaceView; label: string; icon: typeof TerminalSquare }[] = [
  { key: "terminal", label: "终端", icon: TerminalSquare },
  { key: "monitor", label: "监控", icon: Monitor },
  { key: "processes", label: "进程", icon: List },
  { key: "files", label: "文件", icon: FolderCode },
];

/** 工作区:无标签空态 / 有标签按视图渲染。 */
export function Workspace() {
  const tabs = useTabsStore((s) => s.tabs);
  const activeTabId = useTabsStore((s) => s.activeTabId);
  const setView = useTabsStore((s) => s.setView);
  const activeTab = tabs.find((t) => t.id === activeTabId);

  if (!activeTab) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-muted-foreground">
        <TerminalSquare className="size-12 opacity-60" />
        <p className="text-base">还没有打开任何链接</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b px-2 py-1">
        <div role="tablist" aria-label="工作区视图" className="flex items-center gap-1">
          {VIEWS.map(({ key, label, icon: Icon }) => {
            const active = activeTab.view === key;
            return (
              <Button
                key={key}
                variant="ghost"
                size="xs"
                role="tab"
                aria-selected={active}
                className={cn(
                  "relative hover:bg-accent/50",
                  active
                    ? "text-accent-foreground hover:bg-transparent"
                    : "text-muted-foreground",
                )}
                onClick={() => setView(activeTab.id, key)}
              >
                {active && (
                  <motion.span
                    layoutId="workspace-view-pill"
                    transition={SPRING_INDICATOR}
                    className="absolute inset-0 rounded-[calc(var(--radius)-4px)] bg-accent"
                    aria-hidden
                  />
                )}
                <Icon className="relative z-10 size-3.5" />
                <span className="relative z-10">{label}</span>
              </Button>
            );
          })}
        </div>
        <span className="ml-auto truncate text-[10px] text-muted-foreground/60">
          {activeTab.title}
        </span>
      </div>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {tabs.map((tab) => {
          const visible = tab.id === activeTabId;
          const className = visible ? "relative h-full w-full" : "hidden";
          return (
            <div key={tab.id} className={className} data-terminal-root="">
              {/* 终端一直挂载(同 tab 切到监控/文件不重建 pty),只用 className 控显隐。 */}
              {tab.sessionId && (
                <div className={tab.view === "terminal" ? "h-full w-full" : "hidden"}>
                  <TerminalView
                    sessionId={tab.sessionId}
                    encoding={tab.encoding}
                  />
                </div>
              )}
              {tab.view === "terminal" && !tab.sessionId && (
                <Centered text="正在建立会话…" />
              )}
              {tab.view === "monitor" && (
                tab.sessionId ? (
                  <MonitorView sessionId={tab.sessionId} />
                ) : (
                  <Centered text="正在建立会话…" />
                )
              )}
              {tab.view === "processes" && (
                tab.sessionId ? (
                  <ProcessView sessionId={tab.sessionId} />
                ) : (
                  <Centered text="正在建立会话…" />
                )
              )}
              {tab.view === "files" && (
                <FileManager tabId={tab.id} sessionId={tab.sessionId} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 居中占位。 */
function Centered({ text }: { text: string }) {
  return (
    <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
      {text}
    </div>
  );
}
