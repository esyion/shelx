/**
 * 模式切换(审批档位,照 ZCode 输入区左侧的模式菜单:图标 + 档位名)。
 *
 * 只有两档:手动(只读自动、改动逐次批准)与自动(助手自动完成任务、不再询问)。
 * 界面上只显示档位名「手动」「自动」,不带效果说明。档位候选直接取设置契约里
 * `agent.approvalMode` 的枚举,界面不复制一份取值(AGENTS.md §5)。选中值是线程上的
 * `approvalMode`,切换走 `patchThread` 按线程落库。
 *
 * 进入「自动」是放权:先过风险确认弹窗(`useAutoModeConsent`),用户同意后才带着
 * 同意标记保存 —— 后端对没有同意标记的切换会直接拒绝,这里不能绕过弹窗落库;
 * 用户取消则什么都不改,键上仍是原来的档位。弹窗等菜单收完再开:两个浮层同时
 * 一关一开会抢焦点。
 *
 * 触发器上只有档位名与一个下拉箭头(不带图标、不写效果说明);自动档下键面换成
 * 浅琥珀底 —— 一眼看出这个对话正处在"不再询问"的状态。助手列可拖到 360px,
 * 档位名只有两个字,任何宽度都留在键上;`aria-label` 与可见文字同口径。
 */
"use client";

import { useMemo, useRef } from "react";
import { ChevronDown } from "lucide-react";
import type { ApprovalMode } from "@/types";
import {
  APPROVAL_MODE_DISPLAY,
  TONE_SOFT_CLASS,
} from "@/lib/agent-events";
import { cn } from "@/lib/utils";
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
              className={cn(
                "h-7 gap-1 rounded-full px-2.5 text-[12px] font-medium text-dock-muted transition-colors hover:bg-foreground/5 hover:text-foreground",
                approvalMode === "auto" && TONE_SOFT_CLASS.warning,
              )}
            />
          }
          aria-label={display.label}
          title={display.label}
        >
          <span className="whitespace-nowrap">{display.label}</span>
          <ChevronDown data-icon="inline-end" className="size-3 text-dock-faint" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-36 rounded-2xl p-1.5">
          <DropdownMenuGroup>
            <DropdownMenuRadioGroup
              value={approvalMode}
              onValueChange={(value) =>
                requestSwitch(value as ApprovalMode)
              }
            >
              {options.map((mode) => (
                // 单选菜单选完就收起(Base UI 的单选项默认不收)。
                <DropdownMenuRadioItem
                  key={mode}
                  value={mode}
                  closeOnClick
                  className="rounded-lg"
                >
                  {APPROVAL_MODE_DISPLAY[mode].label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {consent.dialog}
    </>
  );
}
