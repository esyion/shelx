/**
 * 「新增/编辑接入点」弹窗(cc-switch 式两步):第 1 步选提供商(内置预设
 * + 自定义),第 2 步填名称、模型(下拉/手输)、密钥与 token 覆盖。
 * 选预设时协议与地址自动带出且视为官方已知地址(免「测试并确认协议」);
 * 只有自定义 Responses 地址仍要先探测。密钥只写不回显。
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import type {
  TestProfileRequestDto,
  UpsertProfileRequestDto,
} from "@/types";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAgentStore } from "@/stores/agent";
import {
  applyPresetToDraft,
  buildProfileSchema,
  CUSTOM_PROVIDER_ID,
  draftToModelsRequest,
  draftToRequest,
  draftToTestRequest,
  formatTokens,
  matchPreset,
  type ProfileFormValues,
} from "./profile-draft";
import { ProfileFields } from "./profile-fields";
import { ProviderPicker } from "./provider-picker";

/** 数据层公开类型与映射(列表启停也用),保持模块单一出口。 */
export {
  blankDraft,
  draftFromProfile,
  draftToRequest,
  matchPreset,
  type ProfileFormValues,
} from "./profile-draft";

/** 弹窗内的异步动作,由页面接 store(表单不直接碰 IPC)。 */
export type ProfileFormActions = {
  /** 保存;成功返回 true,表单随之请求关闭弹窗。 */
  save: (request: UpsertProfileRequestDto) => Promise<boolean>;
  /** 对表单当前值直接探测(不落库);true = 支持要求的协议。 */
  probe: (request: TestProfileRequestDto) => Promise<boolean>;
};

/** 弹窗表单属性。 */
export type ProfileFormProps = {
  /** 初始值(新增空草稿或由已有配置填入);弹窗每次打开都按它重挂表单。 */
  initialValues: ProfileFormValues;
  /** 保存/探测进行中(两个动作共用,页脚按钮一并禁用)。 */
  busy: boolean;
  /** store 层错误原文(保存/探测失败的原因,弹窗内可见,不用固定文案吞错)。 */
  storeError: string | null;
  /** 异步动作。 */
  actions: ProfileFormActions;
  /** 关闭弹窗(取消或保存成功后由表单请求)。 */
  onClose: () => void;
};

/** 渲染「新增/编辑接入点」弹窗的两步内容。 */
export function ProfileForm({
  initialValues,
  busy,
  storeError,
  actions,
  onClose,
}: ProfileFormProps) {
  /** 协议候选、token 区间、预设表与目录/列表缓存都来自 store(AGENTS.md §5)。 */
  const enums = useAgentStore((state) => state.enums);
  const presets = useAgentStore((state) => state.providerPresets);
  const lookupModelWindow = useAgentStore((state) => state.lookupModelWindow);
  const modelWindows = useAgentStore((state) => state.modelWindows);
  const profileModels = useAgentStore((state) => state.profileModels);
  const fetchingModels = useAgentStore((state) => state.fetchingModels);
  const fetchProfileModels = useAgentStore((state) => state.fetchProfileModels);
  const { protocols, profileLimits: limits } = enums;

  /** 编辑态(已有 presetId)直接进表单;新增从「选择提供商」开始。 */
  const [step, setStep] = useState<"pick" | "form">(
    initialValues.presetId ? "form" : "pick",
  );
  /** 模型列表拉取失败原因(只活在弹窗里,重试即清)。 */
  const [modelsError, setModelsError] = useState<string | null>(null);

  const schema = useMemo(
    () => buildProfileSchema(limits, presets),
    [limits, presets],
  );
  const form = useForm<ProfileFormValues>({
    resolver: zodResolver(schema),
    defaultValues: initialValues,
  });
  const { formState, getValues, handleSubmit, reset, setFocus, setValue } = form;
  /** 订阅全表:模型名驱动目录提示,当前值驱动「为什么不能保存」。 */
  const values = form.watch();

  /** 选提供商:预设带出协议/地址/默认模型,自定义直接进步填。 */
  function pick(presetId: string): void {
    setModelsError(null);
    const current = getValues();
    if (presetId === CUSTOM_PROVIDER_ID) {
      // 预设带出的「已确认」不能跟着进自定义:自建 Responses 地址仍须先探测。
      reset({
        ...current,
        presetId: CUSTOM_PROVIDER_ID,
        responsesVerified: false,
      });
      setStep("form");
      return;
    }
    const preset = presets.find((item) => item.id === presetId);
    if (!preset) return;
    // 名称还是上一个预设带出的(或为空)时才跟随换名;手改过的不动。
    const previous = presets.find((item) => item.id === current.presetId);
    const labelFromPreset =
      !current.label.trim() || current.label === previous?.label;
    reset(applyPresetToDraft(labelFromPreset ? { ...current, label: "" } : current, preset));
    setStep("form");
  }

  /** 契约区间没到位(进页首帧)前不开放动作,避免拿 0 当档位。 */
  const limitsReady = limits.contextWindow.max > 0;
  /** 全表按 schema 复算:保存按钮的禁用原因与字段行内错误同出一处。 */
  const issues = useMemo(() => {
    const result = schema.safeParse(values);
    return result.success ? [] : result.error.issues;
  }, [schema, values]);
  const issueMessage = (path: string) =>
    issues.find((issue) => issue.path[0] === path)?.message;
  const saveBlockReason = limitsReady
    ? issues[0]?.message
    : "模型配置还在加载,稍候再试";

  const preset = presets.find((item) => item.id === values.presetId);
  const isCustom = values.presetId === CUSTOM_PROVIDER_ID;
  /** 预设地址 = 官方已知端点(免探测);自定义地址才需要「已确认」。 */
  const verified =
    values.responsesVerified ||
    matchPreset(presets, values.protocol, values.baseUrl) !== undefined;
  const needsProbe =
    isCustom &&
    values.protocol === "openai_responses" &&
    values.baseUrl.trim().length > 0 &&
    !verified;

  const modelKey = values.model.trim().toLowerCase();
  /** `undefined` = 还没查过;`known === false` = 目录没有这条模型;否则是目录里的事实。 */
  const catalog = modelKey ? modelWindows[modelKey] : undefined;
  const windowHint =
    !modelKey || catalog === undefined
      ? "留空则用模型目录里的窗口;目录没有这条模型时必须手填。"
      : catalog?.contextWindow
        ? `目录里是 ${formatTokens(catalog.contextWindow)} tokens,留空就用这个数。`
        : "模型目录没有这条记录,窗口需要你填。";

  /** 模型名变化就去目录查窗口(同名只查一次;缓存见 store)。 */
  useEffect(() => {
    if (modelKey) void lookupModelWindow(modelKey);
  }, [modelKey, lookupModelWindow]);

  /** 校验并保存;成功关闭弹窗,失败把后端原因留在弹窗里(storeError)。 */
  const submit = handleSubmit(async (formValues) => {
    const saved = await actions.save(draftToRequest(formValues, presets));
    if (saved) onClose();
  });

  /**
   * 直接对表单当前值探测(不落库);支持则翻亮「协议确认」,保存解锁。
   * 探测只要求模型名(密钥编辑态可回落已存的),不跑整表校验。
   */
  async function probe(): Promise<void> {
    const current = getValues();
    if (!current.model.trim()) {
      setFocus("model");
      return;
    }
    const supported = await actions.probe(draftToTestRequest(current));
    if (supported) {
      setValue("responsesVerified", true, { shouldValidate: true });
    }
  }

  /** 拉模型列表:密钥与端点来自表单当前值;失败原文留在字段下。
   * 已拉过的这次是「刷新」(force),没拉过的是首次获取(吃缓存去重)。 */
  async function fetchModels(): Promise<void> {
    setModelsError(null);
    const refreshed = models !== null;
    try {
      await fetchProfileModels(draftToModelsRequest(getValues()), refreshed);
    } catch (error) {
      setModelsError(error instanceof Error ? error.message : String(error));
    }
  }

  const modelsKey = `${values.protocol}|${values.baseUrl.trim()}`;
  const models = profileModels[modelsKey] ?? null;
  /** 拉列表的前置:新建态要先填密钥(编辑态可回落已存)。 */
  const fetchBlockReason = !limitsReady
    ? "模型配置还在加载,稍候再试"
    : initialValues.id === null && !values.apiKey.trim()
      ? "先填 API 密钥才能获取列表"
      : null;

  if (step === "pick") {
    return (
      <div className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>选择提供商</DialogTitle>
          <DialogDescription>
            内置端点来自各家官方文档;选「自定义」手填协议与地址。
          </DialogDescription>
        </DialogHeader>
        <ProviderPicker
          presets={presets}
          selectedPresetId={values.presetId}
          onPick={pick}
        />
        <DialogFooter>
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>
            取消
          </Button>
        </DialogFooter>
      </div>
    );
  }
  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>{initialValues.id ? "编辑接入点" : "新增接入点"}</DialogTitle>
        <DialogDescription>
          选好提供商后只需要填密钥和模型;对话中可在会话标题栏随时切换。
        </DialogDescription>
      </DialogHeader>

      {/* 预设条(cc-switch 同款):图标 + 名称 + 端点 + 「更换」 */}
      <div className="flex items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-background text-sm font-semibold">
          {preset ? preset.label.slice(0, 1) : "自"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {preset ? preset.label : "自定义配置"}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {preset
              ? (preset.baseUrl ?? "官方地址")
              : values.baseUrl.trim() || "手填协议与接入点地址"}
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={() => setStep("pick")}>
          更换
        </Button>
      </div>

      <ProfileFields
        form={form}
        issueMessage={issueMessage}
        submitted={formState.isSubmitted}
        isCustom={isCustom}
        presetBaseUrl={preset?.baseUrl ?? null}
        presetWebsite={preset?.website ?? null}
        protocols={protocols}
        needsProbe={needsProbe}
        verified={verified}
        catalog={
          catalog && catalog.known
            ? {
                contextWindow: catalog.contextWindow ?? null,
                maxOutputTokens: catalog.maxOutputTokens ?? null,
              }
            : null
        }
        windowHint={windowHint}
        models={models}
        modelsError={modelsError}
        fetchingModels={fetchingModels}
        fetchBlockReason={fetchBlockReason}
        onFetchModels={() => void fetchModels()}
        apiKeyPlaceholder={initialValues.id ? "留空表示不改动密钥" : "API 密钥"}
      />

      {storeError && (
        <Alert variant="destructive">
          <AlertDescription>{storeError}</AlertDescription>
        </Alert>
      )}

      <DialogFooter>
        {needsProbe && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void probe()}
            disabled={busy}
          >
            测试并确认协议
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          取消
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={busy || saveBlockReason !== undefined}
          title={saveBlockReason ?? undefined}
        >
          {initialValues.id ? "保存修改" : "新增接入点"}
        </Button>
      </DialogFooter>
    </form>
  );
}
