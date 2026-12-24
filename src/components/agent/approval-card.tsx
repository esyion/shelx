/**
 * 待批准提示:一张白卡片,每台主机一个 `Item`,决定按钮在 `ItemActions` 里。
 *
 * 按 shadcn 口径「待批准是一段提示,不是一行轨迹」,所以它渲染在 `Trace` 之外。
 * 设计约束:
 * - 不提供"全局永久允许执行任意命令",只有本对话内该主机该工具的永久允许;
 * - 未点就不过:超时由后端按拒绝处理,卡片不会悄悄消失;
 * - 必须显示完整命令与目标主机名,禁止只显示内部 ID(AGENTS.md §4.1.1);
 * - 提交前说清连带后果:批准后已发出的命令无法撤回。
 */
"use client";

import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import type { ApprovalDecision, ApprovalDto } from "@/types";
import {
  APPROVAL_DECISION_DISPLAY,
  formatToolArgs,
  toolActionLabel,
} from "@/lib/agent-events";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  CodeBlock,
  CodeBlockContent,
} from "@/components/ui/code-block";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAgentStore } from "@/stores/agent";

/**
 * 渲染一条待批准请求。
 *
 * 可选决策清单来自后端枚举(`enums.approvalDecisions`),前端不抄候选清单;
 * 默认档与"全部允许一次"是**类型化的单个取值**(生成契约里 `ApprovalDecision` 是闭集,
 * 后端改名会直接编译失败),不属于 §5 禁止的"候选集合镜像"。
 *
 * @param approval 后端下发的待批准请求。
 */
export function ApprovalCard({ approval }: { approval: ApprovalDto }) {
  const approve = useAgentStore((state) => state.approve);
  const decisions = useAgentStore((state) => state.enums.approvalDecisions);
  const [choices, setChoices] = useState<Record<string, ApprovalDecision>>({});
  const [submitting, setSubmitting] = useState(false);
  /** 未选时的兜底档:后端把最保守的 `denied` 排在候选首位,顺序由 Rust 定。 */
  const fallback = decisions[0];

  /** 提交逐台决策。 */
  async function submit(): Promise<void> {
    if (!fallback) return;
    setSubmitting(true);
    await approve(
      approval.requestId,
      approval.targets.map((target) => ({
        connId: target.connId,
        decision: choices[target.connId] ?? fallback,
      })),
    );
    setSubmitting(false);
  }

  /** 一键整批批准(仍然显示每台主机名,不隐藏爆炸半径)。 */
  async function allowAll(): Promise<void> {
    setSubmitting(true);
    await approve(
      approval.requestId,
      approval.targets.map((target) => ({ connId: target.connId, decision: "allowed_once" })),
    );
    setSubmitting(false);
  }

  const args = formatToolArgs(approval.argsJson);
  /** 展示顺序:肯定的选项在前、「拒绝」排最后(候选本身仍来自后端枚举,默认档不变)。 */
  const orderedDecisions = [...decisions].sort(
    (left, right) => Number(left === "denied") - Number(right === "denied"),
  );
  return (
    <Card className="gap-0 rounded-2xl border-border/80 bg-card py-0 shadow-xs">
      <CardContent className="flex flex-col gap-3 p-3.5 text-sm">
        <div className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-dock-surface text-dock-muted">
            <ShieldAlert className="size-4" aria-hidden />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="text-[11px] leading-tight text-dock-faint">需要批准</span>
            <span className="truncate text-[14px] font-semibold tracking-tight">
              {toolActionLabel(approval.toolName)}
            </span>
          </div>
        </div>
        {args && (
          <CodeBlock
            size="sm"
            className="rounded-lg border-border/60 bg-dock-surface dark:bg-dock-surface"
          >
            <CodeBlockContent wrap className="max-h-40 px-3 py-2 text-xs">
              {args}
            </CodeBlockContent>
          </CodeBlock>
        )}
        <ItemGroup className="gap-1.5">
          {approval.targets.map((target) => {
            const decision = choices[target.connId] ?? fallback;
            return (
              <Item key={target.connId} variant="outline" size="sm" className="rounded-xl border-border/70">
                <ItemContent>
                  <ItemTitle className="text-[13px]">{target.connName}</ItemTitle>
                </ItemContent>
                <ItemActions>
                  <ToggleGroup
                    aria-label={`${target.connName} 的处理方式`}
                    size="sm"
                    disabled={!decision || decisions.length === 0}
                    value={decision ? [decision] : []}
                    onValueChange={(value) => {
                      const next = value[0] as ApprovalDecision | undefined;
                      if (next) {
                        setChoices((previous) => ({ ...previous, [target.connId]: next }));
                      }
                    }}
                  >
                    {orderedDecisions.map((value) => (
                      <ToggleGroupItem key={value} value={value} className="px-2.5 text-xs">
                        {APPROVAL_DECISION_DISPLAY[value].label}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                </ItemActions>
              </Item>
            );
          })}
        </ItemGroup>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <p className="min-w-0 flex-1 text-[11px] leading-snug text-dock-faint">
            批准后已发出的命令无法撤回;取消只能阻止尚未开始的主机。
          </p>
          {approval.targets.length > 1 && (
            <Button
              size="sm"
              variant="outline"
              className="shrink-0 rounded-full"
              onClick={() => void allowAll()}
              disabled={submitting}
            >
              {`全部允许一次（${approval.targets.length} 台）`}
            </Button>
          )}
          <Button
            size="sm"
            className="shrink-0 rounded-full px-4"
            onClick={() => void submit()}
            disabled={submitting || !fallback || decisions.length === 0}
          >
            确认
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
