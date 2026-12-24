/**
 * shadcn base 对话组件的行为回归测试(AGENTS.md §9:测用户可见行为)。
 *
 * 锁九件事:
 * 1. 审计轨迹说人话(中文动作 + 连接名 + 耗时),不出现内部工具名与裸 ID;
 * 2. 待批准是"每台一个决定",默认拒绝,提交出去的逐台决策与界面选择一致;
 * 3. 命令与输出用 CodeBlock,不回退成手写 `<pre>`;
 * 4. 时间线按发生顺序交错:思考与每次工具调用各占一行、默认折叠,行上只有动作名与
 *    入参预览,不报步数、不拼摘要;点开才看到逐台状态与入参(CodeBlock);
 * 5. 思考原文整段走 Reasoning 折叠,不被拆成一行行假步骤,想的时候也不自动展开;
 * 6. 上下文用量按模型窗口报百分比,没有分母就不报百分比、不留空壳;
 * 7. 新对话还没有用量、徽标不渲染时,输入区发送键仍右对齐 —— 对齐寄存在永远
 *    在场的发送/停止键上,不寄存在按需渲染的用量徽标上(4578753 引入的回归);
 * 8. 模型选择跟输入区走:键上回显线程当前接入点,选中即按线程落库;
 * 9. 模式切换跟输入区走:只有手动 / 自动两档,候选取设置契约,每档只显示档位名;
 *    选「自动」先弹风险确认,用户同意才带着同意标记按线程落库,取消则什么都不改;
 *    切回手动直接落库;+ 占位键没能力就禁用,不摆可点的假开关;
 * 10. 面板头部一行:对话切换(Thread Selector)键上回显线程标题、菜单给相对时间;
 *     抬头的台数合并成一枚键,点开才见主机清单,不再单列"在线会话"计数徽章。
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
import type {
  AgentThread,
  AgentToolPart,
  ApprovalDto,
  AuditDto,
  AgentProfile,
  SettingSpec,
  TargetDto,
  ThreadSnapshotDto,
} from "@/types";
import { ApprovalCard } from "./approval-card";
import { AuditList } from "./audit-list";
import { ContextUsage } from "./context-usage";
import { Reasoning } from "./reasoning";
import { ThreadComposer } from "./thread-composer";
import { ToolStep } from "./tool-step";
import { ThreadHeader } from "./thread-header";
import { ThreadSelector } from "./thread-selector";
import { useAgentStore } from "@/stores/agent";
import { useConnectionsStore } from "@/stores/connections";
import { useSessionsStore } from "@/stores/sessions";
import { useSettingsStore } from "@/stores/settings";

const api = vi.hoisted(() => ({
  listAgentAudit: vi.fn(),
  respondToolApproval: vi.fn(),
  updateAgentThread: vi.fn(),
  deleteAgentThread: vi.fn(),
  getAgentThread: vi.fn(),
}));

vi.mock("@/app/api", () => api);

const routerPush = vi.hoisted(() => vi.fn());
// 模型菜单空态里有「去设置添加」的跳转,组件测试不需要真的路由器。
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush }),
  usePathname: () => "/",
}));

/** 一条执行成功的审计行。 */
const okAudit = {
  id: "c1",
  runId: "r1",
  toolName: "exec",
  category: "read_only",
  connId: "k1",
  argsJson: '{"argv":["df","-h"]}',
  status: "ok",
  approval: null,
  outputExcerpt: "/dev/sda1 50G 48G 2G 96% /",
  durationMs: 2500,
} as unknown as AuditDto;

/** 一条被拒绝、从未执行的审计行。 */
const deniedAudit = {
  id: "c2",
  runId: "r1",
  toolName: "write_file",
  category: "mutating",
  connId: "k1",
  argsJson: '{"path":"/etc/hosts"}',
  status: "denied",
  approval: "denied",
  outputExcerpt: null,
  durationMs: null,
} as unknown as AuditDto;

/** 一批涉及两台主机的待批准请求。 */
const approval = {
  requestId: "q1",
  threadId: "t1",
  toolName: "exec",
  category: "mutating",
  argsJson: '{"argv":["systemctl","restart","nginx"]}',
  reason: "这一步会改动服务器",
  targets: [
    { connId: "k1", connName: "web-01" },
    { connId: "k2", connName: "web-02" },
  ],
} as unknown as ApprovalDto;

beforeEach(() => {
  vi.clearAllMocks();
  useAgentStore.setState({
    activeThreadId: "t1",
    streams: {},
    snapshots: {},
    enums: {
      protocols: ["openai_responses", "anthropic_messages"],
      approvalDecisions: ["denied", "allowed_once", "allowed_always"],
      memoryScopes: ["global", "connection"],
      presetCategories: [],
      errorRawPrefix: "原始返回:",
    },
  });
  // 连接树只用来把 connId 翻成用户起的名字。
  useConnectionsStore.setState({
    tree: [
      {
        kind: "connection",
        id: "k1",
        name: "web-01",
        host: "10.0.0.1",
        port: 22,
        username: "root",
        groupId: null,
        authMethod: "password",
        encoding: "utf-8",
        hasStoredPassword: true,
        hasStoredPassphrase: false,
        privateKeyPath: null,
        remark: null,
        tagColor: null,
        position: 0,
      },
    ],
  });
  api.listAgentAudit.mockResolvedValue([okAudit, deniedAudit]);
  api.respondToolApproval.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

describe("操作记录(Trace + CodeBlock)", () => {
  it("一行说一件事:中文动作、连接名、耗时", async () => {
    render(<AuditList threadId="t1" />);
    expect(await screen.findByText("执行命令完成")).toBeTruthy();
    expect(screen.getByText(/web-01 · 只读取证 · 2\.5 秒/)).toBeTruthy();
    // 内部工具名与裸 ID 不进主文案。
    expect(screen.queryByText("exec")).toBeNull();
    expect(screen.queryByText("k1")).toBeNull();
  });

  it("没执行过的主机不谎报耗时;入参用 CodeBlock 而不是 <pre>", async () => {
    const { container } = render(<AuditList threadId="t1" />);
    const deniedLine = await screen.findByText("未执行：写入文件");
    expect(container.querySelector("pre")).toBeNull();
    expect(screen.queryByText("0 毫秒")).toBeNull();
    fireEvent.click(deniedLine);
    expect(await screen.findByText(/path: \/etc\/hosts/)).toBeTruthy();
  });
});

describe("工具调用(Tool Step)", () => {
  /** 一次已完成的单台调用:带入参。 */
  const okStep: AgentToolPart = {
    type: "tool",
    id: "c1",
    toolName: "exec",
    argsJson: '{"argv":["df","-h"]}',
    done: true,
    ok: true,
    targets: { k1: { connName: "web-01", status: "ok" } },
  };
  /** 一次扇出两台的调用:一台成功、一台失败。 */
  const mixedStep: AgentToolPart = {
    type: "tool",
    id: "c2",
    toolName: "exec",
    argsJson: '{"argv":["df","-h"]}',
    done: false,
    targets: {
      k1: { connName: "web-01", status: "ok" },
      k2: { connName: "web-02", status: "failed" },
    },
  };

  it("行上只有动作名与入参预览,默认折叠,不报步数也不拼摘要", () => {
    const { container } = render(<ToolStep step={okStep} active={false} />);
    const trigger = screen.getByRole("button", { name: /执行命令/ });
    expect(trigger.textContent).toContain("执行命令");
    expect(trigger.textContent).toContain("df -h");
    const panel = container.querySelector("[data-slot=trace-collapsible-content]");
    expect(panel?.hasAttribute("hidden")).toBe(true);
    expect(container.textContent).not.toMatch(/这一段|走了|摘要/);
  });

  it("点开才看到逐台状态与入参(CodeBlock,不是手写 pre)", () => {
    const { container } = render(<ToolStep step={mixedStep} active={false} />);
    const trigger = screen.getByRole("button", { name: /执行命令失败/ });
    expect(trigger.textContent).toContain("执行命令失败");
    fireEvent.click(trigger);
    const panel = container.querySelector("[data-slot=trace-collapsible-content]");
    expect(panel?.hasAttribute("hidden")).toBe(false);
    expect(screen.getByText("执行命令完成")).toBeTruthy();
    expect(screen.getByText("web-01")).toBeTruthy();
    expect(screen.getByText("web-02")).toBeTruthy();
    expect(container.querySelector("[data-slot=code-block]")?.textContent).toContain("df -h");
    // 命令只在 CodeBlock 里(不手写 <pre>)。
    const pres = [...container.querySelectorAll("pre")];
    expect(pres.every((pre) => pre.closest("[data-slot=code-block]"))).toBe(true);
  });

  it("运行中的行进行中;停下的那一轮不留永远在转的状态", () => {
    const running: AgentToolPart = {
      ...okStep,
      id: "c3",
      done: false,
      targets: { k1: { connName: "web-01", status: "running" } },
    };
    const rowStatus = (root: HTMLElement) =>
      root.querySelector(
        "[data-slot=trace-collapsible-trigger] [data-status=running]",
      );
    const first = render(<ToolStep step={running} active />);
    expect(rowStatus(first.container)).toBeTruthy();
    first.unmount();
    const settled = render(<ToolStep step={running} active={false} />);
    expect(rowStatus(settled.container)).toBeNull();
  });

  it("有输出或错误时展开可见;没有时不再渲染多余结果块", () => {
    const withOutput: AgentToolPart = {
      ...okStep,
      id: "c4",
      targets: {
        k1: {
          connName: "web-01",
          status: "ok",
          outputExcerpt: "/dev/sda1 50G 10G 40G 20% /",
        },
        k2: {
          connName: "web-02",
          status: "failed",
          error: "Permission denied",
        },
      },
    };
    const { container, unmount } = render(<ToolStep step={withOutput} active={false} />);
    fireEvent.click(screen.getByRole("button", { name: /执行命令失败/ }));
    const blocks = container.querySelectorAll("[data-slot=code-block]");
    expect(blocks).toHaveLength(3);
    expect(screen.getByText("/dev/sda1 50G 10G 40G 20% /")).toBeTruthy();
    expect(screen.getByText("Permission denied")).toBeTruthy();
    unmount();

    const emptyResult = render(<ToolStep step={okStep} active={false} />);
    fireEvent.click(screen.getByRole("button", { name: /执行命令/ }));
    expect(emptyResult.container.querySelectorAll("[data-slot=code-block]")).toHaveLength(1);
    expect(emptyResult.container.textContent).not.toContain("无输出");
  });

  it("内部枚举原值与工具名不进界面正文", () => {
    const { container } = render(<ToolStep step={mixedStep} active={false} />);
    expect(container.textContent).not.toMatch(
      /reasoning_delta|target_state|awaiting_approval/,
    );
    expect(container.textContent).not.toContain("exec");
  });
});

describe("思考过程(Reasoning)", () => {
  const text = "这台机器负载偏高。先看磁盘占用是否满了。";

  it("一行「思考过程」默认折叠,点开才看到原文(整段呈现,不拆成假步骤)", () => {
    const { container } = render(<Reasoning text={text} thinking={false} />);
    expect(screen.getByText("思考过程")).toBeTruthy();
    const panel = container.querySelector("[data-slot=trace-collapsible-content]");
    expect(panel?.hasAttribute("hidden")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "思考过程" }));
    expect(panel?.hasAttribute("hidden")).toBe(false);
    expect(screen.getAllByText(text)).toHaveLength(1);
  });

  it("想的时候仍是折叠的一行,只是行状态变成进行中", () => {
    const { container } = render(<Reasoning text={text} thinking />);
    expect(screen.getByText("思考过程")).toBeTruthy();
    expect(screen.queryByText("正在思考")).toBeNull();
    expect(container.querySelector("[data-status=running]")).toBeTruthy();
    const panel = container.querySelector("[data-slot=trace-collapsible-content]");
    expect(panel?.hasAttribute("hidden")).toBe(true);
  });

  it("没有推理原文时不留空块", () => {
    const { container } = render(<Reasoning text="" thinking />);
    expect(container.textContent).toBe("");
  });
});

describe("待批准(每台一个 Item + ToggleGroup)", () => {
  it("默认全部拒绝;只改一台就只放行那一台", async () => {
    render(<ApprovalCard approval={approval} />);
    expect(screen.getByText(/systemctl restart nginx/)).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "本次允许" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "确认" }));

    await waitFor(() => expect(api.respondToolApproval).toHaveBeenCalled());
    const [, choices] = api.respondToolApproval.mock.calls[0] as [
      string,
      Array<{ connId: string; decision: string }>,
    ];
    expect(choices).toEqual([
      { connId: "k1", decision: "allowed_once" },
      { connId: "k2", decision: "denied" },
    ]);
  });

  it("每台都要单独决定,不提供整批永久放行", () => {
    render(<ApprovalCard approval={approval} />);
    expect(screen.getByLabelText("web-01 的处理方式")).toBeTruthy();
    expect(screen.getByLabelText("web-02 的处理方式")).toBeTruthy();
    expect(screen.queryByText(/永久允许/)).toBeNull();
    expect(screen.queryByText(/始终允许/)).toBeNull();
  });

  it("单台主机不再重复一行目标主机:主机名只在逐台行里出现一次", () => {
    const single = {
      ...approval,
      targets: [{ connId: "k1", connName: "web-01" }],
    } as unknown as ApprovalDto;
    render(<ApprovalCard approval={single} />);
    expect(screen.queryByText(/目标主机：/)).toBeNull();
    expect(screen.getAllByText("web-01")).toHaveLength(1);
  });
});

describe("上下文用量(Context pattern)", () => {
  it("有窗口时报百分比,分母是模型窗口", () => {
    cleanup();
    render(
      <ContextUsage
        used={400}
        contextWindow={1000}
        usage={{ totalTokens: 400 }}
      />,
    );
    expect(screen.getByText("40%")).toBeTruthy();
  });

  it("窗口未知时不报百分比,也不拿猜的数当分母", () => {
    cleanup();
    render(<ContextUsage used={400} contextWindow={null} />);
    expect(screen.getByText("400 tokens")).toBeTruthy();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("超过窗口封顶 100%,不报出 130% 这种让人误读的数", () => {
    cleanup();
    render(<ContextUsage used={1300} contextWindow={1000} />);
    expect(screen.getByText("100%")).toBeTruthy();
  });

  it("还没有用量时整块不渲染,不留空壳", () => {
    cleanup();
    const { container } = render(
      <ContextUsage used={0} contextWindow={1000} />,
    );
    expect(container.textContent).toBe("");
  });
});

describe("对话输入区(ThreadComposer)", () => {
  it("新对话还没有用量、徽标不渲染时,发送键所在一组仍右对齐", () => {
    cleanup();
    render(
      <ThreadComposer
        threadId="t1"
        busy={false}
        runningId={null}
        profileId=""
        model=""
        approvalMode="manual"
        workspaceId={null}
        used={0}
        contextWindow={1000}
      />,
    );
    expect(screen.queryByText(/上下文/)).toBeNull();
    const send = screen.getByLabelText("发送");
    expect((send.parentElement as HTMLElement).className).toContain("ml-auto");
  });

  it("运行中的停止键同组右对齐,不随状态切换掉对齐", () => {
    cleanup();
    render(
      <ThreadComposer
        threadId="t1"
        busy
        runningId="r1"
        profileId=""
        model=""
        approvalMode="manual"
        workspaceId={null}
        used={400}
        contextWindow={1000}
      />,
    );
    const stop = screen.getByLabelText("取消");
    expect((stop.parentElement as HTMLElement).className).toContain("ml-auto");
  });

  it("占位文案是「输入消息…」,键盘提示放进悬浮提示", () => {
    cleanup();
    render(
      <ThreadComposer
        threadId="t1"
        busy={false}
        runningId={null}
        profileId=""
        model=""
        approvalMode="manual"
        workspaceId={null}
        used={0}
        contextWindow={1000}
      />,
    );
    const textarea = screen.getByLabelText(
      "向 Agent 提问",
    ) as HTMLTextAreaElement;
    expect(textarea.placeholder).toBe("输入消息…");
    expect(textarea.title).toBe("Enter 发送,Shift+Enter 换行");
    expect(screen.queryByText(/Enter 发送/)).toBeNull();
  });
});

describe("输入区的模型选择(Model Selector pattern)", () => {
  /** 两个接入点、三个模型:对话记住自己用的是哪一个。 */
  const profiles = [
    { id: "p1", label: "智谱", models: ["glm-5.3", "glm-5.4"], enabled: true },
    { id: "p2", label: "Kimi", models: ["kimi-k3"], enabled: true },
  ] as unknown as AgentProfile[];

  function renderComposer(profileId = "p1", model = "glm-5.3"): void {
    render(
      <ThreadComposer
        threadId="t1"
        busy={false}
        runningId={null}
        profileId={profileId}
        model={model}
        approvalMode="manual"
        workspaceId={null}
        used={0}
        contextWindow={1000}
      />,
    );
  }

  it("键上回显线程当前选中的模型名", () => {
    cleanup();
    useAgentStore.setState({ profiles });
    renderComposer();
    expect(screen.getByRole("button", { name: "glm-5.3" })).toBeTruthy();
  });

  it("菜单按接入点分组列出全部模型,选中即按线程落库(接入点与模型成对)", async () => {
    cleanup();
    useAgentStore.setState({ profiles });
    api.updateAgentThread.mockResolvedValue({ id: "t1" });
    api.getAgentThread.mockResolvedValue(null);
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: "glm-5.3" }));
    const option = await screen.findByRole("menuitemradio", {
      name: "kimi-k3",
    });
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(3);
    fireEvent.click(option);
    await waitFor(() =>
      expect(api.updateAgentThread).toHaveBeenCalledWith(
        expect.objectContaining({
          threadId: "t1",
          selection: { profileId: "p2", model: "kimi-k3" },
        }),
      ),
    );
    // 选完菜单就收起,不挡着输入区。
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("同名模型出现在多个接入点下时,键上带接入点名", () => {
    cleanup();
    useAgentStore.setState({
      profiles: [
        ...profiles,
        { id: "p3", label: "火山方舟", models: ["glm-5.3"], enabled: true },
      ] as unknown as AgentProfile[],
    });
    renderComposer();
    expect(screen.getByRole("button", { name: "智谱 / glm-5.3" })).toBeTruthy();
  });

  it("对话原来用的模型已被移出接入点:键上如实提示重新选择,不装作正常", () => {
    cleanup();
    useAgentStore.setState({
      profiles: [
        { id: "p1", label: "智谱", models: ["glm-5.4"], enabled: true },
      ],
    } as unknown as Parameters<typeof useAgentStore.setState>[0]);
    renderComposer();
    const button = screen.getByRole("button", { name: "选择模型" });
    expect(button.getAttribute("title")).toContain("已不可用");
  });

  it("停用的接入点不出现在候选里", async () => {
    cleanup();
    useAgentStore.setState({
      profiles: profiles.map((profile) =>
        profile.id === "p2" ? { ...profile, enabled: false } : profile,
      ),
    });
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: "glm-5.3" }));
    await screen.findByRole("menuitemradio", { name: "glm-5.4" });
    expect(screen.queryByRole("menuitemradio", { name: "kimi-k3" })).toBeNull();
  });
});

describe("发送的前置条件与输入保留", () => {
  const profiles = [
    { id: "p1", label: "智谱", models: ["glm-5.4"], enabled: true },
  ] as unknown as AgentProfile[];

  function renderComposer(): HTMLElement {
    render(
      <ThreadComposer
        threadId="t1"
        busy={false}
        runningId={null}
        profileId="p1"
        model="glm-5.3"
        approvalMode="manual"
        workspaceId={null}
        used={0}
        contextWindow={1000}
      />,
    );
    return screen.getByLabelText("向 Agent 提问");
  }

  it("对话选的模型已不在接入点里:打完字发送键也按着,并说明原因", () => {
    cleanup();
    useAgentStore.setState({ profiles });
    fireEvent.change(renderComposer(), { target: { value: "看看磁盘" } });
    const send = screen.getByLabelText("发送") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    expect(send.getAttribute("title")).toContain("重新选择模型");
  });

  it("发送被拒绝时输入留在框里;受理了才清空", async () => {
    cleanup();
    const send = vi.fn().mockResolvedValue(false);
    useAgentStore.setState({ profiles, send });
    const textarea = renderComposer();
    fireEvent.change(textarea, { target: { value: "看看磁盘" } });
    const form = textarea.closest("form") as HTMLFormElement;
    fireEvent.submit(form);
    await waitFor(() => expect(send).toHaveBeenCalledWith("看看磁盘"));
    expect((textarea as HTMLTextAreaElement).value).toBe("看看磁盘");
    send.mockResolvedValue(true);
    fireEvent.submit(form);
    await waitFor(() => expect((textarea as HTMLTextAreaElement).value).toBe(""));
  });

  it("一个可用接入点都没有:模型菜单给出「去设置添加」,不是空列表", async () => {
    cleanup();
    routerPush.mockClear();
    useAgentStore.setState({ profiles: [] });
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: "选择模型" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: /去「设置 → AI → 模型配置」添加/ }),
    );
    expect(routerPush).toHaveBeenCalledWith("/settings/ai/models");
  });
});

describe("输入区的模式切换(手动 / 自动)", () => {
  /** 档位候选照设置契约形状登记,界面不自带一份枚举。 */
  const approvalSpec: SettingSpec = {
    default: "manual",
    group: "agent",
    kind: { kind: "enum", options: ["manual", "auto"] },
    path: "agent.approvalMode",
    unit: null,
  };
  const manualTrigger = "手动";
  const autoTrigger = "自动";

  function renderComposer(approvalMode: "manual" | "auto" = "manual"): void {
    render(
      <ThreadComposer
        threadId="t1"
        busy={false}
        runningId={null}
        profileId=""
        model=""
        approvalMode={approvalMode}
        workspaceId={null}
        used={0}
        contextWindow={1000}
      />,
    );
  }

  /** 打开模式菜单并选中一档(菜单随即收起)。 */
  async function pick(trigger: string, option: RegExp): Promise<void> {
    fireEvent.click(screen.getByRole("button", { name: trigger }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: option }));
  }

  it("键上回显线程当前档位", () => {
    cleanup();
    useSettingsStore.setState({ schema: [approvalSpec] });
    renderComposer();
    expect(screen.getByRole("button", { name: manualTrigger })).toBeTruthy();
  });

  it("键上只有档位名与下拉箭头,可访问名与可见文字同口径", () => {
    cleanup();
    useSettingsStore.setState({ schema: [approvalSpec] });
    renderComposer();
    const trigger = screen.getByRole("button", {
      name: manualTrigger,
    }) as HTMLButtonElement;
    expect(trigger.textContent).toContain("手动");
    expect(trigger.querySelector("svg")).toBeTruthy();
    expect(trigger.title).toBe("手动");
  });

  it("只剩两档,每项只有档位名,不带说明", async () => {
    cleanup();
    useSettingsStore.setState({ schema: [approvalSpec] });
    renderComposer();
    fireEvent.click(screen.getByRole("button", { name: manualTrigger }));
    await screen.findByRole("menuitemradio", { name: "自动" });
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "手动",
      "自动",
    ]);
  });

  it("选「自动」先弹风险确认:勾选知情前确认键不可点,取消则什么都不改", async () => {
    cleanup();
    useSettingsStore.setState({ schema: [approvalSpec] });
    api.updateAgentThread.mockClear();
    renderComposer();
    await pick(manualTrigger, /自动/);

    const dialog = await screen.findByRole("dialog", {
      name: "开启「自动」模式?",
    });
    // 清单如实列出会放开的能力,不承诺后端没有的东西。
    expect(within(dialog).getByText("服务器操作")).toBeTruthy();
    expect(within(dialog).getByText("本机命令")).toBeTruthy();
    expect(
      within(dialog).getByText(/不限于工作区/),
    ).toBeTruthy();
    const allow = within(dialog).getByRole("button", {
      name: "允许自动执行",
    }) as HTMLButtonElement;
    expect(allow.disabled).toBe(true);

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.updateAgentThread).not.toHaveBeenCalled();
    // 键上仍是原来的档位。
    expect(screen.getByRole("button", { name: manualTrigger })).toBeTruthy();
  });

  it("勾选知情并点「允许自动执行」后,带着同意标记把对话切到自动", async () => {
    cleanup();
    useSettingsStore.setState({ schema: [approvalSpec] });
    api.updateAgentThread.mockResolvedValue({ id: "t1", approvalMode: "auto" });
    api.getAgentThread.mockResolvedValue(null);
    renderComposer();
    await pick(manualTrigger, /自动/);

    const dialog = await screen.findByRole("dialog", {
      name: "开启「自动」模式?",
    });
    fireEvent.click(
      within(dialog).getByRole("checkbox", {
        name: "我已了解风险,并对自己的数据安全负责",
      }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "允许自动执行" }));
    await waitFor(() =>
      expect(api.updateAgentThread).toHaveBeenCalledWith(
        expect.objectContaining({
          threadId: "t1",
          approvalMode: "auto",
          // 没有这个标记后端会拒绝切换(进入自动必须经用户同意)。
          acceptRisk: true,
        }),
      ),
    );
  });

  it("已是自动档:键面回显「自动」;切回手动直接落库,不再确认", async () => {
    cleanup();
    useSettingsStore.setState({ schema: [approvalSpec] });
    api.updateAgentThread.mockResolvedValue({ id: "t1", approvalMode: "manual" });
    api.getAgentThread.mockResolvedValue(null);
    renderComposer("auto");
    expect(screen.getByRole("button", { name: autoTrigger })).toBeTruthy();

    await pick(autoTrigger, /手动/);
    await waitFor(() =>
      expect(api.updateAgentThread).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: "t1", approvalMode: "manual" }),
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("对话切换(Thread Selector pattern)", () => {
  const threads = [
    { id: "t1", title: "排查 web-01", updatedAt: Date.now() - 3 * 60_000 },
    { id: "t2", title: "全量磁盘巡检", updatedAt: Date.now() - 2 * 3_600_000 },
  ] as unknown as AgentThread[];

  it("键上回显当前线程标题,不再另立一行面板大标题", () => {
    cleanup();
    render(
      <ThreadSelector
        threads={threads}
        activeThreadId="t1"
        onSelect={() => undefined}
        onOpenArchived={() => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: /排查 web-01/ })).toBeTruthy();
  });

  it("菜单列出全部对话并给相对时间,选中即切换", async () => {
    cleanup();
    const onSelect = vi.fn();
    render(
      <ThreadSelector
        threads={threads}
        activeThreadId="t1"
        onSelect={onSelect}
        onOpenArchived={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /排查 web-01/ }));
    const option = await screen.findByRole("menuitemradio", {
      name: /全量磁盘巡检/,
    });
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(2);
    // 行的次要文本是相对时间,不是绝对时间戳。
    expect(screen.getByText("3 分钟前")).toBeTruthy();
    expect(screen.getByText("2 小时前")).toBeTruthy();
    fireEvent.click(option);
    expect(onSelect).toHaveBeenCalledWith("t2");
  });

  it("行上给管理三键,点它们只做自己的事,不切换对话", async () => {
    cleanup();
    const onSelect = vi.fn();
    render(
      <ThreadSelector
        threads={threads}
        activeThreadId="t1"
        onSelect={onSelect}
        onOpenArchived={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /排查 web-01/ }));
    await screen.findByRole("menuitemradio", { name: /全量磁盘巡检/ });
    expect(
      screen.getByRole("button", { name: "置顶「全量磁盘巡检」" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "重命名「全量磁盘巡检」" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "删除「全量磁盘巡检」" }),
    ).toBeTruthy();
    api.updateAgentThread.mockResolvedValue({
      ...threads[1],
      pinnedAt: Date.now(),
    });
    api.getAgentThread.mockResolvedValue(null);
    fireEvent.click(
      screen.getByRole("button", { name: "置顶「全量磁盘巡检」" }),
    );
    await waitFor(() =>
      expect(api.updateAgentThread).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: "t2", pinned: true }),
      ),
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("置顶后菜单分「置顶 / 最近」两组,置顶的行带图钉", async () => {
    cleanup();
    const pinned = [
      { ...threads[1], pinnedAt: Date.now() - 1000 },
      threads[0],
    ] as unknown as AgentThread[];
    const { rerender } = render(
      <ThreadSelector
        threads={pinned}
        activeThreadId="t1"
        onSelect={() => undefined}
        onOpenArchived={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /排查 web-01/ }));
    await screen.findByRole("menuitemradio", { name: /全量磁盘巡检/ });
    expect(screen.getByText("置顶")).toBeTruthy();
    expect(screen.getByText("最近")).toBeTruthy();
    // 两组标签都在,单组标题「切换对话」不再出现。
    expect(screen.queryByText("切换对话")).toBeNull();
    rerender(
      <ThreadSelector
        threads={threads}
        activeThreadId="t1"
        onSelect={() => undefined}
        onOpenArchived={() => undefined}
      />,
    );
    expect(screen.getByText("切换对话")).toBeTruthy();
  });

  it("重命名走弹窗:保存按线程落库,失败保留输入并回显错误", async () => {
    cleanup();
    render(
      <ThreadSelector
        threads={threads}
        activeThreadId="t1"
        onSelect={() => undefined}
        onOpenArchived={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /排查 web-01/ }));
    await screen.findByRole("menuitemradio", { name: /全量磁盘巡检/ });
    fireEvent.click(
      screen.getByRole("button", { name: "重命名「全量磁盘巡检」" }),
    );
    const input = await screen.findByLabelText("对话名");
    expect((input as HTMLInputElement).value).toBe("全量磁盘巡检");
    fireEvent.change(input, { target: { value: "全量磁盘巡检(补)" } });
    api.updateAgentThread.mockRejectedValueOnce(new Error("后端拒了"));
    api.getAgentThread.mockResolvedValue(null);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    // 失败:弹窗保持打开、草稿保留、错误原文可见(AGENTS.md §4.1.1)。
    expect(await screen.findByText("后端拒了")).toBeTruthy();
    expect((screen.getByLabelText("对话名") as HTMLInputElement).value).toBe(
      "全量磁盘巡检(补)",
    );
    api.updateAgentThread.mockResolvedValueOnce({ ...threads[1] });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(api.updateAgentThread).toHaveBeenCalledWith(
        expect.objectContaining({ threadId: "t2", title: "全量磁盘巡检(补)" }),
      ),
    );
    await waitFor(() => expect(screen.queryByText("重命名对话")).toBeNull());
  });

  it("删除先说清连带后果,确认才落库,取消不动", async () => {
    cleanup();
    render(
      <ThreadSelector
        threads={threads}
        activeThreadId="t1"
        onSelect={() => undefined}
        onOpenArchived={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /排查 web-01/ }));
    await screen.findByRole("menuitemradio", { name: /全量磁盘巡检/ });
    fireEvent.click(
      screen.getByRole("button", { name: "删除「全量磁盘巡检」" }),
    );
    expect(
      await screen.findByText(/消息、运行记录、操作审计与记忆日志会一并删除/),
    ).toBeTruthy();
    // 删的不是当前对话时,不出现"正在查看"提示。
    expect(screen.queryByText(/正在查看的对话/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(api.deleteAgentThread).not.toHaveBeenCalled();
    // 取消后弹窗与菜单都已收起(两者都是动画结束后才卸载,要等),重新打开再删当前正在查看的对话。
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /排查 web-01/ }));
    await screen.findByRole("menuitemradio", { name: /排查 web-01/ });
    fireEvent.click(
      screen.getByRole("button", { name: "删除「排查 web-01」" }),
    );
    expect(await screen.findByText(/回到未选中状态/)).toBeTruthy();
    api.deleteAgentThread.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByRole("button", { name: "删除" }));
    await waitFor(() =>
      expect(api.deleteAgentThread).toHaveBeenCalledWith("t1"),
    );
  });
});

describe("对话抬头(台数合并成一枚键)", () => {
  const snapshot = {
    thread: { id: "t1", boundSessionId: null },
    running: [],
    runs: [],
  } as unknown as ThreadSnapshotDto;

  const targets = [
    { connId: "k1", connName: "web-01", host: "10.0.0.1", online: true },
    { connId: "k2", connName: "db-01", host: "10.0.0.2", online: false },
  ] as TargetDto[];

  it("键上只报台数,点开才见主机清单;不再单列在线会话计数徽章", async () => {
    cleanup();
    useSessionsStore.setState({ byId: {} });
    render(
      <ThreadHeader
        threadId="t1"
        snapshot={snapshot}
        targets={targets}
        scopeError={null}
      />,
    );
    const trigger = screen.getByRole("button", { name: /可操作 2 台/ });
    expect(screen.queryByText(/在线会话/)).toBeNull();
    fireEvent.click(trigger);
    expect(await screen.findByText("web-01")).toBeTruthy();
    expect(screen.getByText("10.0.0.1")).toBeTruthy();
    expect(screen.getByText("db-01")).toBeTruthy();
    expect(screen.getAllByLabelText("在线")).toHaveLength(1);
    expect(screen.getByLabelText("未连接")).toBeTruthy();
  });

  it("清单读取失败时键上如实说明,不点开一个空壳", () => {
    cleanup();
    render(
      <ThreadHeader
        threadId="t1"
        snapshot={snapshot}
        targets={[]}
        scopeError="连接树为空"
      />,
    );
    expect(screen.getByText(/服务器列表读取失败：连接树为空/)).toBeTruthy();
  });

  it("绑定会话下拉与触发键展示连接名和主机,不暴露裸 sessionId", async () => {
    cleanup();
    useSessionsStore.setState({
      byId: {
        "0c6d8d02-aaaa-bbbb": {
          sessionId: "0c6d8d02-aaaa-bbbb",
          connId: "k1",
          temporary: false,
          status: "online",
          serverInfo: null,
        },
        "0f1c9b85-cccc-dddd": {
          sessionId: "0f1c9b85-cccc-dddd",
          connId: null,
          temporary: true,
          status: "online",
          serverInfo: null,
        },
      },
    });
    const bound = {
      thread: { id: "t1", boundSessionId: "0c6d8d02-aaaa-bbbb" },
      running: [],
      runs: [],
    } as unknown as ThreadSnapshotDto;
    render(
      <ThreadHeader
        threadId="t1"
        snapshot={bound}
        targets={targets}
        scopeError={null}
      />,
    );
    const trigger = screen.getByRole("button", { name: /已绑定：web-01/ });
    expect(trigger.textContent).not.toContain("当前会话");
    expect(trigger.textContent).not.toContain("0c6d8d02");

    fireEvent.click(trigger);
    expect(await screen.findByText("10.0.0.1")).toBeTruthy();
    expect(screen.getByText("临时会话")).toBeTruthy();
    expect(screen.queryByText("0c6d8d02")).toBeNull();
    expect(screen.queryByText("0f1c9b85")).toBeNull();
  });
});
