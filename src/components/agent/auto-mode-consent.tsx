/**
 * 自动模式的风险确认(照「允许完全访问」确认框:警示图标加标题、会放开的权限清单、
 * 勾选知情、红色确认键)。
 *
 * 开启自动 = 助手不再逐次询问,直接操作服务器和本机。后端对每条进入「自动」的写入路径
 * 都强制要求同意标记(对话用 `acceptRisk`、设置里的默认档用 `autoRiskAccepted`),这里就是
 * 收集那份同意的唯一入口:对话输入区的模式切换与设置页的默认档共用同一个弹窗。
 * 清单只列后端真实具备的能力(AGENTS.md §4.1.1:破坏性提示必须与真实行为一致)。
 */
"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { CircleAlert, Globe, Server, Terminal } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";

/**
 * 自动模式下不再逐次确认的能力(与后端工具集一一对应)。
 * 本机命令如实写成"不受工作区限制":`local_exec` 只是把工作区当启动目录,命令本身是完整的系统 shell。
 */
const RELEASED_CAPABILITIES: {
  icon: LucideIcon;
  title: string;
  detail: string;
}[] = [
  {
    icon: Server,
    title: "服务器操作",
    detail: "在你配置的服务器上执行命令,读写、删除文件,修改权限",
  },
  {
    icon: Terminal,
    title: "本机命令",
    detail: "在你电脑上运行命令:可以读写工作区之外的文件、安装软件、修改系统设置",
  },
  {
    icon: Globe,
    title: "联网搜索",
    detail: "已配置时,把搜索词发给搜索服务并读取公网内容",
  },
];

/** 风险确认弹窗属性。 */
interface AutoModeConsentDialogProps {
  /** 是否显示。 */
  open: boolean;
  /** 关闭请求(右上角叉、Esc、点遮罩都算取消)。 */
  onOpenChange: (open: boolean) => void;
  /** 用户勾选知情后点了「允许自动执行」。 */
  onConfirm: () => void;
}

/** 自动模式风险确认弹窗:勾选知情之前,确认键保持禁用。 */
function AutoModeConsentDialog({
  open,
  onOpenChange,
  onConfirm,
}: AutoModeConsentDialogProps) {
  const checkboxId = useId();
  const [understood, setUnderstood] = useState(false);

  // 每次打开都从"未勾选"开始:上一次的勾选不能替这一次做决定。
  useEffect(() => {
    if (open) setUnderstood(false);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CircleAlert className="size-5 shrink-0 text-destructive" />
            开启「自动」模式?
          </DialogTitle>
          <DialogDescription>
            开启后,助手会自动完成任务,不再逐次请你确认,而是直接操作你的服务器和本机。
            请谨慎开启,这包括:
          </DialogDescription>
        </DialogHeader>
        <ItemGroup className="rounded-lg bg-muted p-2">
          {RELEASED_CAPABILITIES.map(({ icon: Icon, title, detail }) => (
            <Item key={title} size="sm">
              <ItemMedia variant="icon">
                <Icon className="text-muted-foreground" />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{title}</ItemTitle>
                <ItemDescription>{detail}</ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
        <Field orientation="horizontal">
          <Checkbox
            id={checkboxId}
            checked={understood}
            onCheckedChange={(checked) => setUnderstood(checked)}
          />
          <FieldLabel htmlFor={checkboxId} className="leading-snug">
            我已了解风险,并对自己的数据安全负责
          </FieldLabel>
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!understood}
            onClick={onConfirm}
          >
            允许自动执行
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 风险确认句柄。 */
export interface AutoModeConsent {
  /** 弹出确认框:用户点「允许自动执行」得到 true,取消或关闭得到 false。 */
  confirm: () => Promise<boolean>;
  /** 调用方必须把它渲染进自己的树里(弹窗走 Portal,放哪都行,但不能不渲染)。 */
  dialog: ReactNode;
}

/**
 * 自动模式的风险确认:进入「自动」之前调用 `confirm()`,拿到 true 才带着同意标记去保存。
 *
 * 用户取消时返回 false 且什么都不改 —— 调用方的控件仍显示原来的档位,不留半截状态。
 */
export function useAutoModeConsent(): AutoModeConsent {
  const [open, setOpen] = useState(false);
  const settle = useRef<((agreed: boolean) => void) | null>(null);

  /** 收尾:关弹窗,并把结果交给正在等待的那次请求。 */
  const finish = (agreed: boolean) => {
    setOpen(false);
    settle.current?.(agreed);
    settle.current = null;
  };

  // 卸载时把还没答复的请求按"未同意"收尾,不让调用方一直挂着。
  useEffect(
    () => () => {
      settle.current?.(false);
      settle.current = null;
    },
    [],
  );

  const confirm = () =>
    new Promise<boolean>((resolve) => {
      // 上一次请求还没答复就又触发:先按未同意收尾,一次只挂一个确认框。
      settle.current?.(false);
      settle.current = resolve;
      setOpen(true);
    });

  const dialog = (
    <AutoModeConsentDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) finish(false);
      }}
      onConfirm={() => finish(true)}
    />
  );

  return { confirm, dialog };
}
