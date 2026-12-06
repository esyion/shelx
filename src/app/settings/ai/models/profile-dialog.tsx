/**
 * 「新增 / 编辑接入点」弹窗,三步走(用户先选 API 格式,再选提供商):
 * 1. API 格式 —— Anthropic Messages 或 OpenAI Responses;
 * 2. 提供商 —— 内置提供商卡片(按格式过滤)+ 自定义;
 * 3. 表单 —— 名称、密钥、地址、模型(可从提供商拉取后勾选)。
 *
 * 选预设时地址与推荐模型自动带好,预设地址视为官方已知端点(免「测试连接」);
 * 只有自定义的 OpenAI Responses 地址必须先测试通过才能保存。密钥只写不回显;
 * 保存失败的原因留在弹窗里,输入不丢(AGENTS.md §4.1.1)。
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { CircleCheck, Loader2, Plug } from "lucide-react";
import type { ProtocolKind } from "@/types";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ServiceErrorText } from "@/components/service-error-text";
import { useAgentStore } from "@/stores/agent";
import {
  API_FORMAT,
  API_FORMAT_ORDER,
  CUSTOM_PROVIDER,
  applyVersion,
  draftEndpoint,
  draftToModelsRequest,
  draftToRequest,
  draftToTestRequest,
  type ProfileDraft,
  versionsOf,
} from "./profile-draft";
import { ProfileFields, type ProfileFormErrors } from "./profile-fields";
import { ProviderPicker } from "./provider-picker";

/** 弹窗的三步。 */
export type ProfileDialogStep = "format" | "provider" | "form";

/** 弹窗属性。 */
export type ProfileDialogProps = {
  /** 初始草稿(新增 = 空草稿;编辑 = 由已保存的接入点还原)。 */
  initial: ProfileDraft;
  /** 起始步骤:新增从「选 API 格式」开始,编辑直接进表单。 */
  initialStep: ProfileDialogStep;
  /** 每种格式下已有的接入点数(第 1 步卡片上显示)。 */
  counts: Record<ProtocolKind, number>;
  /** 关闭弹窗(取消或保存成功后)。 */
  onClose: () => void;
};

/** 本机服务不需要密钥:留空时写入一个占位值,请求头照发不影响使用。 */
const LOCAL_KEY_PLACEHOLDER = "local";

/**
 * 草稿当前该带的密钥。新增的本机服务留空时用占位值 —— 保存、拉列表、测试连接
 * 口径一致(回归:以前只有保存带占位值,新增的本地接入点拉列表、测试都会被要求先填密钥)。
 * 编辑时留空 = 沿用已保存的密钥,不能用占位值盖掉用户填过的真密钥。
 */
function keyFor(draft: ProfileDraft, keyOptional: boolean): string | null {
  if (keyOptional && draft.id === null && !draft.apiKey.trim()) {
    return LOCAL_KEY_PLACEHOLDER;
  }
  return draft.apiKey.trim() || null;
}

/** 校验草稿,返回字段级错误(提交后逐字段显示;全部通过时为空对象)。 */
export function validateDraft(
  draft: ProfileDraft,
  keyOptional: boolean,
): ProfileFormErrors {
  const errors: ProfileFormErrors = {};
  if (!draft.label.trim()) errors.label = "名称不能为空";
  if (!keyOptional && draft.id === null && !draft.apiKey.trim()) {
    errors.apiKey = "请填写 API 密钥(在提供商控制台创建)";
  }
  if (draft.models.length === 0) errors.models = "至少勾选一个模型";
  return errors;
}

/** 渲染「新增 / 编辑接入点」弹窗。 */
export function ProfileDialog({
  initial,
  initialStep,
  counts,
  onClose,
}: ProfileDialogProps) {
  const families = useAgentStore((state) => state.providerFamilies);
  const profileModels = useAgentStore((state) => state.profileModels);
  const fetchingModels = useAgentStore((state) => state.fetchingModels);
  const storeError = useAgentStore((state) => state.error);
  const fetchProfileModels = useAgentStore((state) => state.fetchProfileModels);
  const probeProfile = useAgentStore((state) => state.probeProfile);
  const saveProfile = useAgentStore((state) => state.saveProfile);
  const [draft, setDraft] = useState<ProfileDraft>(initial);
  const [step, setStep] = useState<ProfileDialogStep>(initialStep);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  /** 提交那一刻的字段错误:只在提交后聚焦一次,之后每敲一个字不再把焦点抢回去。 */
  const submittedErrors = useRef<ProfileFormErrors>({});
  /** 用户是否落在「自定义」上(新增时还没有落点,卡片不预选任何一家)。 */
  const [customSelected, setCustomSelected] = useState(
    initial.familyId === null && initial.baseUrl.trim() !== "",
  );
  /** 「测试连接」的结论(通过 / 未通过的原文都留在弹窗里,不只是一闪而过的 toast)。 */
  const [probe, setProbe] = useState<{ ok: boolean; message: string } | null>(
    null,
  );

  const family = families.find((item) => item.id === draft.familyId) ?? null;
  const version =
    family?.versions.find((item) => item.id === draft.versionId) ?? null;
  const endpoint = draftEndpoint(draft, families);
  const keyOptional = family?.category === "local";
  /** 自定义地址 = 没选提供商,或把预设地址改掉了。 */
  const needsProbe =
    draft.protocol === "openai_responses" &&
    endpoint === null &&
    !draft.responsesVerified;
  /** 新建且没填密钥(编辑态留空 = 用已保存的密钥)。 */
  const keyMissing = !keyOptional && draft.id === null && !draft.apiKey.trim();
  const errors = validateDraft(draft, keyOptional);
  /** 已经选过提供商或自定义:换人时可以不动已填内容回到表单。 */
  const canReturnToForm =
    draft.familyId !== null ||
    (customSelected && (draft.baseUrl.trim() !== "" || draft.models.length > 0));

  /** 提交后聚焦第一个出错控件,用户不用自己找哪里没填。 */
  useEffect(() => {
    if (!submitted) return;
    const current = submittedErrors.current;
    const first = current.label
      ? "profile-label"
      : current.apiKey
        ? "profile-key"
        : current.models
          ? "profile-models"
          : null;
    if (first) document.getElementById(first)?.focus();
  }, [submitted]);

  function patch(next: Partial<ProfileDraft>): void {
    setProbe(null);
    setDraft((current) => ({ ...current, ...next }));
  }

  /** 选提供商:预设带出地址与推荐模型;自定义清空地址从零填。
   *  再点一次已经选中的那家(或回到表单后又是它)不清空任何已填内容。 */
  function pick(familyId: string | null): void {
    if (familyId === null && draft.familyId === null && customSelected) {
      setStep("form");
      return;
    }
    if (familyId !== null && familyId === draft.familyId && draft.versionId) {
      setStep("form");
      return;
    }
    setModelsError(null);
    setProbe(null);
    if (familyId === null) {
      setCustomSelected(true);
      setDraft((current) => ({
        ...current,
        familyId: null,
        versionId: null,
        baseUrl: "",
        models: [],
        responsesVerified: false,
      }));
      setStep("form");
      return;
    }
    const picked = families.find((item) => item.id === familyId);
    const first = picked ? versionsOf(picked, draft.protocol)[0] : undefined;
    if (!picked || !first) return;
    setCustomSelected(false);
    setDraft((current) => {
      const previous = families.find((item) => item.id === current.familyId);
      const previousVersion = previous?.versions.find(
        (item) => item.id === current.versionId,
      );
      return applyVersion(current, picked, first, previousVersion);
    });
    setStep("form");
  }

  /** 拉模型列表:密钥与地址取自表单当前值;失败原文留在字段下,可重试。 */
  function fetchModels(): void {
    setModelsError(null);
    const refreshed =
      profileModels[`${draft.protocol}|${draft.baseUrl.trim()}`] !== undefined;
    fetchProfileModels(
      { ...draftToModelsRequest(draft), apiKey: keyFor(draft, keyOptional) },
      refreshed,
    ).catch(
      (error: unknown) => {
        setModelsError(error instanceof Error ? error.message : String(error));
      },
    );
  }

  /** 对表单当前值真发一次最小补全(不落库);通过即视为协议已确认。 */
  async function testConnection(): Promise<void> {
    setBusy(true);
    setProbe(null);
    try {
      const result = await probeProfile({
        ...draftToTestRequest(draft, draft.models[0]),
        apiKey: keyFor(draft, keyOptional),
      });
      if (!result) return;
      setProbe({ ok: result.supported, message: result.message });
      if (result.supported) {
        setDraft((current) => ({ ...current, responsesVerified: true }));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit(): Promise<void> {
    setSubmitted(true);
    submittedErrors.current = errors;
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    try {
      const request = {
        ...draftToRequest(draft),
        apiKey: keyFor(draft, keyOptional),
      };
      if ((await saveProfile(request)) !== null) onClose();
    } finally {
      setBusy(false);
    }
  }

  if (step === "format") {
    return (
      <div className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>新增接入点</DialogTitle>
          <DialogDescription>
            先选这家提供商用的 API 格式 ——
            它决定请求怎么发;不确定就看提供商文档里写的接口名。
          </DialogDescription>
        </DialogHeader>
        <ToggleGroup
          aria-label="API 格式"
          variant="outline"
          className="w-full flex-col items-stretch gap-2"
          value={[draft.protocol]}
          onValueChange={(value) => {
            if (value[0]) {
              setDraft((current) => ({
                ...current,
                protocol: value[0] as ProtocolKind,
              }));
            }
          }}
        >
          {API_FORMAT_ORDER.map((protocol) => (
            <ToggleGroupItem
              key={protocol}
              value={protocol}
              className="h-auto w-full flex-col items-start gap-1 whitespace-normal px-4 py-3 text-start"
            >
              <span className="text-sm font-medium">
                {API_FORMAT[protocol].label}
              </span>
              <span className="text-xs font-normal text-muted-foreground">
                {API_FORMAT[protocol].hint}
                {counts[protocol] > 0 &&
                  ` 已添加 ${counts[protocol]} 个接入点。`}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <DialogFooter>
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button type="button" size="sm" onClick={() => setStep("provider")}>
            下一步:选择提供商
          </Button>
        </DialogFooter>
      </div>
    );
  }

  if (step === "provider") {
    return (
      <div className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>选择提供商</DialogTitle>
          <DialogDescription>
            {API_FORMAT[draft.protocol].label}
            {" 格式 · 端点来自各家官方文档;列表里没有的选「自定义」。"}
          </DialogDescription>
        </DialogHeader>
        <ProviderPicker
          families={families.filter(
            (item) => versionsOf(item, draft.protocol).length > 0,
          )}
          protocol={draft.protocol}
          selectedFamilyId={
            draft.familyId ?? (customSelected ? CUSTOM_PROVIDER : "")
          }
          onPick={pick}
        />
        <DialogFooter>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setStep("format")}
          >
            上一步
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>
            取消
          </Button>
          {canReturnToForm && (
            <Button type="button" size="sm" onClick={() => setStep("form")}>
              返回表单
            </Button>
          )}
        </DialogFooter>
      </div>
    );
  }

  const remote =
    profileModels[`${draft.protocol}|${draft.baseUrl.trim()}`] ?? null;
  const testBlockReason = !draft.models.length
    ? "先勾选至少一个模型才能测试"
    : keyMissing
      ? "先填 API 密钥才能测试"
      : null;

  return (
    <div className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{draft.id ? "编辑接入点" : "新增接入点"}</DialogTitle>
        <DialogDescription>
          {API_FORMAT[draft.protocol].label}
          {" 格式 · 填好密钥、勾选模型即可使用;对话里可以随时切换模型。"}
        </DialogDescription>
      </DialogHeader>

      <ScrollArea className="max-h-[52vh] pe-2">
        <ProfileFields
          draft={draft}
          onPatch={patch}
          onReplace={() => setStep("provider")}
          family={family}
          version={version}
          // 测试失败时,错误说明里已经带了完整的出路,不再把同一段提示摆两遍。
          hintHidden={probe !== null && !probe.ok}
          submitted={submitted}
          errors={errors}
          models={{
            recommended: endpoint?.models ?? [],
            canList: endpoint ? endpoint.modelsUrl !== null : true,
            remote,
            onFetch: fetchModels,
            fetching: fetchingModels,
            fetchError: modelsError,
            fetchBlockedReason: keyMissing ? "先填 API 密钥才能获取列表" : null,
          }}
        />
      </ScrollArea>

      {probe && (
        <Alert variant={probe.ok ? "default" : "destructive"}>
          {probe.ok && <CircleCheck data-icon="inline-start" />}
          <AlertDescription>
            {probe.ok ? (
              `连接正常:${probe.message}`
            ) : (
              <ServiceErrorText text={probe.message} />
            )}
          </AlertDescription>
        </Alert>
      )}
      {storeError && (
        <Alert variant="destructive">
          <AlertDescription>
            <ServiceErrorText text={storeError} />
          </AlertDescription>
        </Alert>
      )}
      {needsProbe && !probe?.ok && (
        <Alert>
          <AlertDescription>
            自定义的 OpenAI Responses 地址要先点「测试连接」,通过后才能保存。
          </AlertDescription>
        </Alert>
      )}

      <DialogFooter>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || testBlockReason !== null}
          title={testBlockReason ?? "用当前选中的第一个模型真发一次最小请求"}
          onClick={() => void testConnection()}
        >
          {busy ? (
            <Loader2 className="animate-spin" data-icon="inline-start" />
          ) : (
            <Plug data-icon="inline-start" />
          )}
          测试连接
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          取消
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={busy || needsProbe}
          title={needsProbe ? "先「测试连接」确认这个地址" : undefined}
          onClick={() => void submit()}
        >
          {draft.id ? "保存修改" : "添加接入点"}
        </Button>
      </DialogFooter>
    </div>
  );
}
