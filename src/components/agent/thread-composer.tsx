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
import { ArrowUp, Square } from "lucide-react";
import type { AgentUsage, ApprovalMode } from "@/types";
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
      {/* Antigravity 风格悬浮圆角输入坞:柔和描边与聚焦光环,`@container` 兜底窄宽底行。 */}
      <InputGroup className="@container rounded-2xl border border-border/80 bg-dock-surface shadow-xs transition-shadow focus-within:border-ring/60 focus-within:ring-2 focus-within:ring-ring/20 dark:bg-dock-surface">
        <InputGroupTextarea
          aria-label="向 Agent 提问"
          rows={2}
          placeholder="输入消息…"
          title="Enter 发送,Shift+Enter 换行"
          className="px-3.5 pt-3 pb-1.5 text-[13.5px] leading-relaxed"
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
        <InputGroupAddon align="block-end" className="gap-1 px-2 pb-2 pt-0.5">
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
                variant="outline"
                size="icon-sm"
                className="rounded-full"
                aria-label="取消"
                onClick={() => void cancel(runningId)}
              >
                <Square />
              </InputGroupButton>
            ) : (
              <InputGroupButton
                type="submit"
                variant="default"
                size="icon-sm"
                className="rounded-full"
                aria-label="发送"
                disabled={!canSend}
                title={
                  modelAvailable
                    ? undefined
                    : "这个对话原来用的模型已不可用,先在右下角重新选择模型"
                }
              >
                <ArrowUp />
              </InputGroupButton>
            )}
          </div>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}
