/**
 * 工具调用(Tool Step):时间线上的一行,一次工具调用一行。
 *
 * 与思考过程交错排在同一条时间线上(想 → 做 → 又想 → 再做…),默认折叠;
 * 行上是动作名与入参的一行预览,点开才看到入参、逐台状态、输出/错误与收尾摘要 ——
 * 不报步数、不拼"这一段走了几步"之类的摘要(AGENTS.md §4.1.1)。
 * 进行中的行用进行时 shimmer;失败、未执行把结果说在名字里,不伪装成执行过。
 * 入参与命令一律用 `CodeBlock`,禁止手写 `<pre>`。
 */
"use client";

import { useState } from "react";
import {
  BookmarkPlus,
  FilePenLine,
  FileText,
  FolderOpen,
  Globe,
  Plug,
  Server,
  Shield,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import type { AgentToolPart } from "@/types";
import { chainStepView, type TraceStatus } from "@/lib/agent-chain";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";

/** 按工具名返回语义图标,让时间线在窄侧栏里一眼可扫读。 */
function toolIcon(toolName: string) {
  switch (toolName) {
    case "exec":
    case "local_exec":
      return <Terminal />;
    case "read_file":
    case "local_read_file":
    case "tail_log":
      return <FileText />;
    case "write_file":
    case "local_write_file":
    case "rename_path":
    case "local_rename_path":
      return <FilePenLine />;
    case "list_dir":
    case "local_list_dir":
      return <FolderOpen />;
    case "remove_path":
    case "local_remove_path":
      return <Trash2 />;
    case "set_permissions":
      return <Shield />;
    case "list_connections":
    case "connection_detail":
    case "server_info":
      return <Server />;
    case "ensure_session":
      return <Plug />;
    case "web_search":
      return <Globe />;
    case "remember":
      return <BookmarkPlus />;
    default:
      return <Wrench />;
  }
}

/**
 * 渲染时间线上的一次工具调用。
 *
 * @param step 一次工具调用(含已上报的主机)。
 * @param active 所属的这一轮是否仍在进行;停下的那一轮不留永远在转的行状态。
 */
export function ToolStep({ step, active }: { step: AgentToolPart; active: boolean }) {
  const [open, setOpen] = useState(false);
  const view = chainStepView(step);
  // 运行结束后不再有"进行中":停下的那一轮不许留一条永远在转的 shimmer 行。
  const status: TraceStatus | undefined = active
    ? view.status
    : view.status === "error"
      ? "error"
      : undefined;
  const line = (
    <TraceLine status={status} className="gap-1.5 text-[12.5px] text-dock-muted">
      <TraceIcon className="text-dock-faint [&_svg:not([class*='size-'])]:size-3.5">
        {toolIcon(step.toolName)}
      </TraceIcon>
      <TraceTitle className="shrink-0 font-medium text-foreground/85">{view.title}</TraceTitle>
      {view.preview && (
        <TraceDescription className="min-w-0 truncate font-mono text-[11px] text-dock-faint">
          {view.preview}
        </TraceDescription>
      )}
    </TraceLine>
  );
  if (!view.expandable) {
    return (
      <Trace className="gap-0">
        <div className="-mx-1.5 px-1.5 py-1">{line}</div>
      </Trace>
    );
  }
  return (
    <Trace className="gap-0">
      <TraceCollapsible open={open} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger className="-mx-1.5 rounded-lg px-1.5 py-1 hover:bg-dock-surface/70">
          {line}
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent keepMounted className="mt-1 ml-2 border-border/70 pl-3.5">
          <div className="flex flex-col gap-2">
            {view.preview && (
              <CodeBlock
                size="sm"
                className="rounded-lg border-border/60 bg-dock-surface dark:bg-dock-surface"
              >
                <CodeBlockContent wrap className="max-h-40 px-3 py-2 text-[11.5px]">
                  {view.preview}
                </CodeBlockContent>
              </CodeBlock>
            )}
            {view.targets.map((target) => (
              <div key={target.key} className="flex flex-col gap-1.5">
                <TraceLine status={target.status} className="text-xs">
                  <TraceTitle>{target.title}</TraceTitle>
                  <TraceDescription>{target.description}</TraceDescription>
                </TraceLine>
                {target.outputExcerpt && (
                  <CodeBlock
                    size="sm"
                    className="rounded-lg border-border/60 bg-dock-surface dark:bg-dock-surface"
                  >
                    <CodeBlockContent wrap className="max-h-60 px-3 py-2 text-[11.5px]">
                      {target.outputExcerpt}
                    </CodeBlockContent>
                  </CodeBlock>
                )}
                {target.error && (
                  <CodeBlock
                    size="sm"
                    className="rounded-lg border-destructive/30 bg-destructive/5 text-destructive"
                  >
                    <CodeBlockContent wrap className="max-h-48 px-3 py-2 text-[11.5px]">
                      {target.error}
                    </CodeBlockContent>
                  </CodeBlock>
                )}
              </div>
            ))}
            {view.summary && (
              <p className="text-xs leading-relaxed wrap-break-word text-dock-muted">
                {view.summary}
              </p>
            )}
          </div>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}
