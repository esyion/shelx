/**
 * 「默认模型」字段:新对话用它起步(对话里可以随时换成别的)。
 *
 * 候选是「已启用 + 已保存密钥」的接入点及其启用的模型,按接入点分组;
 * 当前值来自后端算出的生效默认模型(没设过、或设过的已失效时,后端给第一个可用的)。
 */
"use client";

import { useState } from "react";
import type { AgentProfile } from "@/types";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { useAgentStore } from "@/stores/agent";

/** 一行候选的取值:接入点 ID 与模型名编码成一个字符串。 */
function valueOf(profileId: string, model: string): string {
  return JSON.stringify([profileId, model]);
}

/** 渲染默认模型字段。 */
export function DefaultModelField() {
  const profiles = useAgentStore((state) => state.profiles);
  const defaultModel = useAgentStore((state) => state.defaultModel);
  const setDefaultModel = useAgentStore((state) => state.setDefaultModel);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const options = profiles.filter(
    (profile: AgentProfile) =>
      profile.enabled && profile.hasKey && profile.models.length > 0,
  );
  const value = defaultModel
    ? valueOf(defaultModel.profileId, defaultModel.model)
    : "";

  /** 草稿态提交(选一下存一下),失败时把后端原文留在字段下,选择回滚到已生效的值。 */
  async function change(next: string): Promise<void> {
    const [profileId, model] = JSON.parse(next) as [string, string];
    setSaving(true);
    setFailure(null);
    try {
      if (!(await setDefaultModel({ profileId, model }))) {
        setFailure(useAgentStore.getState().error);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Field data-invalid={failure ? true : undefined}>
      <FieldLabel htmlFor="default-model">默认模型</FieldLabel>
      <NativeSelect
        id="default-model"
        value={value}
        disabled={options.length === 0 || saving}
        onChange={(event) => void change(event.target.value)}
      >
        {options.length === 0 && <option value="">还没有可用的模型</option>}
        {options.map((profile) => (
          <NativeSelectOptGroup key={profile.id} label={profile.label}>
            {profile.models.map((model) => (
              <NativeSelectOption
                key={model}
                value={valueOf(profile.id, model)}
              >
                {model}
              </NativeSelectOption>
            ))}
          </NativeSelectOptGroup>
        ))}
      </NativeSelect>
      <FieldDescription>
        {options.length === 0
          ? "先在下面添加一个接入点并勾选模型。"
          : "新对话用它起步;对话里可以随时换成别的模型。"}
      </FieldDescription>
      {failure && <FieldError>{failure}</FieldError>}
    </Field>
  );
}
