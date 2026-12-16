/**
 * 时间线推导的行为测试(AGENTS.md §9:测用户可见行为)。
 *
 * 锁三件事:一个 part 一段、顺序即发生顺序(想 → 做 → 再做 → 又想 各占一行,
 * 不按类别归并);一次工具调用的措辞只给动作名与入参预览,不报步数、不拼摘要;
 * 失败与未执行说在名字里,内部枚举原值与工具名不进文案。
 */
import { describe, expect, it } from "vitest";
import type { AgentPart, AgentToolPart, TargetStatus } from "@/types";
import { chainSegments, chainStepView } from "@/lib/agent-chain";

/** 造一步:一次工具调用 + 若干主机的进度。 */
function step(
  toolName: string,
  targets: Record<string, [string, TargetStatus]>,
  extra: { id?: string; argsJson?: string; done?: boolean; ok?: boolean; summary?: string } = {},
): AgentToolPart {
  return {
    type: "tool",
    id: extra.id ?? `c-${toolName}`,
    toolName,
    argsJson: extra.argsJson,
    done: extra.done ?? false,
    ok: extra.ok,
    summary: extra.summary,
    targets: Object.fromEntries(
      Object.entries(targets).map(([key, [connName, status]]) => [key, { connName, status }]),
    ),
  };
}

/** 造一段思考。 */
function thinking(text: string, id: string): AgentPart {
  return { type: "reasoning", id, text };
}

describe("时间线分段", () => {
  it("一个 part 一段,顺序就是发生顺序:想、做、做、又想各占一行", () => {
    const segments = chainSegments([
      thinking("先看磁盘。", "p1"),
      step("exec", { k1: ["web-01", "ok"] }, { id: "a" }),
      step("tail_log", { k1: ["web-01", "ok"] }, { id: "b" }),
      thinking("再看服务。", "p2"),
      step("exec", { k1: ["web-01", "ok"] }, { id: "c" }),
    ]);
    expect(segments.map((segment) => segment.kind)).toEqual([
      "reasoning",
      "tool",
      "tool",
      "reasoning",
      "tool",
    ]);
    const ids = segments.map((segment) =>
      segment.kind === "tool" ? segment.step.id : segment.id,
    );
    expect(ids).toEqual(["p1", "a", "b", "p2", "c"]);
  });

  it("想→做→又想 的第二次思考是独立一段,不接到第一段尾巴上", () => {
    const segments = chainSegments([
      thinking("先看磁盘。", "p1"),
      step("exec", {}),
      thinking("再看服务。", "p2"),
    ]);
    const texts = segments.map((segment) =>
      segment.kind === "tool" ? "[步]" : segment.text,
    );
    expect(texts).toEqual(["先看磁盘。", "[步]", "再看服务。"]);
  });

  it("相邻的回答段合并成一段,不拆成多条回答", () => {
    const segments = chainSegments([
      { type: "text", id: "t1", text: "磁盘满了" },
      { type: "text", id: "t2", text: ",先清日志" },
    ]);
    expect(segments).toEqual([{ kind: "text", id: "t1", text: "磁盘满了,先清日志" }]);
  });
});

describe("一次工具调用的措辞", () => {
  it("调用刚发出、后端还没开始:行上是动作名,状态进行中", () => {
    const view = chainStepView(step("exec", {}));
    expect(view.title).toBe("执行命令");
    expect(view.status).toBe("running");
    expect(view.preview).toBe("");
    expect(view.expandable).toBe(false);
  });

  it("入参压成一行预览,有入参就值得展开", () => {
    const view = chainStepView(step("exec", {}, { argsJson: '{"argv":["df","-h"]}' }));
    expect(view.preview).toBe("df -h");
    expect(view.expandable).toBe(true);
  });

  it("不针对主机的工具靠收尾事件说话,不会永远停在准备中", () => {
    const opened = chainStepView(step("list_connections", {}));
    expect(opened.title).toBe("查看服务器列表");
    expect(opened.status).toBe("running");
    const closed = chainStepView(
      step("list_connections", {}, { done: true, ok: true, summary: "共 9 台,1 台在线" }),
    );
    expect(closed.title).toBe("查看服务器列表");
    expect(closed.status).toBeUndefined();
    expect(closed.summary).toBe("共 9 台,1 台在线");
    const failed = chainStepView(step("list_connections", {}, { done: true, ok: false }));
    expect(failed.title).toBe("查看服务器列表失败");
    expect(failed.status).toBe("error");
  });

  it("单台:行上只说动作名,连接名在展开后的逐台行里", () => {
    const done = chainStepView(step("exec", { k1: ["web-01", "ok"] }));
    expect(done.title).toBe("执行命令");
    expect(done.status).toBeUndefined();
    expect(done.targets).toEqual([
      { key: "k1", title: "执行命令完成", description: "web-01", status: undefined },
    ]);
    const running = chainStepView(step("exec", { k1: ["web-01", "running"] }));
    expect(running.title).toBe("执行命令");
    expect(running.status).toBe("running");
  });

  it("多台不在行上拼计数:一台失败整步报失败,逐台行各自独立", () => {
    const mixed = chainStepView(
      step("exec", { k1: ["web-01", "ok"], k2: ["web-02", "failed"] }),
    );
    expect(mixed.title).toBe("执行命令失败");
    expect(mixed.status).toBe("error");
    expect(mixed.targets).toEqual([
      { key: "k1", title: "执行命令完成", description: "web-01", status: undefined },
      { key: "k2", title: "执行命令失败", description: "web-02", status: "error" },
    ]);
    const inFlight = chainStepView(
      step("exec", { k1: ["web-01", "ok"], k2: ["web-02", "running"] }),
    );
    expect(inFlight.title).toBe("执行命令");
    expect(inFlight.status).toBe("running");
  });

  it("被拒绝与被取消不得伪装成执行过了", () => {
    expect(chainStepView(step("write_file", { k1: ["web-01", "denied"] })).title).toBe(
      "写入文件未执行",
    );
    const partial = chainStepView(
      step("write_file", { k1: ["web-01", "ok"], k2: ["web-02", "cancelled"] }),
    );
    expect(partial.title).toBe("写入文件");
    expect(partial.status).toBeUndefined();
  });

  it("内部枚举原值与工具名不进文案", () => {
    const view = chainStepView(step("exec", { k1: ["web-01", "awaiting_approval"] }));
    const text = [view.title, view.preview, ...view.targets.map((target) => target.title)].join(
      " ",
    );
    expect(text).not.toMatch(/exec|awaiting_approval|target_state/);
    expect(view.title).toBe("执行命令");
    expect(view.status).toBe("running");
  });
});
