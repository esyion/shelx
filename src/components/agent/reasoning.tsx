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
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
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
    <Trace>
      <TraceCollapsible open={open} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger>
          <TraceLine status={thinking ? "running" : undefined} className="text-[13px] text-dock-muted">
            <TraceTitle>思考过程</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent keepMounted>
          <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{text}</p>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  );
}
