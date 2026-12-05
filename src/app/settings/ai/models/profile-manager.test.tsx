/**
 * 模型配置页(设置 → AI → 模型配置)的用户可见行为回归。
 *
 * 交互形态(cc-switch 式两步):新增先「选择提供商」(内置预设卡片 +
 * 自定义),选预设自动带出协议/地址并免「测试并确认协议」;自定义
 * Responses 地址仍须先探测才能保存(AGENTS.md §4.1.1「必填与前置条件
 * 要事前拦」)。模型名支持「获取模型列表」后下拉选择。
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderPresetDto } from "@/types";
import { ProfileManager } from "./profile-manager";
import { useAgentStore } from "@/stores/agent";
import { useUiStore } from "@/stores/ui";

/** 与后端 domain CONTEXT_WINDOW_RANGE 一致的契约区间(测试夹具)。 */
const PROFILE_LIMITS = {
  contextWindow: { min: 1_000, max: 10_000_000 },
  maxOutputTokens: { min: 1, max: 10_000_000 },
};

/** 内置预设夹具(与后端预设表同形)。 */
const PRESETS: ProviderPresetDto[] = [
  {
    id: "anthropic",
    label: "Anthropic 官方",
    protocol: "anthropic_messages",
    baseUrl: null,
    modelsUrl: "https://api.anthropic.com/v1/models",
    website: "https://console.anthropic.com",
    defaultModel: null,
  },
  {
    id: "zhipu",
    label: "智谱 GLM",
    protocol: "anthropic_messages",
    baseUrl: "https://open.bigmodel.cn/api/anthropic",
    modelsUrl: "https://open.bigmodel.cn/api/anthropic/v1/models",
    website: "https://bigmodel.cn/apikey/coding-plan-per",
    defaultModel: "glm-5.3",
  },
  {
    id: "zhipu-responses",
    label: "智谱 GLM · Responses",
    protocol: "openai_responses",
    baseUrl: "https://open.bigmodel.cn/api/v1",
    modelsUrl: "https://open.bigmodel.cn/api/v1/models",
    website: "https://bigmodel.cn/apikey/coding-plan-per",
    defaultModel: "glm-5.3",
  },
];

/** 一条已保存的接入点(保存成功的回包)。 */
const savedProfile = {
  id: "p9",
  label: "公司网关",
  protocol: "openai_responses",
  model: "gpt-5.6",
  baseUrl: "https://gw.example.com/v1",
  responsesVerified: true,
  hasKey: true,
  enabled: true,
  contextWindow: null,
  maxOutputTokens: null,
  effectiveContextWindow: null,
  windowSource: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  useAgentStore.setState({
    profiles: [],
    error: null,
    enums: {
      protocols: ["openai_responses", "anthropic_messages"],
      approvalDecisions: [],
      memoryScopes: [],
      profileLimits: PROFILE_LIMITS,
    },
    providerPresets: PRESETS,
    profileModels: {},
    fetchingModels: false,
    saveProfile: vi.fn().mockResolvedValue(null),
    removeProfile: vi.fn().mockResolvedValue(undefined),
    probeProfile: vi.fn().mockResolvedValue(false),
    lookupModelWindow: vi.fn().mockResolvedValue(null),
    fetchProfileModels: vi.fn().mockResolvedValue([]),
    dismissError: vi.fn(),
  });
  useUiStore.setState({ toasts: [] });
});

afterEach(() => {
  cleanup();
});

/** 弹窗内指定文案的按钮(页面上可能有同名入口,先圈定在 dialog 里)。 */
function dialogButton(name: string): HTMLButtonElement {
  return within(screen.getByRole("dialog")).getByRole("button", {
    name,
  }) as HTMLButtonElement;
}

describe("模型配置", () => {
  it("空态给「新增接入点」入口,先选提供商再进表单", () => {
    render(<ProfileManager />);
    expect(screen.getByText("还没有模型接入点")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "新增接入点" }));
    const dialog = screen.getByRole("dialog");
    // 第 1 步:选择提供商(搜索 + 卡片),还没有表单字段。
    expect(within(dialog).getByText("选择提供商")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "自定义" })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "智谱 GLM" })).toBeTruthy();
    expect(within(dialog).queryByLabelText("模型名")).toBeNull();
  });

  it("搜索可以过滤提供商", () => {
    render(<ProfileManager />);
    fireEvent.click(screen.getByRole("button", { name: "新增接入点" }));
    fireEvent.change(screen.getByLabelText("搜索提供商"), {
      target: { value: "智谱" },
    });
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "智谱 GLM" })).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: "Anthropic 官方" })).toBeNull();
  });

  it("选预设免探测:协议地址自动带出,获取列表后选模型,直接保存", async () => {
    const saveProfile = vi.fn().mockResolvedValue(savedProfile);
    const fetchProfileModels = vi.fn().mockResolvedValue([
      { id: "glm-5.3", ownedBy: "zhipu" },
      { id: "glm-5.3-flash", ownedBy: "zhipu" },
    ]);
    useAgentStore.setState({ saveProfile, fetchProfileModels });
    render(<ProfileManager />);
    fireEvent.click(screen.getByRole("button", { name: "新增接入点" }));

    // 选智谱预设 → 表单步骤,名称与默认模型自动带出,无探测按钮。
    fireEvent.click(dialogButton("智谱 GLM"));
    const dialog = screen.getByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getByRole("heading", { name: "新增接入点" })).toBeTruthy(),
    );
    expect((screen.getByLabelText("名称") as HTMLInputElement).value).toBe("智谱 GLM");
    expect((screen.getByLabelText("模型名") as HTMLInputElement).value).toBe("glm-5.3");
    expect(within(dialog).queryByRole("button", { name: "测试并确认协议" })).toBeNull();
    expect(within(dialog).queryByLabelText("自建接入点地址")).toBeNull();

    // 获取模型列表 → 下拉里能选到另一个模型。
    const zhipuKey = "sk-zhipu-key";
    fireEvent.change(screen.getByLabelText("API 密钥"), {
      target: { value: zhipuKey },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "获取模型列表" }));
    await waitFor(() => expect(fetchProfileModels).toHaveBeenCalled());
    expect(fetchProfileModels.mock.calls[0][0]).toMatchObject({
      id: null,
      protocol: "anthropic_messages",
      baseUrl: "https://open.bigmodel.cn/api/anthropic",
      apiKey: zhipuKey,
    });

    // 手填另一个模型名(手输与选中走同一表单字段),保存带上预设已确认。
    fireEvent.change(screen.getByLabelText("模型名"), {
      target: { value: "glm-5.3-flash" },
    });
    await waitFor(() => expect(dialogButton("新增接入点").disabled).toBe(false));
    fireEvent.click(dialogButton("新增接入点"));
    await waitFor(() => expect(saveProfile).toHaveBeenCalled());
    expect(saveProfile.mock.calls[0][0]).toMatchObject({
      protocol: "anthropic_messages",
      model: "glm-5.3-flash",
      baseUrl: "https://open.bigmodel.cn/api/anthropic",
      responsesVerified: true,
    });
  });

  it("预设切「自定义」后必须重新探测:带出的「已确认」不复用", async () => {
    render(<ProfileManager />);
    fireEvent.click(screen.getByRole("button", { name: "新增接入点" }));
    // 先选一个 Responses 预设(此时免探测直接可存)……
    fireEvent.click(dialogButton("智谱 GLM · Responses"));
    const dialog = screen.getByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getByRole("heading", { name: "新增接入点" })).toBeTruthy(),
    );
    // ……再「更换」到自定义并手填自建地址:探测前置必须回来。
    fireEvent.click(within(dialog).getByRole("button", { name: "更换" }));
    fireEvent.click(dialogButton("自定义"));
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "公司网关" } });
    fireEvent.change(screen.getByLabelText("模型名"), { target: { value: "gpt-5.6" } });
    fireEvent.change(screen.getByLabelText("自建接入点地址"), {
      target: { value: "https://gw.example.com/v1" },
    });
    await waitFor(() => expect(dialogButton("新增接入点").disabled).toBe(true));
    expect(screen.getByText(/先点「测试并确认协议」/)).toBeTruthy();
    expect(screen.getByText("未确认")).toBeTruthy();
  });

  it("自定义网关未确认协议时保存禁用,页内说明原因;取消关闭弹窗", async () => {
    render(<ProfileManager />);
    fireEvent.click(screen.getByRole("button", { name: "新增接入点" }));
    fireEvent.click(dialogButton("自定义"));
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "公司网关" } });
    fireEvent.change(screen.getByLabelText("模型名"), { target: { value: "gpt-5.6" } });
    fireEvent.change(screen.getByLabelText("自建接入点地址"), {
      target: { value: "https://gw.example.com" },
    });

    await waitFor(() => expect(dialogButton("新增接入点").disabled).toBe(true));
    expect(screen.getByText(/先点「测试并确认协议」/)).toBeTruthy();

    fireEvent.click(dialogButton("取消"));
    await waitFor(() => expect(screen.queryByLabelText("模型名")).toBeNull());
  });

  it("自定义网关探测成功后保存才解锁,保存带上已确认标记", async () => {
    const saveProfile = vi.fn().mockResolvedValue(savedProfile);
    const probeProfile = vi.fn().mockResolvedValue(true);
    useAgentStore.setState({ saveProfile, probeProfile });
    render(<ProfileManager />);
    fireEvent.click(screen.getByRole("button", { name: "新增接入点" }));
    fireEvent.click(dialogButton("自定义"));
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "公司网关" } });
    fireEvent.change(screen.getByLabelText("模型名"), { target: { value: "gpt-5.6" } });
    fireEvent.change(screen.getByLabelText("自建接入点地址"), {
      target: { value: "https://gw.example.com/v1" },
    });
    fireEvent.change(screen.getByLabelText("API 密钥"), {
      target: { value: "sk-test" },
    });
    await waitFor(() => expect(dialogButton("新增接入点").disabled).toBe(true));

    fireEvent.click(dialogButton("测试并确认协议"));
    await waitFor(() => expect(probeProfile).toHaveBeenCalled());
    expect(probeProfile.mock.calls[0][0]).toMatchObject({
      id: null,
      protocol: "openai_responses",
      model: "gpt-5.6",
      baseUrl: "https://gw.example.com/v1",
      apiKey: "sk-test",
    });
    await waitFor(() => expect(screen.getByText("已通过测试")).toBeTruthy());
    await waitFor(() => expect(dialogButton("新增接入点").disabled).toBe(false));

    fireEvent.click(dialogButton("新增接入点"));
    await waitFor(() => expect(saveProfile).toHaveBeenCalled());
    expect(saveProfile.mock.calls[0][0]).toMatchObject({ responsesVerified: true });
  });

  it("token 区间与契约同源:越界就地提示,窗口与上限留空表示用目录值", async () => {
    render(<ProfileManager />);
    fireEvent.click(screen.getByRole("button", { name: "新增接入点" }));
    fireEvent.click(dialogButton("自定义"));
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "公司网关" } });
    fireEvent.change(screen.getByLabelText("模型名"), { target: { value: "gpt-5.6" } });

    const window = screen.getByLabelText("上下文窗口");
    const output = screen.getByLabelText("单次回复上限");
    fireEvent.change(window, { target: { value: "100" } });
    expect(
      await screen.findByText(/上下文窗口要填 1,000~10,000,000 之间的整数/),
    ).toBeTruthy();
    await waitFor(() => expect(dialogButton("新增接入点").disabled).toBe(true));

    fireEvent.change(window, { target: { value: "1,000,000" } });
    fireEvent.change(output, { target: { value: "1,000,000" } });
    expect(
      await screen.findByText(/单次回复上限必须小于上下文窗口/),
    ).toBeTruthy();
    await waitFor(() => expect(dialogButton("新增接入点").disabled).toBe(true));

    fireEvent.change(window, { target: { value: "" } });
    fireEvent.change(output, { target: { value: "" } });
    await waitFor(() => expect(dialogButton("新增接入点").disabled).toBe(false));
  });

  it("编辑弹窗按预设端点回显", () => {
    useAgentStore.setState({
      profiles: [
        {
          id: "p1",
          label: "Gem",
          protocol: "openai_responses",
          model: "glm-5.3",
          baseUrl: "https://open.bigmodel.cn/api/v1",
          responsesVerified: true,
          hasKey: true,
          enabled: true,
          contextWindow: null,
          maxOutputTokens: null,
          effectiveContextWindow: null,
          windowSource: null,
        },
      ],
    });
    render(<ProfileManager />);
    expect(screen.getByText("1 个接入点 · 对话里可随时在标题栏切换")).toBeTruthy();
    expect(screen.getByText("密钥已保存")).toBeTruthy();
    expect(screen.getByText("协议已确认")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "编辑该接入点" }));
    const dialog = screen.getByRole("dialog");
    // 命中预设(智谱 Responses)→ 直接进表单,不出现「选择提供商」步骤。
    expect(within(dialog).queryByText("选择提供商")).toBeNull();
    expect((screen.getByLabelText("名称") as HTMLInputElement).value).toBe("Gem");
    expect(
      within(dialog).getByRole("button", { name: "保存修改" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("智谱 GLM · Responses")).toBeTruthy();
  });
});
