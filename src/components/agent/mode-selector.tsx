/**
 * 模式切换(审批档位,照 ZCode 输入区左侧的模式菜单:图标 + 选项 + "选了会发生什么")。
 *
 * 只有两档:手动(只读自动、改动逐次批准)与自动(助手自动完成任务、不再询问)。
 * 档位候选直接取设置契约里 `agent.approvalMode` 的枚举,界面不复制一份取值
 * (AGENTS.md §5);每档文案用 `APPROVAL_MODE_DISPLAY` 的标签加效果描述,菜单不另
 * 设大标题(档位自身带说明,少一层皮)。选中值是线程上的 `approvalMode`,切换走
 * `patchThread` 按线程落库。
 *
 * 进入「自动」是放权:先过风险确认弹窗(`useAutoModeConsent`),用户同意后才带着
 * 同意标记保存 —— 后端对没有同意标记的切换会直接拒绝,这里不能绕过弹窗落库;
 * 用户取消则什么都不改,键上仍是原来的档位。弹窗等菜单收完再开:两个浮层同时
 * 一关一开会抢焦点。
 *
 * 触发器图标就是当前档位的图标(拦/闪电),自动档下键面用警示色 —— 一眼看出这个对话
 * 正处在"不再询问"的状态。键上平时显示短标签;助手列可拖到 360px,输入组跟着变窄,
 * 容器查询(`@container` 在 `InputGroup` 上)`@[22rem]` 以下短标签让位、只剩图标 ——
 * 完整档位说明退到 `aria-label` 与悬浮提示里,信息不丢。`aria-label` 固定为完整标签:
 * 菜单与读屏在任何宽度读到同一个名字。
 */
"use client";

import { useMemo, useRef } from "react";
import { ChevronDown, Hand, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ApprovalMode } from "@/types";
import { APPROVAL_MODE_DISPLAY, TONE_CLASS } from "@/lib/agent-events";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroupButton } from "@/components/ui/input-group";
import { useAgentStore } from "@/stores/agent";
import { useSettingsStore } from "@/stores/settings";
import { useAutoModeConsent } from "./auto-mode-consent";

/** 每档一个一眼能认的图标:手动=拦(改动要你点头),自动=闪电(直接执行)。 */
const MODE_ICON: Record<ApprovalMode, LucideIcon> = {
  manual: Hand,
  auto: Zap,
};

/**
 * 渲染输入区里的模式切换键。
 *
 * @param threadId 线程 ID;切换档位时按线程落库。
 * @param approvalMode 线程当前选中的审批档位。
 * @param disabled 进行中禁止切换(与输入区模型选择同口径)。
 */
export function ModeSelector({
  threadId,
  approvalMode,
  disabled,
}: {
  threadId: string;
  approvalMode: ApprovalMode;
  disabled: boolean;
}) {
  const patchThread = useAgentStore((state) => state.patchThread);
  const schema = useSettingsStore((state) => state.schema);
  const consent = useAutoModeConsent();
  const display = APPROVAL_MODE_DISPLAY[approvalMode];
  const Icon = MODE_ICON[approvalMode];
  /** 用户选了「自动」、菜单正在收起:等菜单关完再弹风险确认。 */
  const pendingAuto = useRef(false);
  /** 审批档位候选直接取后端契约(界面不复制枚举取值,AGENTS.md §5)。 */
  const options = useMemo<ApprovalMode[]>(() => {
    const kind = schema?.find(
      (spec) => spec.path === "agent.approvalMode",
    )?.kind;
    return kind?.kind === "enum" ? (kind.options as ApprovalMode[]) : [];
  }, [schema]);

  /** 菜单选项回调:切回手动直接落库;选自动只记下意图,留给 `consentAfterClose`。 */
  const requestSwitch = (mode: ApprovalMode) => {
    if (mode === approvalMode) return;
    if (mode === "manual") {
      void patchThread(threadId, { approvalMode: mode, acceptRisk: false });
      return;
    }
    pendingAuto.current = true;
  };

  /** 菜单关完(退场动画结束、焦点已还回触发键)再弹风险确认;用户同意才带上同意标记落库。 */
  const consentAfterClose = async (menuOpen: boolean) => {
    if (menuOpen || !pendingAuto.current) return;
    pendingAuto.current = false;
    if (approvalMode === "auto") return;
    if (!(await consent.confirm())) return;
    void patchThread(threadId, { approvalMode: "auto", acceptRisk: true });
  };

  return (
    <>
      <DropdownMenu onOpenChangeComplete={(open) => void consentAfterClose(open)}>
        <DropdownMenuTrigger
          render={
            <InputGroupButton
              type="button"
              size="sm"
              disabled={disabled}
              className={
                approvalMode === "auto" ? TONE_CLASS.warning : undefined
              }
            />
          }
          aria-label={display.label}
          title={display.label}
        >
          <Icon data-icon="inline-start" />
          <span className="hidden whitespace-nowrap @[22rem]:inline">
            {display.short ?? display.label}
          </span>
          <ChevronDown data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-72">
          <DropdownMenuGroup>
            <DropdownMenuRadioGroup
              value={approvalMode}
              onValueChange={(value) =>
                requestSwitch(value as ApprovalMode)
              }
            >
              {options.map((mode) => {
                const Icon = MODE_ICON[mode];
                return (
                  // 单选菜单选完就收起(Base UI 的单选项默认不收)。
                  <DropdownMenuRadioItem
                    key={mode}
                    value={mode}
                    closeOnClick
                    className="items-start gap-2 py-1.5"
                  >
                    <Icon className="mt-0.5" />
                    <span className="flex flex-col items-start gap-0.5">
                      <span>{APPROVAL_MODE_DISPLAY[mode].label}</span>
                      <span className="text-xs font-normal text-muted-foreground">
                        {APPROVAL_MODE_DISPLAY[mode].description}
                      </span>
                    </span>
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {consent.dialog}
    </>
  );
}
