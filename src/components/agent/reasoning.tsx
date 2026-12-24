/**
 * 思考过程(Reasoning):时间线上的一行,默认折叠,点开是模型思考的原文。
 *
 * 与工具调用交错排在同一条时间线上(想 → 做 → 又想 → 再做…),只占一行,
 * 不带步数、耗时之类的摘要;想的时候行上只是进行时 shimmer,不自动展开。
 * 原文整段呈现 —— 它是模型的一段话,不是一堆步骤,拆成一行行会伪装成"步数"
 * (AGENTS.md §4.1.1)。设置项 `agent.showReasoning` 关掉时,由调用方整块不渲染。
 */
"use client";

import { useState } from "react";
import { AlignLeft } from "lucide-react";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";

/**
 * @param text 推理原文(模型自己的话,不改写、不重述)。
 * @param thinking 是否还在想:本轮在跑且最后一条事件是推理增量。
 */
export function Reasoning({ text, thinking }: { text: string; thinking: boolean }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <Trace className="gap-0">
      <TraceCollapsible open={open} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger className="-mx-1.5 rounded-lg px-1.5 py-1 hover:bg-dock-surface/70">
          <TraceLine status={thinking ? "running" : undefined} className="gap-1.5 text-[12.5px] text-dock-muted">
            <TraceIcon className="text-dock-faint [&_svg:not([class*='size-'])]:size-3.5">
              <AlignLeft />
            </TraceIcon>
            <TraceTitle>思考过程</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent keepMounted className="mt-1 ml-2 border-border/70 pl-3.5">
          <p className="text-[12.5px] leading-relaxed whitespace-pre-wrap text-dock-muted">
            {text}
          </p>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}
