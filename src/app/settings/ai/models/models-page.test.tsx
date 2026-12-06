/**
 * 模型设置页(设置 → AI → 模型)的用户可见行为回归。
 *
 * 交互形态(cc-switch 式):新增接入点先选 API 格式 → 再选提供商(厂商一家一行,
 * 套餐 × 地区是版本)→ 表单只需贴密钥、勾选模型。表单里不再有「上下文窗口 /
 * 单次回复上限」;自定义的 OpenAI Responses 地址仍须先「测试连接」才能保存。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentProfile, ProviderFamilyDto } from "@/types";
import { ModelsSettings } from "./models-page";
import { useAgentStore } from "@/stores/agent";

/** 推荐模型(与后端预设同形)。 */
const ZHIPU_MODELS = ["glm-5.4", "glm-5.3", "glm-5.3-flash"];

/** 智谱:一家一行,「国内 / 海外」两个版本,每个版本各自声明两种格式的落点。 */
const ZHIPU: ProviderFamilyDto = {
  id: "zhipu",
  label: "智谱 GLM",
  category: "vendor",
  website: "https://open.bigmodel.cn",
  apiKeyUrl: "https://open.bigmodel.cn/apikeys",
  aliases: "智谱 glm",
  keyHint: "智谱编程套餐只能在其点名的编程工具里使用。",
  versions: [
    {
      id: "zhipu:cn",
      plan: "",
      region: "国内",
      website: null,
      apiKeyUrl: null,
      anthropic: {
        baseUrl: "https://open.bigmodel.cn/api/anthropic",
        models: ZHIPU_MODELS,
        modelsUrl: "https://open.bigmodel.cn/api/anthropic/v1/models",
      },
      responses: {
        baseUrl: "https://open.bigmodel.cn/api/v1",
        models: ZHIPU_MODELS,
        modelsUrl: "https://open.bigmodel.cn/api/v1/models",
      },
    },
    {
      id: "zhipu:intl",
      plan: "",
      region: "海外",
      website: "https://z.ai",
      apiKeyUrl: "https://z.ai/apikeys",
      anthropic: {
        baseUrl: "https://api.z.ai/api/anthropic",
        models: ZHIPU_MODELS,
        modelsUrl: "https://api.z.ai/api/anthropic/v1/models",
      },
      responses: {
        baseUrl: "https://api.z.ai/api/v1",
        models: ZHIPU_MODELS,
        modelsUrl: "https://api.z.ai/api/v1/models",
      },
    },
  ],
};

/** 腾讯云:按套餐分版本;个人版 Token Plan 不提供模型列表接口。 */
const TENCENT: ProviderFamilyDto = {
  id: "tencent",
  label: "腾讯云",
  category: "vendor",
  website: "https://cloud.tencent.com",
  apiKeyUrl: "https://console.cloud.tencent.com/tokenhub/tokenplan",
  aliases: "混元",
  keyHint: null,
  versions: [
    {
      id: "tencent:payg",
      plan: "按量付费",
      region: "国内",
      website: null,
      apiKeyUrl: null,
      anthropic: null,
      responses: {
        baseUrl: "https://tokenhub.tencentmaas.com/v1",
        models: ["hy3"],
        modelsUrl: "https://tokenhub.tencentmaas.com/v1/models",
      },
    },
    {
      id: "tencent:token-plan",
      plan: "Token Plan",
      region: "国内",
      website: null,
      apiKeyUrl: null,
      anthropic: {
        baseUrl: "https://api.lkeap.cloud.tencent.com/plan/anthropic",
        models: ["tc-code-latest"],
        modelsUrl: null,
      },
      responses: null,
    },
  ],
};

/** 本地服务(LM Studio 一类):不需要密钥,留空时各处自动带占位值。 */
const LOCAL: ProviderFamilyDto = {
  id: "lm-studio",
  label: "LM Studio",
  category: "local",
  website: "http://localhost:1234",
  apiKeyUrl: "http://localhost:1234",
  aliases: "本地 ollama",
  keyHint: null,
  versions: [
    {
      id: "lm-studio",
      plan: "",
      region: "",
      website: null,
      apiKeyUrl: null,
      anthropic: {
        baseUrl: "http://localhost:1234",
        models: ["local-model"],
        modelsUrl: "http://localhost:1234/v1/models",
      },
      responses: null,
    },
  ],
};

const FAMILIES = [ZHIPU, TENCENT];

/** 一条已保存的接入点(保存成功的回包)。 */
const savedProfile = (overrides: Partial<AgentProfile> = {}): AgentProfile => ({
  id: "p9",
  label: "智谱 GLM 国内",
  protocol: "anthropic_messages",
  baseUrl: "https://open.bigmodel.cn/api/anthropic",
  responsesVerified: true,
  enabled: true,
  hasKey: true,
  models: ZHIPU_MODELS,
  ...overrides,
});

beforeEach(() => {
  useAgentStore.setState({
    profiles: [],
    providerFamilies: FAMILIES,
    defaultModel: null,
    enums: {
      protocols: ["openai_responses", "anthropic_messages"],
      approvalDecisions: [],
      memoryScopes: [],
      presetCategories: ["vendor", "platform", "cloud", "local"],
      errorRawPrefix: "原始返回:",
    },
    profileModels: {},
    fetchingModels: false,
    error: null,
    saveProfile: vi.fn().mockResolvedValue(savedProfile()),
    removeProfile: vi.fn().mockResolvedValue(undefined),
    probeProfile: vi.fn().mockResolvedValue(null),
    fetchProfileModels: vi.fn().mockResolvedValue([]),
    setDefaultModel: vi.fn().mockResolvedValue(true),
  });
});

afterEach(cleanup);

/** 打开「新增接入点」并走到第 2 步(选提供商)。 */
async function openProviderStep(): Promise<void> {
  render(<ModelsSettings />);
  // 空态下页面上有两个「添加接入点」(标题行与空态里各一个),点第一个即可。
  fireEvent.click(screen.getAllByRole("button", { name: "添加接入点" })[0]);
  await screen.findByText("新增接入点", { selector: "h2" });
  expect(
    screen.getByText("Anthropic Messages", { selector: "span" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "下一步:选择提供商" }));
  await screen.findByRole("button", { name: "智谱 GLM" });
}

describe("新增接入点:先选格式,再选提供商", () => {
  it("智谱在每个格式下只出现一张卡片(不再按格式拆成两张)", async () => {
    await openProviderStep();
    expect(screen.getAllByRole("button", { name: "智谱 GLM" })).toHaveLength(1);
    // 回到格式步骤换成 OpenAI Responses:智谱仍然只有一张。
    fireEvent.click(screen.getByRole("button", { name: "上一步" }));
    fireEvent.click(screen.getByRole("button", { name: /OpenAI Responses/ }));
    fireEvent.click(screen.getByRole("button", { name: "下一步:选择提供商" }));
    await screen.findByRole("button", { name: "智谱 GLM" });
    expect(screen.getAllByRole("button", { name: "智谱 GLM" })).toHaveLength(1);
    // 只提供 Anthropic 格式的版本(腾讯云 Token Plan)不该出现在 Responses 的列表里。
    expect(
      screen.getByRole("button", { name: "腾讯云" }).textContent,
    ).toContain("按量付费");
    expect(
      screen.getByRole("button", { name: "腾讯云" }).textContent,
    ).not.toContain("Token Plan");
  });

  it("选提供商后地址与推荐模型已带好,只差贴密钥;保存提交的是模型列表", async () => {
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "智谱 GLM" }));
    const dialog = await screen.findByLabelText("名称");
    expect((dialog as HTMLInputElement).value).toBe("智谱 GLM 国内");
    expect((screen.getByLabelText("请求地址") as HTMLInputElement).value).toBe(
      "https://open.bigmodel.cn/api/anthropic",
    );
    for (const model of ZHIPU_MODELS) {
      expect(
        (screen.getByLabelText(model) as HTMLButtonElement).getAttribute(
          "aria-checked",
        ),
      ).toBe("true");
    }
    // 套餐 / 地区是版本:切到「海外」,地址跟着换。
    fireEvent.click(screen.getByRole("button", { name: "海外" }));
    await waitFor(() =>
      expect(
        (screen.getByLabelText("请求地址") as HTMLInputElement).value,
      ).toBe("https://api.z.ai/api/anthropic"),
    );
    fireEvent.click(screen.getByRole("button", { name: "国内" }));
    fireEvent.change(screen.getByLabelText("API 密钥"), {
      target: { value: "sk-test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加接入点" }));
    await waitFor(() =>
      expect(useAgentStore.getState().saveProfile).toHaveBeenCalledOnce(),
    );
    expect(useAgentStore.getState().saveProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        protocol: "anthropic_messages",
        baseUrl: "https://open.bigmodel.cn/api/anthropic",
        apiKey: "sk-test",
        models: ZHIPU_MODELS,
      }),
    );
  });

  it("表单里没有「上下文窗口」「单次回复上限」这类要用户理解模型规格的字段", async () => {
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "智谱 GLM" }));
    await screen.findByLabelText("名称");
    expect(screen.queryByText(/上下文窗口/)).toBeNull();
    expect(screen.queryByText(/单次回复上限/)).toBeNull();
  });

  it("没填密钥就提交:行内报错并聚焦到密钥框,输入不丢", async () => {
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "智谱 GLM" }));
    await screen.findByLabelText("名称");
    fireEvent.change(screen.getByLabelText("名称"), {
      target: { value: "我的智谱" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加接入点" }));
    expect(
      await screen.findByText("请填写 API 密钥(在提供商控制台创建)"),
    ).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("API 密钥"));
    expect((screen.getByLabelText("名称") as HTMLInputElement).value).toBe(
      "我的智谱",
    );
    expect(useAgentStore.getState().saveProfile).not.toHaveBeenCalled();
  });

  it("再点一次已选的提供商不清空已填内容,也能不动表单回到它", async () => {
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "智谱 GLM" }));
    fireEvent.change(await screen.findByLabelText("名称"), {
      target: { value: "我的智谱" },
    });
    fireEvent.change(screen.getByLabelText("API 密钥"), {
      target: { value: "sk-test" },
    });
    // 回到选提供商那一步:可以换人,也可以原样回到表单。
    fireEvent.click(screen.getByRole("button", { name: "更换" }));
    fireEvent.click(await screen.findByRole("button", { name: "返回表单" }));
    expect((await screen.findByLabelText("名称") as HTMLInputElement).value).toBe(
      "我的智谱",
    );
    fireEvent.click(screen.getByRole("button", { name: "更换" }));
    fireEvent.click(await screen.findByRole("button", { name: "智谱 GLM" }));
    // 选的还是原来那家:名称、密钥都还在,不会被重置回第一个版本。
    expect((screen.getByLabelText("名称") as HTMLInputElement).value).toBe("我的智谱");
    expect((screen.getByLabelText("API 密钥") as HTMLInputElement).value).toBe(
      "sk-test",
    );
  });

  it("本地服务不需要密钥:拉列表、测试连接、保存都自动带占位密钥", async () => {
    useAgentStore.setState({
      providerFamilies: [...FAMILIES, LOCAL],
      probeProfile: vi.fn().mockResolvedValue({
        supported: true,
        message: "local-model 已应答,接入点可用",
        usage: null,
      }),
    });
    await openProviderStep();
    fireEvent.click(await screen.findByRole("button", { name: "LM Studio" }));
    await screen.findByLabelText("名称");
    expect(screen.queryByLabelText("API 密钥")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "获取模型列表" }));
    await waitFor(() =>
      expect(
        vi.mocked(useAgentStore.getState().fetchProfileModels).mock
          .calls[0]?.[0],
      ).toEqual(
        expect.objectContaining({
          protocol: "anthropic_messages",
          apiKey: "local",
        }),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "测试连接" }));
    await waitFor(() =>
      expect(useAgentStore.getState().probeProfile).toHaveBeenCalledWith(
        expect.objectContaining({ model: "local-model", apiKey: "local" }),
      ),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "添加接入点" }),
    );
    await waitFor(() =>
      expect(useAgentStore.getState().saveProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          baseUrl: "http://localhost:1234",
          apiKey: "local",
          models: ["local-model"],
        }),
      ),
    );
  });

  it("不提供模型列表的提供商不摆「获取列表」按钮,直接给推荐模型", async () => {
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "腾讯云" }));
    await screen.findByLabelText("名称");
    expect(screen.queryByRole("button", { name: "获取模型列表" })).toBeNull();
    expect(
      screen.getByText(
        "这家提供商不提供模型列表接口,请从下面的模型里勾选,或手动添加。",
      ),
    ).toBeTruthy();
  });
});

describe("自定义地址与测试连接", () => {
  it("自定义 OpenAI Responses 地址:测试通过前不能保存,通过后才能保存", async () => {
    // 「测试连接」会在表单当前值上真发一次最小补全;这里让后端判定为通过。
    useAgentStore.setState({
      probeProfile: vi.fn().mockResolvedValue({
        supported: true,
        message: "接入点支持要求的协议",
        usage: null,
      }),
    });
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "上一步" }));
    fireEvent.click(screen.getByRole("button", { name: /OpenAI Responses/ }));
    fireEvent.click(screen.getByRole("button", { name: "下一步:选择提供商" }));
    fireEvent.click(await screen.findByRole("button", { name: "自定义" }));
    fireEvent.change(await screen.findByLabelText("名称"), {
      target: { value: "公司网关" },
    });
    fireEvent.change(screen.getByLabelText("API 密钥"), {
      target: { value: "sk-test" },
    });
    fireEvent.change(screen.getByLabelText("请求地址"), {
      target: { value: "https://gw.example/v1" },
    });
    fireEvent.change(screen.getByLabelText("手动添加模型"), {
      target: { value: "gpt-5.6" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    // 手动添加的模型作为一行出现在清单里(已勾选),不能一边「已选 1 个」一边说没有可选的模型。
    expect(
      (screen.getByLabelText("gpt-5.6") as HTMLButtonElement).getAttribute(
        "aria-checked",
      ),
    ).toBe("true");
    expect(screen.getByText("手动添加")).toBeTruthy();
    expect(screen.queryByText(/没有可选的模型/)).toBeNull();
    const save = within(screen.getByRole("dialog")).getByRole("button", {
      name: "添加接入点",
    });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    expect(save.getAttribute("title")).toContain("测试连接");

    fireEvent.click(screen.getByRole("button", { name: "测试连接" }));
    const dialog = screen.getByRole("dialog");
    await waitFor(() =>
      expect(dialog.textContent).toContain("连接正常:接入点支持要求的协议"),
    );
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(save);
    await waitFor(() =>
      expect(useAgentStore.getState().saveProfile).toHaveBeenCalledOnce(),
    );
    expect(useAgentStore.getState().saveProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        protocol: "openai_responses",
        baseUrl: "https://gw.example/v1",
        responsesVerified: true,
        models: ["gpt-5.6"],
      }),
    );
  });

  it("自定义地址测试未通过:原文留在弹窗里,保存仍被挡住", async () => {
    const message =
      "服务商返回错误(HTTP 500):upstream error\n这是服务商一侧的临时故障,稍后重试即可。\n原始返回:upstream error";
    useAgentStore.setState({
      probeProfile: vi
        .fn()
        .mockResolvedValue({ supported: false, message, usage: null }),
    });
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "上一步" }));
    fireEvent.click(screen.getByRole("button", { name: /OpenAI Responses/ }));
    fireEvent.click(screen.getByRole("button", { name: "下一步:选择提供商" }));
    fireEvent.click(await screen.findByRole("button", { name: "自定义" }));
    fireEvent.change(await screen.findByLabelText("名称"), {
      target: { value: "公司网关" },
    });
    fireEvent.change(screen.getByLabelText("API 密钥"), {
      target: { value: "sk-test" },
    });
    fireEvent.change(screen.getByLabelText("请求地址"), {
      target: { value: "https://gw.example/v1" },
    });
    fireEvent.change(screen.getByLabelText("手动添加模型"), {
      target: { value: "gpt-5.6" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加" }));
    fireEvent.click(screen.getByRole("button", { name: "测试连接" }));
    const dialog = screen.getByRole("dialog");
    await waitFor(() =>
      expect(dialog.textContent).toContain("upstream error"),
    );
    const save = within(dialog).getByRole("button", {
      name: "添加接入点",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    // 输入都还在,改完可以直接再测。
    expect((screen.getByLabelText("API 密钥") as HTMLInputElement).value).toBe(
      "sk-test",
    );
    expect(useAgentStore.getState().saveProfile).not.toHaveBeenCalled();
  });

  it("预设接入点测试未通过:原文留在弹窗里、密钥不丢(预设地址不必测通也能保存)", async () => {
    const message =
      "接入点未能完成协议确认:ProviderResponseError: status 429 Too Many Requests: 余额不足 (1113)\n智谱编程套餐只能在智谱点名的编程工具里使用。";
    useAgentStore.setState({
      probeProfile: vi
        .fn()
        .mockResolvedValue({ supported: false, message, usage: null }),
    });
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "智谱 GLM" }));
    fireEvent.change(await screen.findByLabelText("API 密钥"), {
      target: { value: "sk-test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "测试连接" }));
    const dialog = screen.getByRole("dialog");
    // 结论原文整段留在弹窗里(含换行后的原因说明),不是一闪而过的 toast。
    await waitFor(() =>
      expect(dialog.textContent).toContain("余额不足 (1113)"),
    );
    expect(dialog.textContent).toContain(
      "智谱编程套餐只能在智谱点名的编程工具里使用。",
    );
    const save = within(dialog).getByRole("button", {
      name: "添加接入点",
    }) as HTMLButtonElement;
    await waitFor(() =>
      expect((save as HTMLButtonElement).disabled).toBe(false),
    );
    expect((screen.getByLabelText("API 密钥") as HTMLInputElement).value).toBe(
      "sk-test",
    );
    expect(useAgentStore.getState().saveProfile).not.toHaveBeenCalled();
  });
});

describe("提交后的聚焦", () => {
  it("只在提交那一刻聚焦第一个出错控件,之后打字不被抢焦点", async () => {
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "智谱 GLM" }));
    await screen.findByLabelText("名称");
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "添加接入点" }));
    // 名称空、密钥空:先聚焦名称。
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("名称")),
    );
    // 用户转去填密钥:焦点留在密钥框,不会每敲一个字就被拽回名称。
    screen.getByLabelText("API 密钥").focus();
    fireEvent.change(screen.getByLabelText("API 密钥"), {
      target: { value: "s" },
    });
    expect(document.activeElement).toBe(screen.getByLabelText("API 密钥"));
  });
});

describe("接入点列表与默认模型", () => {
  it("失败说明分层:原因与出路照常显示,原始返回降为小字,提供商提示不重复摆两遍", async () => {
    const message = [
      "智谱拒绝了这次请求(HTTP 429):余额不足或无可用资源包,请充值。",
      "常见原因:这是一枚 GLM 编程套餐的密钥。",
      '原始返回:{"error":{"code":"insufficient_quota"}}',
      "request id: resp_1",
    ].join("\n");
    useAgentStore.setState({
      probeProfile: vi
        .fn()
        .mockResolvedValue({ supported: false, message, usage: null }),
    });
    await openProviderStep();
    fireEvent.click(screen.getByRole("button", { name: "智谱 GLM" }));
    fireEvent.change(await screen.findByLabelText("API 密钥"), {
      target: { value: "sk-test" },
    });
    // 测试之前,提供商的密钥提示照常显示。
    expect(screen.getByRole("dialog").textContent).toContain(ZHIPU.keyHint);

    fireEvent.click(screen.getByRole("button", { name: "测试连接" }));
    const raw = await screen.findByText(/^原始返回:/);
    expect(raw.textContent).toContain("request id: resp_1");
    expect(raw.className).toContain("text-xs");
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain(
      "智谱拒绝了这次请求(HTTP 429):余额不足或无可用资源包,请充值。",
    );
    expect(dialog.textContent).toContain(
      "常见原因:这是一枚 GLM 编程套餐的密钥。",
    );
    // 错误说明已经把出路讲全:同一件事不再在表单顶部摆第二遍。
    expect(dialog.textContent).not.toContain(ZHIPU.keyHint);
  });
  it("列表按格式分流:切换格式只显示该格式的接入点", () => {
    useAgentStore.setState({
      profiles: [
        savedProfile(),
        savedProfile({
          id: "p2",
          label: "公司网关",
          protocol: "openai_responses",
          baseUrl: "https://gw.example/v1",
        }),
      ],
      defaultModel: { profileId: "p9", model: "glm-5.4" },
    });
    render(<ModelsSettings />);
    expect(screen.getByText("智谱 GLM 国内")).toBeTruthy();
    expect(screen.queryByText("公司网关")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /OpenAI Responses/ }));
    expect(screen.getByText("公司网关")).toBeTruthy();
    expect(screen.queryByText("智谱 GLM 国内")).toBeNull();
  });

  it("默认模型:选一下存一下,交给后端的是「接入点 + 模型」", async () => {
    useAgentStore.setState({
      profiles: [savedProfile()],
      defaultModel: { profileId: "p9", model: "glm-5.4" },
    });
    render(<ModelsSettings />);
    const select = screen.getByLabelText("默认模型") as HTMLSelectElement;
    expect(select.value).toBe(JSON.stringify(["p9", "glm-5.4"]));
    fireEvent.change(select, {
      target: { value: JSON.stringify(["p9", "glm-5.3"]) },
    });
    await waitFor(() =>
      expect(useAgentStore.getState().setDefaultModel).toHaveBeenCalledWith({
        profileId: "p9",
        model: "glm-5.3",
      }),
    );
  });

  it("一个可用模型都没有:默认模型说明下一步,空态给出添加入口", () => {
    render(<ModelsSettings />);
    expect(screen.getByText("先在下面添加一个接入点并勾选模型。")).toBeTruthy();
    const empty = screen
      .getByText("还没有这个格式的接入点")
      .closest("div[data-slot='empty']");
    expect(empty).toBeTruthy();
    expect(
      within(empty as HTMLElement).getByRole("button", { name: /添加接入点/ }),
    ).toBeTruthy();
  });
});
