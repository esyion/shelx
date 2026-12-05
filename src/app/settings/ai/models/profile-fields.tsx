/**
 * 接入点表单的字段区(第 2 步的表单体):名称、模型选择、token 覆盖、
 * 密钥、自定义协议/地址与启停。字段级错误就地显示;zod 文案与保存按钮
 * 的禁用原因同出一处 schema。预设态隐藏协议与地址(已由预设带出),
 * 自定义态才显示并保留「测试并确认协议」前置。
 */
"use client";

import { Controller, type UseFormReturn } from "react-hook-form";
import { ExternalLink } from "lucide-react";
import type { ProtocolKind, RemoteModelDto } from "@/types";
import { Badge } from "@/components/ui/badge";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Switch } from "@/components/ui/switch";
import { PROTOCOL_DISPLAY } from "@/lib/agent-events";
import { formatTokens, type ProfileFormValues } from "./profile-draft";
import { ModelPicker } from "./model-picker";

/** 字段区属性(全部由 `ProfileForm` 推导后传入)。 */
export type ProfileFieldsProps = {
  /** react-hook-form 句柄。 */
  form: UseFormReturn<ProfileFormValues>;
  /** 行内校验错误文案取值函数。 */
  issueMessage: (path: string) => string | undefined;
  /** 是否已提交过(控制行内错误的首显时机)。 */
  submitted: boolean;
  /** 自定义模式(非内置预设)。 */
  isCustom: boolean;
  /** 命中的内置预设(自定义为 null)。 */
  presetBaseUrl: string | null;
  /** 预设密钥页(「获取密钥」链接)。 */
  presetWebsite: string | null;
  /** 协议候选(后端枚举)。 */
  protocols: ProtocolKind[];
  /** 自定义 Responses 地址是否仍需探测。 */
  needsProbe: boolean;
  /** 自定义地址是否已确认支持协议。 */
  verified: boolean;
  /** 模型目录事实(窗口提示与占位)。 */
  catalog: { contextWindow: number | null; maxOutputTokens: number | null } | null;
  /** 窗口提示文案。 */
  windowHint: string;
  /** 已拉到的模型列表;null = 还没拉过。 */
  models: RemoteModelDto[] | null;
  /** 模型列表拉取失败原因。 */
  modelsError: string | null;
  /** 列表拉取进行中。 */
  fetchingModels: boolean;
  /** 「获取列表」的前置说明;null = 可用。 */
  fetchBlockReason: string | null;
  /** 拉取模型列表。 */
  onFetchModels: () => void;
  /** 密钥占位文案(编辑态提示可留空)。 */
  apiKeyPlaceholder: string;
};

/** 渲染表单的全部字段(不含标题、预设条与页脚)。 */
export function ProfileFields({
  form,
  issueMessage,
  submitted,
  isCustom,
  presetBaseUrl,
  presetWebsite,
  protocols,
  needsProbe,
  verified,
  catalog,
  windowHint,
  models,
  modelsError,
  fetchingModels,
  fetchBlockReason,
  onFetchModels,
  apiKeyPlaceholder,
}: ProfileFieldsProps) {
  const { control } = form;
  const values = form.watch();

  return (
    <FieldGroup className="gap-4">
      <Controller
        name="label"
        control={control}
        render={({ field, fieldState }) => (
          <Field>
            <FieldLabel htmlFor="profile-label">名称</FieldLabel>
            <Input
              {...field}
              id="profile-label"
              aria-invalid={Boolean(issueMessage("label"))}
              placeholder={presetBaseUrl ?? "例如「公司网关」"}
              autoComplete="off"
            />
            {(fieldState.isDirty || submitted) && (
              <FieldError>{issueMessage("label")}</FieldError>
            )}
          </Field>
        )}
      />

      {isCustom && (
        <Controller
          name="protocol"
          control={control}
          render={({ field }) => (
            <Field>
              <FieldLabel htmlFor="profile-protocol">协议</FieldLabel>
              <NativeSelect
                id="profile-protocol"
                value={field.value}
                onChange={(event) =>
                  field.onChange(event.target.value as ProtocolKind)
                }
                onBlur={field.onBlur}
                name={field.name}
              >
                {protocols.map((protocol) => (
                  <NativeSelectOption key={protocol} value={protocol}>
                    {PROTOCOL_DISPLAY[protocol].label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription>只支持这两种新协议,旧协议没有选项。</FieldDescription>
            </Field>
          )}
        />
      )}

      <Controller
        name="model"
        control={control}
        render={({ field, fieldState }) => (
          <Field>
            <FieldLabel>模型名</FieldLabel>
            <ModelPicker
              value={field.value}
              onChange={field.onChange}
              models={models}
              onFetch={onFetchModels}
              fetching={fetchingModels}
              error={modelsError}
              fetchDisabled={Boolean(fetchBlockReason)}
              invalid={Boolean(issueMessage("model"))}
            />
            {(fieldState.isDirty || submitted) && issueMessage("model") && (
              <FieldError>{issueMessage("model")}</FieldError>
            )}
            <FieldDescription>
              {fetchBlockReason ?? "获取列表后下拉选择;列表里没有的也可以手填。"}
            </FieldDescription>
          </Field>
        )}
      />

      <Controller
        name="contextWindow"
        control={control}
        render={({ field, fieldState }) => (
          <Field>
            <FieldLabel htmlFor="profile-window">上下文窗口</FieldLabel>
            <Input
              {...field}
              id="profile-window"
              inputMode="numeric"
              aria-invalid={Boolean(issueMessage("contextWindow"))}
              placeholder={
                catalog?.contextWindow
                  ? formatTokens(catalog.contextWindow)
                  : "例如 1,000,000"
              }
            />
            <FieldDescription>{windowHint}</FieldDescription>
            {(fieldState.isDirty || submitted) && (
              <FieldError>{issueMessage("contextWindow")}</FieldError>
            )}
          </Field>
        )}
      />

      <Controller
        name="maxOutputTokens"
        control={control}
        render={({ field, fieldState }) => (
          <Field>
            <FieldLabel htmlFor="profile-output">单次回复上限</FieldLabel>
            <Input
              {...field}
              id="profile-output"
              inputMode="numeric"
              aria-invalid={Boolean(issueMessage("maxOutputTokens"))}
              placeholder={
                catalog?.maxOutputTokens
                  ? formatTokens(catalog.maxOutputTokens)
                  : "例如 8,192"
              }
            />
            <FieldDescription>模型一次回复最多写多少 tokens;留空用目录值。</FieldDescription>
            {(fieldState.isDirty || submitted) && (
              <FieldError>{issueMessage("maxOutputTokens")}</FieldError>
            )}
          </Field>
        )}
      />

      <Controller
        name="apiKey"
        control={control}
        render={({ field }) => (
          <Field>
            <FieldLabel htmlFor="profile-key">API 密钥</FieldLabel>
            <Input
              {...field}
              id="profile-key"
              type="password"
              placeholder={apiKeyPlaceholder}
              autoComplete="new-password"
            />
            <FieldDescription className="flex items-center gap-1">
              <span>密钥只存系统安全存储,不会写进日志、备份或同步到别处。</span>
              {presetWebsite && (
                <a
                  href={presetWebsite}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-primary underline-offset-2 hover:underline"
                >
                  获取密钥
                  <ExternalLink className="size-3" />
                </a>
              )}
            </FieldDescription>
          </Field>
        )}
      />

      {isCustom && (
        <Controller
          name="baseUrl"
          control={control}
          render={({ field }) => (
            <Field>
              <FieldLabel htmlFor="profile-base-url">自建接入点地址</FieldLabel>
              <Input
                {...field}
                id="profile-base-url"
                aria-invalid={Boolean(issueMessage("baseUrl"))}
                placeholder="留空用官方地址"
                autoComplete="off"
              />
              <FieldDescription>
                Anthropic 端点以 /anthropic 类前缀结尾,OpenAI 端点以 /v1 结尾。
              </FieldDescription>
              {values.protocol === "openai_responses" &&
                values.baseUrl.trim().length > 0 && (
                  <FieldDescription className="flex items-center gap-2">
                    <Badge variant={verified ? "secondary" : "outline"}>
                      {verified ? "已通过测试" : "未确认"}
                    </Badge>
                    {verified ? "自建端点已确认支持 Responses,可以保存。" : null}
                  </FieldDescription>
                )}
              {needsProbe && <FieldError>{issueMessage("baseUrl")}</FieldError>}
            </Field>
          )}
        />
      )}

      <Controller
        name="enabled"
        control={control}
        render={({ field }) => (
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor="profile-enabled">启用该接入点</FieldLabel>
              <FieldDescription>停用后对话里选不到这个接入点。</FieldDescription>
            </FieldContent>
            <Switch
              id="profile-enabled"
              name={field.name}
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          </Field>
        )}
      />
    </FieldGroup>
  );
}
