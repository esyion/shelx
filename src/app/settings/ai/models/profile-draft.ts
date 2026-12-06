/**
 * 接入点表单的草稿与映射(纯函数,不碰 IPC)。
 *
 * 结构照 cc-switch:先选 API 格式,再选提供商(厂商一家一行),「套餐 × 地区」
 * 是提供商的版本;选中的版本把地址与推荐模型带进草稿。字段名与取值只来自
 * 后端生成物(AGENTS.md §5),这里只做形状转换与中文文案拼接。
 */
import type {
  AgentProfile,
  ListModelsRequestDto,
  PresetCategory,
  ProviderEndpointDto,
  ProviderFamilyDto,
  ProviderVersionDto,
  ProtocolKind,
  TestProfileRequestDto,
  UpsertProfileRequestDto,
} from "@/types";

/** API 格式的中文主文案与一句人话说明(枚举原值不出现在界面正文)。 */
export const API_FORMAT: Record<ProtocolKind, { label: string; hint: string }> =
  {
    anthropic_messages: {
      label: "Anthropic Messages",
      hint: "Claude 兼容端点用的格式;国内多数厂商也同时提供。",
    },
    openai_responses: {
      label: "OpenAI Responses",
      hint: "OpenAI 的新版接口;Codex 一类客户端用的格式。",
    },
  };

/** 两种格式的展示顺序(先 Anthropic:国内厂商对它支持最普遍)。 */
export const API_FORMAT_ORDER: ProtocolKind[] = [
  "anthropic_messages",
  "openai_responses",
];

/** 提供商分类的中文文案(取值来自后端枚举,改枚举这里会编译失败)。 */
export const CATEGORY_LABEL: Record<PresetCategory, string> = {
  vendor: "模型厂商",
  platform: "第三方平台",
  cloud: "云服务商",
  local: "本地",
};

/** 「自定义」在提供商列表里的标识(手填地址;不属于任何一家提供商)。 */
export const CUSTOM_PROVIDER = "custom";

/** 接入点表单草稿。 */
export type ProfileDraft = {
  /** 已有接入点的 ID;新增为 `null`。 */
  id: string | null;
  /** 提供商 ID;`null` = 自定义。 */
  familyId: string | null;
  /** 提供商下的版本 ID(套餐 × 地区);自定义为 `null`。 */
  versionId: string | null;
  /** API 格式。 */
  protocol: ProtocolKind;
  /** 名称。 */
  label: string;
  /** 请求地址;空串 = 官方默认地址。 */
  baseUrl: string;
  /** 本轮填写的密钥(编辑态留空 = 不改动;永不回显)。 */
  apiKey: string;
  /** 是否启用。 */
  enabled: boolean;
  /** 这个接入点启用的模型。 */
  models: string[];
  /** 自定义地址是否已通过「测试连接」确认。 */
  responsesVerified: boolean;
};

/** 版本的人话名字:「套餐 · 地区」,不分的维度不出现;两者都不分时为空串。 */
export function versionName(version: ProviderVersionDto): string {
  return [version.plan, version.region].filter(Boolean).join(" · ");
}

/** 地址比较口径:去首尾空白与尾部斜杠、不分大小写。 */
function sameUrl(left: string, right: string): boolean {
  const norm = (value: string) =>
    value.trim().replace(/\/+$/, "").toLowerCase();
  return (
    left.trim() !== "" && right.trim() !== "" && norm(left) === norm(right)
  );
}

/** 取某版本在某种格式下的落点。 */
export function endpointOf(
  version: ProviderVersionDto,
  protocol: ProtocolKind,
): ProviderEndpointDto | null {
  return protocol === "anthropic_messages"
    ? version.anthropic
    : version.responses;
}

/** 某家提供商在某种格式下提供的版本(界面按用户先选的格式过滤)。 */
export function versionsOf(
  family: ProviderFamilyDto,
  protocol: ProtocolKind,
): ProviderVersionDto[] {
  return family.versions.filter(
    (version) => endpointOf(version, protocol) !== null,
  );
}

/** 搜索是否命中:名称、别名、官网域名任一包含关键词(不分大小写)。 */
export function familyMatches(
  family: ProviderFamilyDto,
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [family.label, family.aliases, family.website]
    .join(" ")
    .toLowerCase()
    .includes(needle);
}

/** 地址对应的落点地址文本(官方默认返回空串)。 */
function endpointBase(endpoint: ProviderEndpointDto | null): string {
  return endpoint?.baseUrl ?? "";
}

/** 把一个版本带进草稿:地址与推荐模型跟着版本走;名称仍是空的或仍等于上一个版本的自动名时跟随换名。 */
export function applyVersion(
  draft: ProfileDraft,
  family: ProviderFamilyDto,
  version: ProviderVersionDto,
  previousVersion?: ProviderVersionDto,
): ProfileDraft {
  const endpoint = endpointOf(version, draft.protocol);
  const autoLabel = (item: ProviderVersionDto | undefined) =>
    item ? [family.label, versionName(item)].filter(Boolean).join(" ") : "";
  const labelFollows =
    !draft.label.trim() ||
    (previousVersion !== undefined &&
      draft.label === autoLabel(previousVersion));
  const previousEndpoint =
    previousVersion === undefined
      ? null
      : endpointOf(previousVersion, draft.protocol);
  const modelsFollow =
    draft.models.length === 0 ||
    (previousEndpoint !== null &&
      draft.models.every((model) => previousEndpoint.models.includes(model)));
  return {
    ...draft,
    familyId: family.id,
    versionId: version.id,
    label: labelFollows ? autoLabel(version) : draft.label,
    baseUrl: endpointBase(endpoint),
    models: modelsFollow ? [...(endpoint?.models ?? [])] : draft.models,
    // 预设端点是官方已知地址,不需要「测试连接」确认。
    responsesVerified: true,
  };
}

/** 由已保存的接入点还原草稿:按(格式, 地址)找回它所属的提供商与版本,找不到即自定义。 */
export function draftFromProfile(
  profile: AgentProfile,
  families: ProviderFamilyDto[],
): ProfileDraft {
  let familyId: string | null = null;
  let versionId: string | null = null;
  for (const family of families) {
    for (const version of versionsOf(family, profile.protocol)) {
      const endpoint = endpointOf(version, profile.protocol);
      const base = endpointBase(endpoint);
      if (
        (profile.baseUrl === null && base === "") ||
        (profile.baseUrl !== null && sameUrl(profile.baseUrl, base))
      ) {
        familyId = family.id;
        versionId = version.id;
      }
    }
  }
  return {
    id: profile.id,
    familyId,
    versionId,
    protocol: profile.protocol,
    label: profile.label,
    baseUrl: profile.baseUrl ?? "",
    apiKey: "",
    enabled: profile.enabled,
    models: [...profile.models],
    responsesVerified: profile.responsesVerified,
  };
}

/** 草稿 → 保存请求。 */
export function draftToRequest(draft: ProfileDraft): UpsertProfileRequestDto {
  return {
    id: draft.id,
    label: draft.label.trim(),
    protocol: draft.protocol,
    baseUrl: draft.baseUrl.trim() || null,
    responsesVerified: draft.responsesVerified,
    apiKey: draft.apiKey.trim() || null,
    enabled: draft.enabled,
    models: [...draft.models],
  };
}

/** 已保存的接入点 → 更新请求(只改 `patch` 里的字段;密钥留空 = 不改动已保存的密钥)。 */
export function profileToUpdateRequest(
  profile: AgentProfile,
  patch: Partial<
    Pick<UpsertProfileRequestDto, "enabled" | "label" | "models">
  > = {},
): UpsertProfileRequestDto {
  return {
    id: profile.id,
    label: profile.label,
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    responsesVerified: profile.responsesVerified,
    apiKey: null,
    enabled: profile.enabled,
    models: profile.models,
    ...patch,
  };
}

/** 草稿 → 拉取模型列表的请求(对表单当前值发起,不落库)。 */
export function draftToModelsRequest(
  draft: ProfileDraft,
): ListModelsRequestDto {
  return {
    id: draft.id,
    protocol: draft.protocol,
    baseUrl: draft.baseUrl.trim() || null,
    apiKey: draft.apiKey.trim() || null,
  };
}

/** 草稿 → 测试连接的请求(用当前选中的第一个模型真发一次最小补全)。 */
export function draftToTestRequest(
  draft: ProfileDraft,
  model: string,
): TestProfileRequestDto {
  return {
    id: draft.id,
    protocol: draft.protocol,
    model,
    baseUrl: draft.baseUrl.trim() || null,
    apiKey: draft.apiKey.trim() || null,
  };
}

/** 草稿当前对应的预设落点(自定义地址或未选提供商时为 `null`)。 */
export function draftEndpoint(
  draft: ProfileDraft,
  families: ProviderFamilyDto[],
): ProviderEndpointDto | null {
  const family = families.find((item) => item.id === draft.familyId);
  const version = family?.versions.find((item) => item.id === draft.versionId);
  if (!family || !version) return null;
  const endpoint = endpointOf(version, draft.protocol);
  // 用户改过地址就不是预设端点了(要按自定义地址走「测试连接」确认)。
  return endpoint && sameUrl(endpointBase(endpoint), draft.baseUrl)
    ? endpoint
    : null;
}

/** 从一批里挑第一个有密钥、已启用的模型作为「新对话」起步用的默认模型。 */
export function firstUsableModel(
  profiles: AgentProfile[],
): { profileId: string; model: string } | null {
  const profile = profiles.find(
    (item) => item.enabled && item.hasKey && item.models.length > 0,
  );
  return profile ? { profileId: profile.id, model: profile.models[0] } : null;
}

/** 提供商分类去重保序(界面左侧导航的分组顺序照 enums.presetCategories)。 */
export function categoriesOf(families: ProviderFamilyDto[]): PresetCategory[] {
  const seen: PresetCategory[] = [];
  for (const family of families) {
    if (!seen.includes(family.category)) seen.push(family.category);
  }
  return seen;
}
