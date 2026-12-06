/**
 * 模型设置(设置 → AI → 模型)主体:API 格式切换、默认模型、接入点列表与新增 / 编辑弹窗。
 *
 * 一个接入点 = 一家提供商的一把密钥 + 勾选的若干模型。页面顶部按 API 格式分流
 * (用户先关心「这家用哪种格式」),默认模型单独一行,列表看状态、启停、删除;
 * 新增走三步弹窗(格式 → 提供商 → 表单)。删除的连带后果在确认框里说清。
 */
"use client";

import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import type { AgentProfile, ProtocolKind } from "@/types";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { ServiceErrorText } from "@/components/service-error-text";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAgentStore } from "@/stores/agent";
import { DefaultModelField } from "./default-model-field";
import { ProfileDialog, type ProfileDialogStep } from "./profile-dialog";
import {
  API_FORMAT,
  API_FORMAT_ORDER,
  draftFromProfile,
  profileToUpdateRequest,
  type ProfileDraft,
} from "./profile-draft";

/** 新增时的空草稿(从某一格式起步)。 */
function blankDraft(protocol: ProtocolKind): ProfileDraft {
  return {
    id: null,
    familyId: null,
    versionId: null,
    protocol,
    label: "",
    baseUrl: "",
    apiKey: "",
    enabled: true,
    models: [],
    responsesVerified: false,
  };
}

/** 卡片上最多列出几个模型,其余折叠成「+N」。 */
const MODELS_SHOWN = 6;

/** 模型设置主体。 */
export function ModelsSettings() {
  const profiles = useAgentStore((state) => state.profiles);
  const families = useAgentStore((state) => state.providerFamilies);
  const defaultModel = useAgentStore((state) => state.defaultModel);
  const error = useAgentStore((state) => state.error);
  const dismissError = useAgentStore((state) => state.dismissError);
  const saveProfile = useAgentStore((state) => state.saveProfile);
  const removeProfile = useAgentStore((state) => state.removeProfile);
  /** 用户在页面上手动切过的格式;没切过时跟随默认模型所在接入点的格式。 */
  const [picked, setPicked] = useState<ProtocolKind | null>(null);
  const [dialog, setDialog] = useState<{
    draft: ProfileDraft;
    step: ProfileDialogStep;
  } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AgentProfile | null>(null);

  const counts = API_FORMAT_ORDER.reduce(
    (total, protocol) => ({
      ...total,
      [protocol]: profiles.filter((profile) => profile.protocol === protocol)
        .length,
    }),
    {} as Record<ProtocolKind, number>,
  );
  const followFormat =
    profiles.find((profile) => profile.id === defaultModel?.profileId)
      ?.protocol ??
    profiles[0]?.protocol ??
    "anthropic_messages";
  const format = picked ?? followFormat;
  const shown = profiles.filter((profile) => profile.protocol === format);

  function openAdd(): void {
    dismissError();
    setDialog({ draft: blankDraft(format), step: "format" });
  }

  function openEdit(profile: AgentProfile): void {
    dismissError();
    setDialog({ draft: draftFromProfile(profile, families), step: "form" });
  }

  /** 启停开关:只改 enabled,密钥留空 = 不改动。 */
  async function toggle(
    profile: AgentProfile,
    enabled: boolean,
  ): Promise<void> {
    await saveProfile(profileToUpdateRequest(profile, { enabled }));
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
        <ToggleGroup
          aria-label="API 格式"
          variant="outline"
          value={[format]}
          onValueChange={(value) => {
            if (value[0]) setPicked(value[0] as ProtocolKind);
          }}
        >
          {API_FORMAT_ORDER.map((protocol) => (
            <ToggleGroupItem key={protocol} value={protocol} className="px-3">
              {API_FORMAT[protocol].label}
              <span className="text-xs text-muted-foreground tabular-nums">
                {counts[protocol]}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">
          {API_FORMAT[format].hint}
        </p>
        <DefaultModelField />
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>
            <ServiceErrorText text={error} />
          </AlertDescription>
          <AlertAction>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={dismissError}
            >
              知道了
            </Button>
          </AlertAction>
        </Alert>
      )}

      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">
          {API_FORMAT[format].label} 格式的接入点
          <span className="ms-2 text-xs font-normal text-muted-foreground tabular-nums">
            {shown.length} 个
          </span>
        </h3>
        <Button type="button" size="sm" onClick={openAdd}>
          <Plus data-icon="inline-start" />
          添加接入点
        </Button>
      </div>

      {shown.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Plus />
            </EmptyMedia>
            <EmptyTitle>还没有这个格式的接入点</EmptyTitle>
            <EmptyDescription>
              选好提供商、贴上密钥、勾选模型就能用;内置了常用提供商的端点,不用手填地址。
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button type="button" size="sm" onClick={openAdd}>
              <Plus data-icon="inline-start" />
              添加接入点
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ItemGroup className="gap-2">
          {shown.map((profile) => (
            <Item key={profile.id} size="default" className="items-start">
              <ItemContent className="min-w-0 gap-1.5">
                <ItemTitle className="flex flex-wrap items-center gap-2 text-sm">
                  {profile.label}
                  {!profile.enabled && (
                    <Badge variant="secondary">已停用</Badge>
                  )}
                  {profile.enabled && !profile.hasKey && (
                    <Badge variant="destructive">未保存密钥</Badge>
                  )}
                </ItemTitle>
                <ItemDescription className="truncate font-mono text-xs">
                  {profile.baseUrl ?? "官方默认地址"}
                </ItemDescription>
                <div className="flex flex-wrap gap-1">
                  {profile.models.slice(0, MODELS_SHOWN).map((model) => (
                    <Badge
                      key={model}
                      variant="outline"
                      className="font-mono text-xs"
                    >
                      {model}
                    </Badge>
                  ))}
                  {profile.models.length > MODELS_SHOWN && (
                    <Badge variant="outline" className="text-xs">
                      +{profile.models.length - MODELS_SHOWN}
                    </Badge>
                  )}
                </div>
              </ItemContent>
              <ItemActions className="shrink-0">
                <Switch
                  aria-label={`启用 ${profile.label}`}
                  checked={profile.enabled}
                  onCheckedChange={(checked) =>
                    void toggle(profile, Boolean(checked))
                  }
                />
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`编辑 ${profile.label}`}
                  title="编辑"
                  onClick={() => openEdit(profile)}
                >
                  <Pencil />
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`删除 ${profile.label}`}
                  title="删除"
                  onClick={() => setPendingDelete(profile)}
                >
                  <Trash2 />
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}

      <Dialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDialog(null);
            dismissError();
          }
        }}
      >
        {dialog && (
          <DialogContent className="sm:max-w-2xl">
            <ProfileDialog
              key={dialog.draft.id ?? "new"}
              initial={dialog.draft}
              initialStep={dialog.step}
              counts={counts}
              onClose={() => {
                setDialog(null);
                dismissError();
              }}
            />
          </DialogContent>
        )}
      </Dialog>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              删除接入点「{pendingDelete?.label}」?
            </AlertDialogTitle>
            <AlertDialogDescription>
              会一并清除这个接入点保存的密钥,无法恢复;用它发起的对话会保留,但需要重新选择模型才能继续;
              如果它是默认模型,默认会自动换成第一个可用的模型。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (pendingDelete) void removeProfile(pendingDelete.id);
                setPendingDelete(null);
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
