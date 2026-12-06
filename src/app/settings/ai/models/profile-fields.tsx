/**
 * 「新增 / 编辑接入点」弹窗里的表单字段(第 3 步):提供商条、套餐 / 地区切换、
 * 名称、密钥、请求地址、模型与启用开关。密钥只写不回显。
 *
 * 字段全是受控输入:草稿由父组件持有,这里只读与改写,不做任何 IPC。
 */
"use client";

import { ExternalLink } from "lucide-react";
import type { ProviderFamilyDto, ProviderVersionDto } from "@/types";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ProviderIcon } from "@/components/provider-icon";
import { openExternalUrl } from "@/app/api";
import type { RemoteModelDto } from "@/types";
import { ModelListEditor } from "./model-list-editor";
import {
  applyVersion,
  type ProfileDraft,
  versionName,
  versionsOf,
} from "./profile-draft";

/** 字段级错误(没有键 = 该字段无错)。 */
export type ProfileFormErrors = {
  label?: string;
  apiKey?: string;
  models?: string;
};

/** 表单字段的属性。 */
export type ProfileFieldsProps = {
  draft: ProfileDraft;
  /** 改写草稿的局部字段。 */
  onPatch: (patch: Partial<ProfileDraft>) => void;
  /** 回到「选择提供商」(预设条上的「更换」)。 */
  onReplace: () => void;
  /** 选中的提供商(自定义时为 `null`)。 */
  family: ProviderFamilyDto | null;
  /** 选中的版本(自定义时为 `null`)。 */
  version: ProviderVersionDto | null;
  /** 是否提交过(提交后才显示字段级错误)。 */
  submitted: boolean;
  /** 是否收起提供商的密钥提示(错误说明里已经写了同一段话时用)。 */
  hintHidden?: boolean;
  errors: ProfileFormErrors;
  /** 模型字段所需的列表状态与动作。 */
  models: {
    recommended: string[];
    canList: boolean;
    remote: RemoteModelDto[] | null;
    onFetch: () => void;
    fetching: boolean;
    fetchError: string | null;
    fetchBlockedReason: string | null;
  };
};

/** 取某维度的取值列表(去重保序;不分该维度时为空)。 */
function dimensionOf(
  versions: ProviderVersionDto[],
  key: "plan" | "region",
): string[] {
  const values = versions.map((version) => version[key]).filter(Boolean);
  return values.filter((value, index) => values.indexOf(value) === index);
}

/** 渲染第 3 步的表单字段。 */
export function ProfileFields({
  draft,
  onPatch,
  onReplace,
  family,
  version,
  submitted,
  errors,
  models,
  hintHidden = false,
}: ProfileFieldsProps) {
  const versions = family ? versionsOf(family, draft.protocol) : [];
  const plans = dimensionOf(versions, "plan");
  const regions = dimensionOf(versions, "region");

  /** 套餐 / 地区切换:换一个维度时尽量保住另一个维度当前的选择。 */
  function switchVersion(key: "plan" | "region", value: string): void {
    if (!family) return;
    const other: "plan" | "region" = key === "plan" ? "region" : "plan";
    const next =
      versions.find(
        (item) =>
          item[key] === value && item[other] === (version?.[other] ?? ""),
      ) ?? versions.find((item) => item[key] === value);
    if (!next || next.id === draft.versionId) return;
    const applied = applyVersion(draft, family, next, version ?? undefined);
    onPatch({
      versionId: applied.versionId,
      label: applied.label,
      baseUrl: applied.baseUrl,
      models: applied.models,
    });
  }

  const keyPage = version?.apiKeyUrl ?? family?.apiKeyUrl ?? "";
  const hint = family?.keyHint ?? null;

  return (
    <div className="flex flex-col gap-4">
      {/* 预设条(cc-switch 同款):名称 + 版本 + 端点 + 「更换」 */}
      <div className="flex items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2.5">
        <ProviderIcon
          familyId={family?.id ?? ""}
          label={family?.label ?? ""}
          fallback="自"
          size={32}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {family ? family.label : "自定义配置"}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {[
              version ? versionName(version) : "",
              draft.baseUrl.trim() || "官方地址",
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onReplace}>
          更换
        </Button>
      </div>

      {(plans.length > 1 || regions.length > 1) && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          {plans.length > 1 && (
            <Field orientation="horizontal" className="w-auto items-center">
              <FieldLabel className="w-auto text-muted-foreground">
                套餐
              </FieldLabel>
              <ToggleGroup
                variant="outline"
                size="sm"
                aria-label="套餐"
                className="flex-wrap"
                value={plans.filter((plan) => plan === version?.plan)}
                onValueChange={(value) => {
                  if (value[0]) switchVersion("plan", String(value[0]));
                }}
              >
                {plans.map((plan) => (
                  <ToggleGroupItem
                    key={plan}
                    value={plan}
                    className="px-2.5 text-xs"
                  >
                    {plan}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
          )}
          {regions.length > 1 && (
            <Field orientation="horizontal" className="w-auto items-center">
              <FieldLabel className="w-auto text-muted-foreground">
                地区
              </FieldLabel>
              <ToggleGroup
                variant="outline"
                size="sm"
                aria-label="地区"
                value={regions.filter((region) => region === version?.region)}
                onValueChange={(value) => {
                  if (value[0]) switchVersion("region", String(value[0]));
                }}
              >
                {regions.map((region) => (
                  <ToggleGroupItem
                    key={region}
                    value={region}
                    className="px-2.5 text-xs"
                  >
                    {region}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
          )}
        </div>
      )}

      {hint && !hintHidden && (
        <Alert>
          <AlertDescription className="text-xs leading-relaxed">
            {hint}
          </AlertDescription>
        </Alert>
      )}

      <Field data-invalid={submitted && errors.label ? true : undefined}>
        <FieldLabel htmlFor="profile-label">名称</FieldLabel>
        <Input
          id="profile-label"
          value={draft.label}
          onChange={(event) => onPatch({ label: event.target.value })}
          placeholder="给这个接入点起个名字"
          autoComplete="off"
        />
        {submitted && errors.label && <FieldError>{errors.label}</FieldError>}
      </Field>

      {family?.category === "local" ? (
        <Field>
          <FieldLabel>API 密钥</FieldLabel>
          <FieldDescription>
            本机服务不需要密钥,直接勾选模型即可。
          </FieldDescription>
        </Field>
      ) : (
        <Field data-invalid={submitted && errors.apiKey ? true : undefined}>
          <FieldLabel htmlFor="profile-key">API 密钥</FieldLabel>
          <div className="flex w-full items-center gap-2">
            <Input
              id="profile-key"
              type="password"
              value={draft.apiKey}
              onChange={(event) => onPatch({ apiKey: event.target.value })}
              placeholder={
                draft.id
                  ? "留空表示不改动已保存的密钥"
                  : "粘贴提供商给的 API 密钥"
              }
              autoComplete="off"
              spellCheck={false}
              className="w-auto flex-1"
            />
            {keyPage && (
              <Button
                type="button"
                variant="outline"
                className="shrink-0"
                onClick={() => void openExternalUrl(keyPage)}
              >
                <ExternalLink data-icon="inline-start" />
                获取 API 密钥
              </Button>
            )}
          </div>
          {submitted && errors.apiKey && (
            <FieldError>{errors.apiKey}</FieldError>
          )}
        </Field>
      )}

      <Field>
        <FieldLabel htmlFor="profile-url">请求地址</FieldLabel>
        <Input
          id="profile-url"
          value={draft.baseUrl}
          onChange={(event) =>
            // 改了地址就不是原先确认过的那个端点了:自定义 Responses 地址要重新测试。
            onPatch({ baseUrl: event.target.value, responsesVerified: false })
          }
          placeholder="留空使用官方默认地址"
          autoComplete="off"
          inputMode="url"
          spellCheck={false}
        />
        <FieldDescription>
          {family?.category === "local"
            ? "本机服务的地址;换成别的机器时改这里。"
            : family
              ? "已按提供商填好;只有走自建网关时才需要改。"
              : draft.protocol === "openai_responses"
                ? "填到版本号这一级,一般以 /v1 结尾;程序会在后面拼接 /responses。"
                : "填服务商文档给出的地址前缀;程序会在后面拼接 /v1/messages。"}
        </FieldDescription>
      </Field>

      <ModelListEditor
        value={draft.models}
        onChange={(next) => onPatch({ models: next })}
        recommended={models.recommended}
        canList={models.canList}
        remote={models.remote}
        onFetch={models.onFetch}
        fetching={models.fetching}
        fetchError={models.fetchError}
        fetchBlockedReason={models.fetchBlockedReason}
        invalid={submitted ? (errors.models ?? null) : null}
      />

      <Field orientation="horizontal">
        <Switch
          id="profile-enabled"
          checked={draft.enabled}
          onCheckedChange={(checked) => onPatch({ enabled: Boolean(checked) })}
        />
        <FieldLabel
          htmlFor="profile-enabled"
          className="w-auto shrink-0 whitespace-nowrap"
        >
          启用这个接入点
        </FieldLabel>
        <FieldDescription className="w-full">
          停用后对话里选不到它,已保存的密钥与模型都保留。
        </FieldDescription>
      </Field>
    </div>
  );
}
