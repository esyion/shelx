/**
 * 模型选择(照 shadcn base 的 Model Selector:DropdownMenu + InputGroupButton)。
 *
 * 候选是「接入点 × 该接入点启用的模型」,按接入点分组;选中值是线程自己记住的
 * (接入点, 模型),切换走 `patchThread({ selection })`,界面不复制一份枚举
 * (AGENTS.md §5)。放在输入区右下角 —— 在哪打字就在哪选模型。
 */
"use client";

import { ChevronDown, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroupButton } from "@/components/ui/input-group";
import { useAgentStore } from "@/stores/agent";

/** 一行候选的取值:接入点 ID 与模型名编码成一个字符串(两者都可能含任意字符)。 */
function valueOf(profileId: string, model: string): string {
  return JSON.stringify([profileId, model]);
}

/**
 * 渲染输入区里的模型选择键。
 *
 * @param threadId 线程 ID;切换模型时按线程落库。
 * @param profileId 线程当前绑定的接入点 ID。
 * @param model 线程当前用的模型名。
 * @param disabled 进行中禁止切换(与抬头其他选择器同口径)。
 */
export function ModelSelector({
  threadId,
  profileId,
  model,
  disabled,
}: {
  threadId: string;
  profileId: string;
  model: string;
  disabled: boolean;
}) {
  const router = useRouter();
  const profiles = useAgentStore((state) => state.profiles);
  const patchThread = useAgentStore((state) => state.patchThread);
  const options = profiles.filter((profile) => profile.enabled);
  // 当前这组是否还能用:接入点被删/停用、或模型被移出启用列表后,选择键要如实提示,
  // 不能装作一切正常(AGENTS.md §4.1.1 不允许死状态)。
  const current = options.find(
    (profile) => profile.id === profileId && profile.models.includes(model),
  );
  // 同一个模型名出现在多个接入点下时,前面带上接入点名才分得清。
  const duplicated =
    options.filter((profile) => profile.models.includes(model)).length > 1;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <InputGroupButton
            type="button"
            size="sm"
            disabled={disabled}
            variant="ghost"
            className="h-7 min-w-0 max-w-44 shrink-0 gap-1 rounded-full px-2.5 text-[12px] font-medium text-dock-muted transition-colors hover:bg-foreground/5 hover:text-foreground"
            title={
              current
                ? `${current.label} · ${model}`
                : "当前模型已不可用,请重新选择"
            }
          />
        }
      >
        {/* 助手列可拖到 360px:模型名再长也只能截断,不能把发送键顶出屏;
            这枚键不让压 —— 「现在用的是哪个模型」比旁边的用量读数更要紧。 */}
        {current ? (
          <span className="min-w-0 truncate">
            {duplicated ? `${current.label} / ${model}` : model}
          </span>
        ) : (
          <span className="min-w-0 truncate text-destructive">
            <TriangleAlert data-icon="inline-start" />
            选择模型
          </span>
        )}
        <ChevronDown data-icon="inline-end" className="size-3 text-dock-faint" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>切换模型</DropdownMenuLabel>
          {current ? null : options.length > 0 ? (
            <DropdownMenuLabel className="text-destructive">
              这个对话原来用的模型已不在接入点里,请重新选择
            </DropdownMenuLabel>
          ) : (
            // 一个可用接入点都没有:菜单不能是空的,给出下一步而不是让人对着空列表。
            <DropdownMenuItem onClick={() => router.push("/settings/ai/models")}>
              还没有可用的模型,去「设置 → AI → 模型配置」添加
            </DropdownMenuItem>
          )}
          <DropdownMenuRadioGroup
            value={current ? valueOf(profileId, model) : ""}
            onValueChange={(value) => {
              const [nextProfileId, nextModel] = JSON.parse(String(value)) as [
                string,
                string,
              ];
              void patchThread(threadId, {
                selection: { profileId: nextProfileId, model: nextModel },
              });
            }}
          >
            {options.map((profile) => (
              <DropdownMenuGroup key={profile.id}>
                {options.length > 1 && (
                  <DropdownMenuLabel>{profile.label}</DropdownMenuLabel>
                )}
                {profile.models.map((item) => (
                  // 单选菜单选完就收起(Base UI 的单选项默认不收),不然选好模型后菜单还挡着输入区。
                  <DropdownMenuRadioItem
                    key={`${profile.id}\n${item}`}
                    value={valueOf(profile.id, item)}
                    closeOnClick
                  >
                    {item}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuGroup>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
