/**
 * 工具调用(Tool Step):时间线上的一行,一次工具调用一行。
 *
 * 与思考过程交错排在同一条时间线上(想 → 做 → 又想 → 再做…),默认折叠;
 * 行上是动作名与入参的一行预览,点开才看到逐台状态、入参与收尾摘要 ——
 * 不报步数、不拼"这一段走了几步"之类的摘要(AGENTS.md §4.1.1)。
 * 进行中的行用进行时 shimmer;失败、未执行把结果说在名字里,不伪装成执行过。
 * 入参与命令一律用 `CodeBlock`,禁止手写 `<pre>`。
 */
"use client";

import { useState } from "react";
import type { AgentToolPart } from "@/types";
import { chainStepView, type TraceStatus } from "@/lib/agent-chain";
import { CodeBlock, CodeBlockContent } from "@/components/ui/code-block";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";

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
    <TraceLine status={status} className="text-[13px] text-dock-muted">
      <TraceTitle className="shrink-0">{view.title}</TraceTitle>
      {view.preview && (
        <TraceDescription className="min-w-0 truncate font-mono text-[11px] text-dock-faint">
          {view.preview}
        </TraceDescription>
      )}
    </TraceLine>
  );
  if (!view.expandable) return <Trace>{line}</Trace>;
  return (
    <Trace>
      <TraceCollapsible open={open} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
        <TraceCollapsibleContent keepMounted>
          <div className="flex flex-col gap-2">
            {view.targets.map((target) => (
              <TraceLine key={target.key} status={target.status}>
                <TraceTitle>{target.title}</TraceTitle>
                <TraceDescription>{target.description}</TraceDescription>
              </TraceLine>
            ))}
            {view.preview && (
              <CodeBlock
                size="sm"
                className="border-transparent bg-dock-surface dark:bg-dock-surface"
              >
                <CodeBlockContent wrap className="max-h-40 px-3 py-2.5">
                  {view.preview}
                </CodeBlockContent>
              </CodeBlock>
            )}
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
