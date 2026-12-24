/**
 * 对话输入区(照 shadcn `ai-elements/base/prompt-input` 的 Usage 形状)。
 *
 * 浅灰圆角输入区:`InputGroup` + `InputGroupTextarea` + `block-end` addon。左下角
 * 先是模式切换(审批档位),再是本机工作区;右下角是"模型选择 + 用量读数 + 发送键"
 * 一组,套在带 `ml-auto` 的容器里 —— 对齐挂在永远在场的容器上,不能寄存在按需渲染
 * 的用量徽标(无用量不渲染)或按状态切换的某颗键上,否则新对话的发送键会塌到提示
 * 文字旁。空闲时是 ↑,运行中换成停止键(同一颗键按状态换图标)。占位文案是
 * 「输入消息…」,键盘提示(Enter 发送、Shift+Enter 换行)放进悬浮提示。
 * 发送走 `form.requestSubmit()` 所以提交路径只有一条;对话选的模型不可用时发送键按住并
 * 说明原因,发送被拒时输入留在框里不丢。附件按钮与 Effort 菜单不放:发送契约里
 * 没有附件字段、设置里没有推理力度档位,没有后端能力就不摆假开关(AGENTS.md §4.1.1)。
 *
 * `InputGroup` 同时是容器查询上下文(`@container`):助手列可拖到 360px,底行
 * 靠模型名与 tokens 读数截断兜底、右组允许收缩,保证发送键任何宽度都在屏内。
 */
"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, Square } from "lucide-react";
import type { AgentUsage, ApprovalMode } from "@/types";
import { TRANSITION_SWAP } from "@/lib/motion";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "@/components/ui/input-group";
import { useAgentStore } from "@/stores/agent";
import { ContextUsage } from "./context-usage";
import { ModeSelector } from "./mode-selector";
import { ModelSelector } from "./model-selector";
import { WorkspacePicker } from "./workspace-picker";

/**
 * 渲染输入区。
 *
 * @param threadId 线程 ID;模型与模式选择按线程落库。
 * @param busy 是否有进行中的运行(运行中禁止再次发送)。
 * @param runningId 当前运行 ID;有值才把发送键换成停止键。
 * @param profileId 线程当前绑定的接入点 ID。
 * @param model 线程当前用的模型名。
 * @param approvalMode 线程当前选中的审批档位。
 * @param workspaceId 线程当前绑定的本机工作区;`null` = 不使用本机。
 * @param used 整段对话已用 tokens(与后端预算闸门同口径)。
 * @param contextWindow 这个对话所用模型的上下文窗口(后端模型目录带出);`null` = 未知(用量不报百分比)。
 * @param usage 最近一轮用量,悬浮详情里拆开显示。
 */
export function ThreadComposer({
  threadId,
  busy,
  runningId,
  profileId,
  model,
  approvalMode,
  workspaceId,
  used,
  contextWindow,
  usage,
}: {
  threadId: string;
  busy: boolean;
  runningId: string | null;
  profileId: string;
  model: string;
  approvalMode: ApprovalMode;
  workspaceId: string | null;
  used: number;
  contextWindow: number | null;
  usage?: AgentUsage;
}) {
  const send = useAgentStore((state) => state.send);
  const cancel = useAgentStore((state) => state.cancel);
  const dismissError = useAgentStore((state) => state.dismissError);
  const formRef = useRef<HTMLFormElement>(null);
  const [prompt, setPrompt] = useState("");
  // 对话选的模型还在不在可用列表里:不在时发送必被后端拒绝,提前把发送键按住并说明,
  // 不让用户打完一整段才吃一个错(AGENTS.md §4.1.1 前置条件要事前拦)。
  const modelAvailable = useAgentStore((state) =>
    state.profiles.some(
      (profile) =>
        profile.id === profileId &&
        profile.enabled &&
        profile.models.includes(model),
    ),
  );
  const canSend = !busy && modelAvailable && prompt.trim().length > 0;

  /** 提交输入(发送前清错误,便于看出是新失败)。 */
  async function submit(): Promise<void> {
    const text = prompt.trim();
    if (!text) return;
    dismissError();
    // 受理了才清空;被拒绝(模型不可用、后端校验不过)时输入留在框里,改完直接再发。
    if (await send(text)) setPrompt("");
  }

  return (
    <form
      ref={formRef}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {/* Apple 风克制悬浮输入坞:适中圆角、细描边与柔和阴影,覆盖默认亮蓝聚焦环,`@container` 兜底窄宽底行。 */}
      <InputGroup className="@container rounded-[20px] border border-foreground/10 bg-background/95 shadow-[0_1px_2px_color-mix(in_oklch,var(--foreground)_4%,transparent),0_6px_20px_-6px_color-mix(in_oklch,var(--foreground)_8%,transparent)] transition-[border-color,box-shadow,background-color] duration-200 hover:border-foreground/15 focus-within:border-foreground/20 focus-within:shadow-[0_1px_3px_color-mix(in_oklch,var(--foreground)_5%,transparent),0_10px_28px_-8px_color-mix(in_oklch,var(--foreground)_12%,transparent)] has-[[data-slot=input-group-control]:focus-visible]:border-foreground/20 has-[[data-slot=input-group-control]:focus-visible]:ring-0 dark:border-foreground/10 dark:bg-dock-surface/90 dark:hover:border-foreground/15 dark:focus-within:border-foreground/25 dark:has-[[data-slot=input-group-control]:focus-visible]:border-foreground/25">
        <InputGroupTextarea
          aria-label="向 Agent 提问"
          rows={2}
          placeholder="输入消息…"
          title="Enter 发送,Shift+Enter 换行"
          className="min-h-[54px] px-4 pt-3.5 pb-1.5 text-[13.5px] leading-[1.55] tracking-[-0.006em] placeholder:text-dock-faint"
          value={prompt}
          disabled={busy}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              formRef.current?.requestSubmit();
            }
          }}
        />
        <InputGroupAddon align="block-end" className="gap-1 px-2.5 pb-2.5 pt-1">
          <ModeSelector threadId={threadId} approvalMode={approvalMode} disabled={busy} />
          <WorkspacePicker threadId={threadId} workspaceId={workspaceId} disabled={busy} />
          <div className="ml-auto flex min-w-0 shrink items-center gap-1">
            <ModelSelector
              threadId={threadId}
              profileId={profileId}
              model={model}
              disabled={busy}
            />
            <ContextUsage
              used={used}
              contextWindow={contextWindow}
              usage={usage}
            />
            {busy && runningId ? (
              <InputGroupButton
                type="button"
                variant="ghost"
                size="icon-sm"
                className="ml-0.5 size-7 rounded-full border border-foreground/15 bg-foreground/5 text-foreground transition-[background-color,transform] duration-150 hover:bg-foreground/10 active:scale-95"
                aria-label="取消"
                onClick={() => void cancel(runningId)}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key="stop"
                    className="flex items-center justify-center"
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={TRANSITION_SWAP}
                  >
                    <Square className="size-2.5 fill-current" />
                  </motion.span>
                </AnimatePresence>
              </InputGroupButton>
            ) : (
              <InputGroupButton
                type="submit"
                variant="ghost"
                size="icon-sm"
                className="ml-0.5 size-7 rounded-full bg-foreground text-background transition-[background-color,color,transform] duration-150 hover:bg-foreground/85 hover:text-background active:scale-95 disabled:bg-foreground/10 disabled:text-foreground/30 disabled:opacity-100"
                aria-label="发送"
                disabled={!canSend}
                title={
                  modelAvailable
                    ? undefined
                    : "这个对话原来用的模型已不可用,先在右下角重新选择模型"
                }
              >
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key="send"
                    className="flex items-center justify-center"
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={TRANSITION_SWAP}
                  >
                    <ArrowUp className="size-3.5 stroke-[2.25]" />
                  </motion.span>
                </AnimatePresence>
              </InputGroupButton>
            )}
          </div>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}
