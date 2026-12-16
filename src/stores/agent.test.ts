/**
 * Agent store 的行为测试(AGENTS.md §9:测用户可见行为,不测实现细节)。
 *
 * 覆盖:列表加载、发起一轮后的流式合并、批准应答、失败可见并可重试。
 * 只 mock 路由 `api.ts`(项目既有约定),不 mock gateway。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent, ThreadSnapshotDto } from "@/types";

const api = vi.hoisted(() => ({
  listAgentThreads: vi.fn(),
  listAgentProfiles: vi.fn(),
  listAgentMemories: vi.fn(),
  listAgentEnums: vi.fn(),
  getAgentThread: vi.fn(),
  createAgentThread: vi.fn(),
  updateAgentThread: vi.fn(),
  deleteAgentThread: vi.fn(),
  archiveAgentThread: vi.fn(),
  restoreAgentThread: vi.fn(),
  listArchivedAgentThreads: vi.fn(),
  sendAgentMessage: vi.fn(),
  attachAgentThread: vi.fn(),
  detachAgentThread: vi.fn(),
  cancelAgentRun: vi.fn(),
  respondToolApproval: vi.fn(),
  listPendingApprovals: vi.fn(),
  listAgentAudit: vi.fn(),
  upsertAgentProfile: vi.fn(),
  getDefaultModel: vi.fn(),
  setDefaultModel: vi.fn(),
  deleteAgentProfile: vi.fn(),
  testAgentProfile: vi.fn(),
  listProviderPresets: vi.fn(),
  listProfileModels: vi.fn(),
  resolveAgentTargets: vi.fn(),
  upsertAgentMemory: vi.fn(),
  deleteAgentMemory: vi.fn(),
  openExternalUrl: vi.fn(),
}));

vi.mock("@/app/api", () => api);

import { GatewayError } from "@/gateway";
import { useAgentStore } from "@/stores/agent";

/** 一个最小快照。 */
function snapshot(overrides: Partial<ThreadSnapshotDto> = {}): ThreadSnapshotDto {
  return {
    thread: {
      id: "t1",
      title: "排查",
      profileId: "p1",
      model: "glm-5.3",
      approvalMode: "manual",
      boundSessionId: null,
      createdAt: 1,
      updatedAt: 1,
    },
    messages: [],
    runs: [],
    pending: [],
    running: [],
    latestSeq: 0,
    ...overrides,
  } as ThreadSnapshotDto;
}

/** 造一条线程记录(接入点 p1 + 模型 glm-5.3)。 */
function threadOf2(id: string, lifecycle: "draft" | "active" | "archived") {
  return {
    id,
    title: id === "d1" ? "新对话" : "排查",
    approvalMode: "manual",
    boundSessionId: null,
    workspaceId: null,
    profileId: "p1",
    model: "glm-5.3",
    contextWindow: null,
    createdAt: 1,
    updatedAt: 2,
    pinnedAt: null,
    archivedAt: lifecycle === "archived" ? 9 : null,
    lifecycle,
  } as const;
}

/** 构造事件。 */
function event(partial: Partial<AgentEvent>): AgentEvent {
  return {
    threadId: "t1",
    runId: "r1",
    seq: 1,
    kind: "text_delta",
    ...partial,
  } as AgentEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  // 订阅退订在 store 里是 fire-and-forget,统一给个已 resolve 的桩。
  api.detachAgentThread.mockResolvedValue(undefined);
  useAgentStore.setState({
    threads: [],
    archivedThreads: [],
    creatingThread: null,
    profiles: [],
    memories: [],
    activeThreadId: null,
    snapshots: {},
    streams: {},
    defaultModel: null,
    providerFamilies: [],
    profileModels: {},
    fetchingModels: false,
    error: null,
    loading: false,
  });
  // 终态/发送后的后台列表刷新会用到;默认给空列表。
  api.listAgentThreads.mockResolvedValue([]);
  api.listArchivedAgentThreads.mockResolvedValue([]);
});

describe("加载与打开线程", () => {
  it("拉取列表三件套", async () => {
    api.listAgentThreads.mockResolvedValue([{ id: "t1" }]);
    api.listAgentProfiles.mockResolvedValue([{ id: "p1" }]);
    api.listAgentMemories.mockResolvedValue([]);
    await useAgentStore.getState().load();
    const state = useAgentStore.getState();
    expect(state.threads).toHaveLength(1);
    expect(state.profiles).toHaveLength(1);
    expect(state.error).toBeNull();
  });

  it("加载失败时错误可见而不是空列表假装正常", async () => {
    api.listAgentThreads.mockRejectedValue(new GatewayError("INTERNAL", "数据库不可用"));
    await useAgentStore.getState().load();
    expect(useAgentStore.getState().error).toBe("数据库不可用");
    expect(useAgentStore.getState().loading).toBe(false);
  });

  it("打开线程会拉快照;无进行中的运行就不建订阅", async () => {
    api.getAgentThread.mockResolvedValue(snapshot());
    await useAgentStore.getState().openThread("t1");
    expect(api.getAgentThread).toHaveBeenCalledWith("t1");
    expect(api.attachAgentThread).not.toHaveBeenCalled();
    expect(useAgentStore.getState().snapshots.t1?.thread.title).toBe("排查");
  });

  it("有进行中的运行时按 latestSeq 续接订阅", async () => {
    api.getAgentThread.mockResolvedValue(snapshot({ running: ["r1"], latestSeq: 7 }));
    api.attachAgentThread.mockResolvedValue("sub-1");
    await useAgentStore.getState().openThread("t1");
    expect(api.attachAgentThread.mock.calls[0]?.[0]).toBe("t1");
    expect(api.attachAgentThread.mock.calls[0]?.[1]).toBe(7);
  });

  it("重开进行中的一轮:先按该轮已发布日志铺底,退订句柄存在 store 里", async () => {
    api.getAgentThread.mockResolvedValue(
      snapshot({
        running: ["r1"],
        latestSeq: 2,
        runs: [
          {
            runId: "r1",
            state: "running",
            prompt: "为什么慢",
            finalText: "",
            error: null,
            usage: null,
            turns: 0,
            createdAt: 1,
            timeline: [
              event({ seq: 1, kind: "reasoning_delta", text: "先看磁盘" }),
              event({ seq: 2, kind: "text_delta", text: "磁盘满了" }),
            ],
          },
        ],
      }),
    );
    api.attachAgentThread.mockResolvedValue("sub-1");
    await useAgentStore.getState().openThread("t1");
    const stream = useAgentStore.getState().streams.t1;
    expect(stream?.parts.map((part) => part.type)).toEqual(["reasoning", "text"]);
    // 游标停在日志末尾:之后按 seq 续接,已铺底的内容不会被再投一遍。
    expect(stream?.seq).toBe(2);
    expect(useAgentStore.getState().subscriptions.t1).toBe("sub-1");
    useAgentStore.getState().closeThread();
    expect(api.detachAgentThread).toHaveBeenCalledWith("t1", "sub-1");
    expect(useAgentStore.getState().subscriptions.t1).toBeUndefined();
  });
});

describe("发起一轮", () => {
  it("发送后增量进入 store,终态触发快照刷新", async () => {
    api.getAgentThread.mockResolvedValue(snapshot());
    let onEvent: ((event: AgentEvent) => void) | undefined;
    api.sendAgentMessage.mockImplementation((_request, callback) => {
      onEvent = callback;
      return Promise.resolve({
        runId: "r1",
        threadId: "t1",
        startedSeq: 0,
        subscriptionId: "sub-send",
      });
    });
    await useAgentStore.getState().openThread("t1");
    await useAgentStore.getState().send("为什么慢");

    onEvent?.(event({ seq: 1, kind: "text_delta", text: "因为" }));
    onEvent?.(event({ seq: 2, kind: "text_delta", text: "磁盘满" }));
    const parts = useAgentStore.getState().streams.t1?.parts ?? [];
    expect(parts.filter((part) => part.type === "text").map((part) => part.text).join("")).toBe(
      "因为磁盘满",
    );
    // 同类增量续写同一段,不是一句一个 part。
    expect(parts).toHaveLength(1);

    // 受理后立刻刷一次快照:用户那一轮要马上可见,不能等切走再切回。
    await vi.waitFor(() => {
      expect(api.getAgentThread).toHaveBeenCalledTimes(2);
    });

    api.getAgentThread.mockResolvedValue(
      snapshot({ messages: [{ id: "m1", role: "user", content: "为什么慢", createdAt: 2 }] }),
    );
    onEvent?.(event({ seq: 3, kind: "final_response", text: "磁盘满", usage: {} }));
    await vi.waitFor(() => {
      expect(api.getAgentThread).toHaveBeenCalledTimes(3);
    });
  });

  it("发送只保留后端受理时那条订阅,不再补第二条(否则增量会被投两遍)", async () => {
    api.getAgentThread.mockResolvedValue(snapshot());
    api.sendAgentMessage.mockResolvedValue({
      runId: "r1",
      threadId: "t1",
      startedSeq: 4,
      subscriptionId: "sub-send",
    });
    await useAgentStore.getState().openThread("t1");
    await useAgentStore.getState().send("为什么慢");
    expect(api.attachAgentThread).not.toHaveBeenCalled();

    // 关闭时退订的必须是受理返回的订阅号。
    api.detachAgentThread.mockResolvedValue(undefined);
    useAgentStore.getState().closeThread();
    await vi.waitFor(() => {
      expect(api.detachAgentThread).toHaveBeenCalledWith("t1", "sub-send");
    });
  });

  it("发送失败保留错误可见并刷新快照", async () => {
    api.getAgentThread.mockResolvedValue(snapshot());
    api.sendAgentMessage.mockRejectedValue(new GatewayError("AGENT_BUSY", "已有一轮在进行"));
    await useAgentStore.getState().openThread("t1");
    await useAgentStore.getState().send("再问一次");
    expect(useAgentStore.getState().error).toBe("已有一轮在进行");
  });

  it("快照带回的新线程标题同步进列表:首轮自动命名立刻可见", async () => {
    useAgentStore.setState({
      threads: [snapshot().thread],
    });
    api.getAgentThread.mockResolvedValue(
      snapshot({ thread: { ...snapshot().thread, title: "web-01 为什么这么慢" } }),
    );
    api.sendAgentMessage.mockResolvedValue({
      runId: "r1",
      threadId: "t1",
      startedSeq: 0,
      subscriptionId: "sub-send",
    });
    await useAgentStore.getState().openThread("t1");
    await useAgentStore.getState().send("web-01 为什么这么慢");
    await vi.waitFor(() => {
      expect(useAgentStore.getState().threads[0]?.title).toBe("web-01 为什么这么慢");
    });
  });
});

describe("批准与取消", () => {
  it("逐台决策原样提交", async () => {
    api.getAgentThread.mockResolvedValue(snapshot());
    api.respondToolApproval.mockResolvedValue(true);
    await useAgentStore.getState().openThread("t1");
    await useAgentStore.getState().approve("a1", [
      { connId: "c1", decision: "allowed_once" },
      { connId: "c2", decision: "denied" },
    ]);
    expect(api.respondToolApproval).toHaveBeenCalledWith("a1", [
      { connId: "c1", decision: "allowed_once" },
      { connId: "c2", decision: "denied" },
    ]);
  });

  it("取消走后端并回报状态", async () => {
    api.cancelAgentRun.mockResolvedValue(true);
    useAgentStore.setState({ activeThreadId: "t1" });
    await useAgentStore.getState().cancel("r1");
    expect(api.cancelAgentRun).toHaveBeenCalledWith("t1", "r1");
  });
});

describe("新对话与生命周期(回归:连点不得堆出多个空对话)", () => {
  /** 造一条线程记录。 */
  function threadOf(id: string, lifecycle: "draft" | "active" | "archived") {
    return {
      id,
      title: id === "d1" ? "新对话" : "排查",
      approvalMode: "manual",
      boundSessionId: null,
      workspaceId: null,
      profileId: "p1",
      model: "glm-5.3",
      contextWindow: null,
      createdAt: 1,
      updatedAt: 2,
      pinnedAt: null,
      archivedAt: lifecycle === "archived" ? 9 : null,
      lifecycle,
    } as const;
  }

  it("连点两次「新对话」只发一次创建 IPC,并落在同一线程上", async () => {
    let release: (value: unknown) => void = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    api.createAgentThread.mockImplementation(() =>
      gate.then(() => threadOf("d1", "draft")),
    );
    api.getAgentThread.mockResolvedValue(
      snapshot({ thread: { ...snapshot().thread, id: "d1", lifecycle: "draft" } }),
    );
    const first = useAgentStore.getState().createThread();
    const second = useAgentStore.getState().createThread();
    release(undefined);
    const [a, b] = await Promise.all([first, second]);
    expect(api.createAgentThread).toHaveBeenCalledTimes(1);
    expect(a).toBe("d1");
    expect(b).toBe("d1");
    // 后端复用路径按 id 去重:下拉里不会出现两行同一线程。
    const drafts = useAgentStore.getState().threads.filter(
      (item) => item.lifecycle === "draft",
    );
    expect(drafts).toHaveLength(1);
  });

  it("已有可用草稿时点「新对话」直接打开,不再发创建 IPC", async () => {
    useAgentStore.setState({
      threads: [threadOf("d1", "draft")],
      profiles: [
        { id: "p1", enabled: true, hasKey: true, models: ["glm-5.3"] } as never,
      ],
      activeThreadId: null,
    });
    api.getAgentThread.mockResolvedValue(
      snapshot({ thread: { ...snapshot().thread, id: "d1", lifecycle: "draft" } }),
    );
    const id = await useAgentStore.getState().createThread();
    expect(api.createAgentThread).not.toHaveBeenCalled();
    expect(id).toBe("d1");
    expect(useAgentStore.getState().activeThreadId).toBe("d1");
  });

  it("归档当前打开的线程:列表移除、选中清空;恢复后回到列表", async () => {
    useAgentStore.setState({ threads: [threadOf("t1", "active")], activeThreadId: "t1" });
    api.archiveAgentThread.mockResolvedValue(threadOf("t1", "archived"));
    await useAgentStore.getState().archiveThread("t1");
    expect(useAgentStore.getState().threads).toHaveLength(0);
    expect(useAgentStore.getState().activeThreadId).toBeNull();

    api.restoreAgentThread.mockResolvedValue(threadOf("t1", "active"));
    const restored = await useAgentStore.getState().restoreThread("t1");
    expect(restored).toBe("t1");
    expect(useAgentStore.getState().threads[0]?.lifecycle).toBe("active");
  });

  it("归档失败错误可见,列表与选中不动", async () => {
    useAgentStore.setState({ threads: [threadOf("t1", "active")], activeThreadId: "t1" });
    api.archiveAgentThread.mockRejectedValue(
      new GatewayError("AGENT_BUSY", "该对话已有一轮在进行,请先等待或取消"),
    );
    await useAgentStore.getState().archiveThread("t1");
    expect(useAgentStore.getState().error).toBe("该对话已有一轮在进行,请先等待或取消");
    expect(useAgentStore.getState().threads).toHaveLength(1);
    expect(useAgentStore.getState().activeThreadId).toBe("t1");
  });
});

describe("接入点与记忆", () => {
  it("协议探测失败:后端结论原文原样返回,供弹窗就地展示", async () => {
    api.testAgentProfile.mockResolvedValue({
      supported: false,
      message: "接入点未能完成协议确认:HTTP 429",
      usage: null,
    });
    useAgentStore.setState({ error: null });
    const result = await useAgentStore.getState().probeProfile({
      id: "p1",
      protocol: "openai_responses",
      model: "some-model",
      baseUrl: "https://gateway.example/v1",
      apiKey: null,
    });
    expect(result?.supported).toBe(false);
    expect(result?.message).toContain("HTTP 429");
    expect(useAgentStore.getState().error).toBeNull();
  });

  it("协议探测拿不到结论(IPC 失败):原因写进 error,返回 null", async () => {
    api.testAgentProfile.mockRejectedValue(
      new GatewayError("AGENT_KEY_MISSING", "先填 API 密钥才能测试"),
    );
    useAgentStore.setState({ error: null });
    const result = await useAgentStore.getState().probeProfile({
      id: null,
      protocol: "openai_responses",
      model: "some-model",
      baseUrl: null,
      apiKey: null,
    });
    expect(result).toBeNull();
    expect(useAgentStore.getState().error).toBe("先填 API 密钥才能测试");
  });

  it("换模型成对落库:接入点与模型一起交给后端", async () => {
    useAgentStore.setState({
      threads: [{ id: "t1", profileId: "p1", model: "glm-5.3" } as never],
    });
    api.updateAgentThread.mockResolvedValue({
      id: "t1",
      profileId: "p2",
      model: "kimi-k3",
    });
    api.getAgentThread.mockResolvedValue(snapshot());
    await useAgentStore.getState().patchThread("t1", {
      selection: { profileId: "p2", model: "kimi-k3" },
    });
    expect(api.updateAgentThread).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: "t1",
        selection: { profileId: "p2", model: "kimi-k3" },
      }),
    );
  });

  it("切到自动档时,把风险同意标记与档位一并交给后端", async () => {
    useAgentStore.setState({
      threads: [{ id: "t1" } as never],
    });
    api.updateAgentThread.mockResolvedValue({ id: "t1", approvalMode: "auto" });
    api.getAgentThread.mockResolvedValue(
      snapshot({ thread: { ...snapshot().thread, approvalMode: "auto" } }),
    );
    expect(
      await useAgentStore.getState().patchThread("t1", {
        approvalMode: "auto",
        acceptRisk: true,
      }),
    ).toBe(true);
    expect(api.updateAgentThread).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: "t1",
        approvalMode: "auto",
        acceptRisk: true,
      }),
    );
    expect(useAgentStore.getState().snapshots.t1?.thread.approvalMode).toBe("auto");
  });

  it("改默认模型:还没发过消息的空对话跟着换成新默认", async () => {
    const draft = {
      id: "t-draft",
      title: "新对话",
      profileId: "p1",
      model: "glm-5.3",
      lifecycle: "draft",
    } as unknown as ReturnType<
      typeof useAgentStore.getState
    >["threads"][number];
    useAgentStore.setState({ threads: [draft] });
    api.setDefaultModel.mockResolvedValue({ profileId: "p2", model: "kimi-k3" });
    api.updateAgentThread.mockResolvedValue({ ...draft, profileId: "p2", model: "kimi-k3" });
    api.getAgentThread.mockResolvedValue(null);
    expect(
      await useAgentStore.getState().setDefaultModel({ profileId: "p2", model: "kimi-k3" }),
    ).toBe(true);
    await vi.waitFor(() =>
      expect(api.updateAgentThread).toHaveBeenCalledWith(
        expect.objectContaining({
          threadId: "t-draft",
          selection: { profileId: "p2", model: "kimi-k3" },
        }),
      ),
    );
  });

  it("设置默认模型:成功后写入 store;失败原因可见", async () => {
    api.setDefaultModel.mockResolvedValue({ profileId: "p2", model: "kimi-k3" });
    expect(
      await useAgentStore.getState().setDefaultModel({ profileId: "p2", model: "kimi-k3" }),
    ).toBe(true);
    expect(useAgentStore.getState().defaultModel).toEqual({
      profileId: "p2",
      model: "kimi-k3",
    });
    api.setDefaultModel.mockRejectedValue(
      new GatewayError("INVALID_ARGUMENT", "该模型接入点已停用"),
    );
    expect(
      await useAgentStore.getState().setDefaultModel({ profileId: "p2", model: "kimi-k3" }),
    ).toBe(false);
    expect(useAgentStore.getState().error).toBe("该模型接入点已停用");
  });

  it("加载列表时一并拉取生效的默认模型", async () => {
    api.getDefaultModel.mockResolvedValue({ profileId: "p1", model: "glm-5.3" });
    api.listAgentEnums.mockResolvedValue({
      protocols: [],
      approvalDecisions: [],
      memoryScopes: [],
      presetCategories: [],
      errorRawPrefix: "原始返回:",
    });
    await useAgentStore.getState().load();
    expect(useAgentStore.getState().defaultModel).toEqual({
      profileId: "p1",
      model: "glm-5.3",
    });
  });

  it("草稿里的模型已被移出接入点:不直接打开草稿,交给后端自愈", async () => {
    useAgentStore.setState({
      threads: [threadOf2("d1", "draft")],
      profiles: [{ id: "p1", enabled: true, hasKey: true, models: ["glm-5.4"] } as never],
      activeThreadId: null,
    });
    api.createAgentThread.mockResolvedValue(threadOf2("d1", "draft"));
    api.getAgentThread.mockResolvedValue(snapshot());
    await useAgentStore.getState().createThread();
    expect(api.createAgentThread).toHaveBeenCalledTimes(1);
  });

  it("停用记忆会写回后端", async () => {
    api.upsertAgentMemory.mockResolvedValue({ id: "m1", enabled: false });
    await useAgentStore.getState().saveMemory({
      id: "m1",
      scope: "global",
      connId: null,
      content: "日志位置",
      enabled: false,
    });
    expect(api.upsertAgentMemory).toHaveBeenCalledOnce();
    expect(useAgentStore.getState().memories[0]?.enabled).toBe(false);
  });

  it("内置提供商只拉一次,已拉过不再重复请求", async () => {
    api.listProviderPresets.mockResolvedValue([
      {
        id: "zhipu",
        label: "智谱 GLM",
        category: "vendor",
        website: "https://open.bigmodel.cn",
        apiKeyUrl: "https://open.bigmodel.cn",
        aliases: "",
        keyHint: null,
        versions: [
          {
            id: "zhipu:cn",
            plan: "",
            region: "国内",
            website: null,
            apiKeyUrl: null,
            anthropic: {
              baseUrl: "https://open.bigmodel.cn/api/anthropic",
              models: ["glm-5.4"],
              modelsUrl: "https://open.bigmodel.cn/api/anthropic/v1/models",
            },
            responses: {
              baseUrl: "https://open.bigmodel.cn/api/v1",
              models: ["glm-5.4"],
              modelsUrl: "https://open.bigmodel.cn/api/v1/models",
            },
          },
        ],
      },
    ]);
    await useAgentStore.getState().loadProviderFamilies();
    await useAgentStore.getState().loadProviderFamilies();
    expect(api.listProviderPresets).toHaveBeenCalledOnce();
    expect(useAgentStore.getState().providerFamilies).toHaveLength(1);
  });

  it("模型列表按端点缓存去重;刷新(force)绕过缓存重新请求", async () => {
    const request = {
      id: null,
      protocol: "anthropic_messages" as const,
      baseUrl: "https://open.bigmodel.cn/api/anthropic",
      apiKey: null,
    };
    api.listProfileModels.mockResolvedValue([{ id: "glm-5.3", ownedBy: null }]);
    await useAgentStore.getState().fetchProfileModels(request, false);
    // 同端点第二次(打开下拉):吃缓存,不发第二条 IPC。
    await useAgentStore.getState().fetchProfileModels(request, false);
    expect(api.listProfileModels).toHaveBeenCalledOnce();
    // 「刷新」按钮:force 绕过缓存,拿到新列表。
    api.listProfileModels.mockResolvedValue([
      { id: "glm-5.3", ownedBy: null },
      { id: "glm-5.4", ownedBy: null },
    ]);
    const models = await useAgentStore.getState().fetchProfileModels(request, true);
    expect(api.listProfileModels).toHaveBeenCalledTimes(2);
    expect(models).toHaveLength(2);
  });
});
