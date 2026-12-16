/**
 * Agent store:线程、快照、流式增量与批准状态的全局形态。
 *
 * 为什么要 store(而不只是组件 state):抽屉关闭会卸载对话组件,但后台运行继续,
 * 重新打开必须立刻看到历史与进行中的状态(AGENTS.md §4.1.1「不许死状态」)。
 * 事件按 `seq` 合并去重;失败保留可见并可重试,不吞后端原文。
 */
import { create } from "zustand";
import type {
  AgentEnumsDto,
  AgentEvent,
  AgentProfile,
  AgentStreamFragment,
  AgentThread,
  ApprovalChoice,
  DefaultModelDto,
  ApprovalDto,
  ListModelsRequestDto,
  MemoryDto,
  ProbeDto,
  ProviderFamilyDto,
  RemoteModelDto,
  ThreadSnapshotDto,
} from "@/types";
import {
  applyEvent,
  emptyFragment,
  foldEvents,
} from "@/lib/agent-events";
import * as api from "@/app/api";
import { isGatewayError } from "@/gateway";
import type { ModelSelection } from "@/gateway/agent";
import { useUiStore } from "@/stores/ui";

/** 线程 ID → 事件订阅 ID(放在 store 里而不是模块级变量:测试要能重置它)。 */
type Subscriptions = Record<string, string>;

/** Agent store 形状。 */
export interface AgentStore {
  /** 线程列表(未归档)。 */
  threads: AgentThread[];
  /** 已归档线程列表(打开归档弹窗时拉取)。 */
  archivedThreads: AgentThread[];
  /** 进行中的「新对话」创建(连点共享同一次 IPC;放 store 里便于测试重置)。 */
  creatingThread: Promise<string | null> | null;
  /** 模型接入点。 */
  profiles: AgentProfile[];
  /** 共享记忆。 */
  memories: MemoryDto[];
  /** 界面候选枚举(协议、批准决策、记忆作用域、提供商分类),一次随列表拉取。 */
  enums: AgentEnumsDto;
  /** 生效的默认模型(新对话用它起步;一个可用模型都没有时为 null)。 */
  defaultModel: DefaultModelDto | null;
  /** 内置提供商(「选择提供商」列表;后端单点定义端点事实)。 */
  providerFamilies: ProviderFamilyDto[];
  /** 远端模型列表缓存,键为 `协议|地址(空=官方)`;拉过一次的端点不必反复请求。 */
  profileModels: Record<string, RemoteModelDto[]>;
  /** 模型列表拉取进行中。 */
  fetchingModels: boolean;
  /** 当前打开的线程。 */
  activeThreadId: string | null;
  /** 线程快照。 */
  snapshots: Record<string, ThreadSnapshotDto | null>;
  /** 线程流式增量。 */
  streams: Record<string, AgentStreamFragment>;
  /** 各线程当前的订阅句柄(退订要用,界面不读它)。 */
  subscriptions: Subscriptions;
  /** 首次加载进行中。 */
  loading: boolean;
  /** 最近一次失败原因(界面可见并可重试)。 */
  error: string | null;
  /** 拉取列表与配置。 */
  load(): Promise<void>;
  /** 打开线程(拉快照 + 订阅事件)。 */
  openThread(threadId: string): Promise<void>;
  /** 关闭当前订阅(离开页面时调用)。 */
  closeThread(): void;
  /** 新建并打开线程(取或建唯一「未发送」草稿;连点共享同一次创建)。 */
  createThread(selection?: ModelSelection, title?: string): Promise<string | null>;
  /** 删除线程(成功返回 true;失败把原因写入 error 并返回 false,供确认弹窗保持打开)。 */
  removeThread(threadId: string): Promise<boolean>;
  /** 归档线程(归档当前打开的线程时清空选中,回空态;成功返回 true,失败原因写入 error)。 */
  archiveThread(threadId: string): Promise<boolean>;
  /** 恢复归档线程(成功返回线程 ID,调用方决定是否顺手打开)。 */
  restoreThread(threadId: string): Promise<string | null>;
  /** 拉取已归档线程列表。 */
  loadArchivedThreads(): Promise<void>;
  /** 改线程属性(置顶/改名后按后端同款顺序重排:置顶在前,其余按更新时间倒序;成功返回 true,失败原因写入 error)。 */
  patchThread(
    threadId: string,
    patch: Partial<Pick<AgentThread, "title" | "approvalMode">> & {
      /** 把档位切到「自动」的风险同意:用户在确认弹窗里点过「允许自动执行」才传 true。 */
      acceptRisk?: boolean;
      /** 换模型:接入点与模型成对传入。 */
      selection?: ModelSelection;
      boundSessionId?: string | null;
      workspaceId?: string | null;
      pinned?: boolean;
    },
  ): Promise<boolean>;
  /** 发起一轮。 */
  send(prompt: string): Promise<boolean>;
  /** 取消一轮。 */
  cancel(runId: string): Promise<void>;
  /** 继续一轮暂停的运行(断点上下文由后端保存)。 */
  resume(runId: string): Promise<void>;
  /** 逐台批准。 */
  approve(requestId: string, choices: ApprovalChoice[]): Promise<void>;
  /** 保存模型接入点(成功返回保存后的配置,供新建后立刻探测)。 */
  saveProfile(request: Parameters<typeof api.upsertAgentProfile>[0]): Promise<AgentProfile | null>;
  /** 删除模型接入点。 */
  removeProfile(id: string): Promise<void>;
  /** 测试接入点协议(直接探测表单当前值,不落库);返回后端的探测结论原文,IPC 失败时为 null(原因写入 error)。 */
  probeProfile(request: Parameters<typeof api.testAgentProfile>[0]): Promise<ProbeDto | null>;
  /** 拉取生效的默认模型(进模型页、增删接入点后调用)。 */
  loadDefaultModel(): Promise<void>;
  /** 设置默认模型(成功返回 true;失败原因写入 error)。 */
  setDefaultModel(selection: ModelSelection): Promise<boolean>;
  /** 拉取内置提供商(静态表,进模型配置页时拉一次;已拉过则跳过)。 */
  loadProviderFamilies(): Promise<void>;
  /** 拉取远端模型列表(表单「获取模型列表」;按端点缓存,失败原文可见可重试)。 */
  fetchProfileModels(
    request: ListModelsRequestDto,
    force: boolean,
  ): Promise<RemoteModelDto[]>;
  /** 保存记忆(成功返回 true;失败把原因写入 error 并返回 false,供界面保留草稿)。 */
  saveMemory(request: Parameters<typeof api.upsertAgentMemory>[0]): Promise<boolean>;
  /** 删除记忆。 */
  removeMemory(id: string): Promise<void>;
  /** 清除错误提示。 */
  dismissError(): void;
  /** 写一条用户可见的错误提示(界面不再直接改 store)。 */
  setError(message: string): void;
  /** 合并一条流式事件(订阅回调使用)。 */
  applyEvent(event: AgentEvent): void;
}

/**
 * 与后端列表同一顺序:置顶在前(组内按置顶时间倒序),其余按更新时间倒序。
 * 置顶/改名只改了单条记录,本地按同一规则重排即可,不必重拉整张列表。
 */
function sortThreads(threads: AgentThread[]): AgentThread[] {
  return [...threads].sort((a, b) => {
    const pinned = Number(b.pinnedAt != null) - Number(a.pinnedAt != null);
    if (pinned !== 0) return pinned;
    if (a.pinnedAt != null && b.pinnedAt != null) return b.pinnedAt - a.pinnedAt;
    return b.updatedAt - a.updatedAt;
  });
}

/** 拉取快照并合并(失败时保留旧数据并回报错误)。 */
async function refreshSnapshot(
  threadId: string,
  set: (partial: Partial<AgentStore>) => void,
  get: () => AgentStore,
): Promise<void> {
  try {
    const snapshot = await api.getAgentThread(threadId);
    set({
      snapshots: { ...get().snapshots, [threadId]: snapshot },
      // 快照里的线程记录可能带新事实(首轮自动命名、绑定会话改动),
      // 同步回列表,否则要等重开面板才看得见新标题。
      threads: get().threads.map((thread) =>
        thread.id === threadId ? snapshot.thread : thread,
      ),
    });
  } catch (error) {
    set({ error: messageOf(error) });
  }
}

/** 从异常里取用户可读文案。 */
function messageOf(error: unknown): string {
  if (isGatewayError(error)) return `${error.message}`;
  if (error instanceof Error) return error.message;
  return "未知错误";
}

/** 模型列表缓存键:`协议|地址(空=官方)`。 */
function modelsCacheKey(request: ListModelsRequestDto): string {
  const baseUrl = request.baseUrl?.trim() ?? "";
  return `${request.protocol}|${baseUrl ? baseUrl : ""}`;
}

export const useAgentStore = create<AgentStore>((set, get) => ({
  threads: [],
  archivedThreads: [],
  creatingThread: null,
  profiles: [],
  memories: [],
  // 枚举进页时由 load() 拉取。
  enums: {
    protocols: [],
    approvalDecisions: [],
    memoryScopes: [],
    presetCategories: [],
    errorRawPrefix: "",
  },
  defaultModel: null,
  providerFamilies: [],
  profileModels: {},
  fetchingModels: false,
  activeThreadId: null,
  snapshots: {},
  streams: {},
  subscriptions: {},
  loading: false,
  error: null,

  async load() {
    set({ loading: true, error: null });
    try {
      const [threads, profiles, memories, enums, defaultModel] = await Promise.all([
        api.listAgentThreads(),
        api.listAgentProfiles(),
        api.listAgentMemories(),
        api.listAgentEnums(),
        api.getDefaultModel(),
      ]);
      set({ threads, profiles, memories, enums, defaultModel, loading: false });
    } catch (error) {
      set({ loading: false, error: messageOf(error) });
    }
  },

  async openThread(threadId) {
    set({ activeThreadId: threadId, error: null });
    await refreshSnapshot(threadId, set, get);
    const snapshot = get().snapshots[threadId];
    // 已有终态(无进行中的运行)时不必订阅,避免无意义连接。
    if (!snapshot || snapshot.running.length === 0) return;
    // 仍在进行的那一轮先按已发布的日志铺底:重开面板才看得见此前流出的思考与步骤,
    // 之后的增量靠序号游标续接,不会重复(AGENTS.md §5 一轮只有一条时间线)。
    const running = snapshot.runs.find((run) => run.runId === snapshot.running[0]);
    set({
      streams: { ...get().streams, [threadId]: foldEvents(running?.timeline ?? []) },
    });
    get().closeThread();
    try {
      const subscriptionId = await api.attachAgentThread(
        threadId,
        snapshot.latestSeq,
        (event) => get().applyEvent(event),
      );
      set({ subscriptions: { ...get().subscriptions, [threadId]: subscriptionId } });
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  closeThread() {
    const threadId = get().activeThreadId;
    if (!threadId) return;
    const { [threadId]: subscriptionId, ...rest } = get().subscriptions;
    set({ subscriptions: rest });
    if (subscriptionId) {
      void api.detachAgentThread(threadId, subscriptionId).catch(() => undefined);
    }
  },

  async createThread(selection, title) {
    // 本地已有可用「未发送」草稿:直接打开它,零 IPC 即时响应 ——
    // 连点「新对话」永远落在同一个空对话上(后端取或建语义兜底,这里只是省一跳)。
    // 草稿选的模型已不可用时仍走 IPC,让后端做模型自愈。
    const draft = get().threads.find((thread) => thread.lifecycle === "draft");
    const draftUsable =
      draft &&
      get().profiles.some(
        (profile) =>
          profile.id === draft.profileId &&
          profile.enabled && profile.hasKey &&
          profile.models.includes(draft.model),
      );
    if (draft && draftUsable) {
      await get().openThread(draft.id);
      return draft.id;
    }
    // single-flight:创建进行中时,重复点击共享同一次 IPC,不再发第二条。
    if (!get().creatingThread) {
      const flight = (async () => {
        try {
          const thread = await api.createAgentThread({ selection, title });
          // 后端可能复用既有草稿(并发窗口):按 id 去重,下拉里不许出现两行同一线程。
          set({
            threads: [thread, ...get().threads.filter((item) => item.id !== thread.id)],
          });
          await get().openThread(thread.id);
          return thread.id;
        } catch (error) {
          set({ error: messageOf(error) });
          return null;
        } finally {
          set({ creatingThread: null });
        }
      })();
      set({ creatingThread: flight });
    }
    return get().creatingThread;
  },

  async removeThread(threadId) {
    try {
      await api.deleteAgentThread(threadId);
      const snapshots = { ...get().snapshots };
      delete snapshots[threadId];
      const wasActive = get().activeThreadId === threadId;
      set({
        threads: get().threads.filter((thread) => thread.id !== threadId),
        archivedThreads: get().archivedThreads.filter((thread) => thread.id !== threadId),
        snapshots,
        activeThreadId: wasActive ? null : get().activeThreadId,
      });
      if (wasActive) get().closeThread();
      return true;
    } catch (error) {
      set({ error: messageOf(error) });
      return false;
    }
  },

  async archiveThread(threadId) {
    try {
      const archived = await api.archiveAgentThread(threadId);
      const wasActive = get().activeThreadId === threadId;
      set({
        threads: get().threads.filter((thread) => thread.id !== threadId),
        activeThreadId: wasActive ? null : get().activeThreadId,
      });
      if (wasActive) get().closeThread();
      // 归档可逆,不弹确认;toast 把恢复路径随操作送达,不留"东西去哪了"的疑惑。
      useUiStore.getState().toast(`已归档“${archived.title}”,可在“已归档的对话”里恢复`);
      void get().loadArchivedThreads();
      return true;
    } catch (error) {
      set({ error: messageOf(error) });
      return false;
    }
  },

  async restoreThread(threadId) {
    try {
      const restored = await api.restoreAgentThread(threadId);
      set({
        threads: [restored, ...get().threads.filter((item) => item.id !== restored.id)],
      });
      useUiStore.getState().toast(`已恢复“${restored.title}”`);
      void get().loadArchivedThreads();
      return restored.id;
    } catch (error) {
      set({ error: messageOf(error) });
      return null;
    }
  },

  async loadArchivedThreads() {
    try {
      set({ archivedThreads: await api.listArchivedAgentThreads() });
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  async patchThread(threadId, patch) {
    try {
      const updated = await api.updateAgentThread({
        threadId,
        title: patch.title,
        approvalMode: patch.approvalMode,
        acceptRisk: patch.acceptRisk,
        boundSessionId: patch.boundSessionId,
        workspaceId: patch.workspaceId,
        selection: patch.selection,
        pinned: patch.pinned,
      });
      set({
        threads: sortThreads(
          get().threads.map((thread) => (thread.id === updated.id ? updated : thread)),
        ),
      });
      await refreshSnapshot(threadId, set, get);
      return true;
    } catch (error) {
      set({ error: messageOf(error) });
      return false;
    }
  },

  async send(prompt) {
    const threadId = get().activeThreadId;
    // 返回这一发是否被受理:没受理时输入区把输入留在框里,用户改完直接再发。
    if (!threadId) return false;
    const snapshot = get().snapshots[threadId];
    get().closeThread();
    set({
      streams: { ...get().streams, [threadId]: { ...emptyFragment(), seq: snapshot?.latestSeq ?? 0 } },
      error: null,
    });
    try {
      // 受理时后端已把这条 Channel 注册成本轮唯一订阅,不能再 attach 第二条:
      // 两条 sink 会把同一批增量各投一次,表格与段落会被拼成重复内容。
      const accepted = await api.sendAgentMessage(
        { threadId, prompt },
        (event) => get().applyEvent(event),
      );
      set({
        subscriptions: { ...get().subscriptions, [threadId]: accepted.subscriptionId },
      });
      // 用户消息在受理前已落库,立刻刷一次快照,否则要等切走再切回才看得见;
      // 快照里的线程记录同步回列表(首轮自动命名、草稿升为正式对话都在这一步可见)。
      await refreshSnapshot(threadId, set, get);
      return true;
    } catch (error) {
      set({ error: messageOf(error) });
      await refreshSnapshot(threadId, set, get);
      return false;
    }
  },

  /** 合并一条事件(导出给组件订阅回调使用)。 */
  applyEvent(event: AgentEvent) {
    // 运行结束后落库的内容要靠快照补齐,这里只维护增量与待批准视图。
    const current = get().streams[event.threadId] ?? emptyFragment();
    const next = applyEvent(current, event);
    set({ streams: { ...get().streams, [event.threadId]: next } });
    if (event.kind === "approval_required" || event.kind === "final_response") {
      // 终态快照同步回列表(草稿升为正式对话、自动命名都在这一步可见)。
      void refreshSnapshot(event.threadId, set, get);
    }
    if (event.kind === "run_failed" || event.kind === "run_cancelled") {
      void refreshSnapshot(event.threadId, set, get);
    }
    if (event.kind === "run_cancelled") {
      useUiStore.getState().toast("已取消这一轮;已发出的命令不会自动撤回");
      void refreshSnapshot(event.threadId, set, get);
    }
    if (event.kind === "run_paused") {
      useUiStore.getState().toast("已连续执行到轮数上限,暂停;可继续接着跑");
      void refreshSnapshot(event.threadId, set, get);
    }
  },

  async cancel(runId) {
    const threadId = get().activeThreadId;
    if (!threadId) return;
    try {
      await api.cancelAgentRun(threadId, runId);
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  async resume(runId) {
    const threadId = get().activeThreadId;
    if (!threadId) return;
    const snapshot = get().snapshots[threadId];
    get().closeThread();
    set({
      streams: { ...get().streams, [threadId]: { ...emptyFragment(), seq: snapshot?.latestSeq ?? 0 } },
      error: null,
    });
    try {
      // 与发起一轮同一手法:这条 Channel 是本轮唯一订阅,不能 attach 第二条。
      const accepted = await api.resumeAgentRun(threadId, runId, (event) =>
        get().applyEvent(event),
      );
      set({
        subscriptions: { ...get().subscriptions, [threadId]: accepted.subscriptionId },
      });
      await refreshSnapshot(threadId, set, get);
    } catch (error) {
      set({ error: messageOf(error) });
      await refreshSnapshot(threadId, set, get);
    }
  },

  async approve(requestId, choices) {
    const threadId = get().activeThreadId;
    try {
      await api.respondToolApproval(requestId, choices);
      if (threadId) await refreshSnapshot(threadId, set, get);
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  async saveProfile(request) {
    try {
      const saved = await api.upsertAgentProfile(request);
      const others = get().profiles.filter((profile) => profile.id !== saved.id);
      set({ profiles: [...others, saved] });
      // 第一个接入点保存后默认模型就有了;删模型也可能让默认失效,统一重拉。
      void get().loadDefaultModel();
      useUiStore.getState().toast(`已保存模型接入点：${saved.label}`);
      return saved;
    } catch (error) {
      set({ error: messageOf(error) });
      return null;
    }
  },

  async removeProfile(id) {
    try {
      await api.deleteAgentProfile(id);
      set({ profiles: get().profiles.filter((profile) => profile.id !== id) });
      void get().loadDefaultModel();
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  async probeProfile(request) {
    // 结论原文交给调用方就地展示(弹窗内 Alert),不在这里弹 toast、也不写 error:
    // 只有 IPC 本身失败(拿不到结论)才把原因写进 error。
    try {
      return await api.testAgentProfile(request);
    } catch (error) {
      set({ error: messageOf(error) });
      return null;
    }
  },

  async loadDefaultModel() {
    try {
      set({ defaultModel: await api.getDefaultModel() });
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  async setDefaultModel(selection) {
    try {
      const saved = await api.setDefaultModel(selection);
      set({ defaultModel: saved });
      // 还没发过消息的空对话跟着换成新默认:否则改完默认回来,「新对话」仍是旧模型。
      const draft = get().threads.find((thread) => thread.lifecycle === "draft");
      if (draft && (draft.profileId !== saved.profileId || draft.model !== saved.model)) {
        void get().patchThread(draft.id, { selection: saved });
      }
      return true;
    } catch (error) {
      set({ error: messageOf(error) });
      return false;
    }
  },

  async loadProviderFamilies() {
    if (get().providerFamilies.length > 0) return;
    try {
      set({ providerFamilies: await api.listProviderPresets() });
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  async fetchProfileModels(request, force) {
    const cacheKey = modelsCacheKey(request);
    const cached = get().profileModels[cacheKey];
    // 「刷新」入口传 force=true 绕过缓存:供应商上新模型后能拿到新列表,
    // 缓存只服务于「同一弹窗里重复打开下拉」的去重。
    if (cached && !force) return cached;
    set({ fetchingModels: true });
    try {
      const models = await api.listProfileModels(request);
      set({
        profileModels: { ...get().profileModels, [cacheKey]: models },
        fetchingModels: false,
      });
      return models;
    } catch (error) {
      // 失败原文由调用方就地展示并允许重试,不吞成固定文案(AGENTS.md §6)。
      set({ fetchingModels: false });
      throw error;
    }
  },

  async saveMemory(request) {
    try {
      const saved = await api.upsertAgentMemory(request);
      const others = get().memories.filter((memory) => memory.id !== saved.id);
      set({ memories: [...others, saved] });
      return true;
    } catch (error) {
      set({ error: messageOf(error) });
      return false;
    }
  },

  async removeMemory(id) {
    try {
      await api.deleteAgentMemory(id);
      set({ memories: get().memories.filter((memory) => memory.id !== id) });
    } catch (error) {
      set({ error: messageOf(error) });
    }
  },

  dismissError() {
    set({ error: null });
  },

  setError(message) {
    set({ error: message });
  },
}));

/** 待批准请求(从快照里取,界面常驻可见)。 */
export function pendingOf(snapshot: ThreadSnapshotDto | null): ApprovalDto[] {
  return snapshot?.pending ?? [];
}
