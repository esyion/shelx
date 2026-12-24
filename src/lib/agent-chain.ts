/**
 * 时间线推导:把有序 parts 切成界面段落,并给出每次工具调用的中文措辞。
 *
 * 纯函数(AGENTS.md §4.1:纯逻辑下沉 lib,便于单测)。规则只有一条:
 * **一个 part 一段,段的顺序就是事件到达的顺序** —— 思考、每次工具调用各占一行,
 * 想 → 做 → 又想 → 再做 就是四行,不按类别归并、不报步数、不拼摘要;
 * 用户只看过程本身。连续的回答增量由 `applyEvent` 接成同一段,这里只兜底合并
 * 相邻的回答段。
 */
import type {
  AgentPart,
  AgentToolPart,
  ChainTarget,
  TargetStatus,
} from "@/types";
import { formatToolArgs, toolActionLabel, traceLine } from "./agent-events";

/** `Trace` 认的三档状态(终态不带状态,把话说完)。 */
export type TraceStatus = "running" | "error" | "pending";

/** 一次工具调用展开后的逐台行。 */
export type ChainTargetView = {
  /** React key(连接 ID)。 */
  key: string;
  /** 中文时态措辞。 */
  title: string;
  /** 用户起的连接名。 */
  description: string;
  status?: TraceStatus;
  /** 输出摘要原文(无输出为空)。 */
  outputExcerpt?: string;
  /** 失败原因原文(成功为空)。 */
  error?: string;
};

/** 一次工具调用的显示形态。 */
export type ChainStepView = {
  /** 行上的动作名(如「执行命令」);失败/未执行把结果说在名字里。 */
  title: string;
  /** 入参压成的一行预览(没有入参为空串),行上以等宽小字显示。 */
  preview: string;
  status?: TraceStatus;
  /** 有入参、有逐台结果或有收尾摘要才值得展开。 */
  expandable: boolean;
  /** 逐台行。 */
  targets: ChainTargetView[];
  /** 后端收尾摘要原文(没有逐台进度的工具靠它说话)。 */
  summary?: string;
};

/** 时间线上的一个片段:思考、工具调用、回答各占一段,顺序即发生顺序。 */
export type AgentSegment =
  | { kind: "reasoning"; id: string; text: string }
  | { kind: "tool"; id: string; step: AgentToolPart }
  | { kind: "text"; id: string; text: string };

/** 还没到终态的主机状态(有一台在动,整步就是进行中)。 */
const IN_FLIGHT: TargetStatus[] = ["connecting", "running", "awaiting_approval"];

/**
 * 把有序 parts 切成渲染段:一个 part 一段,只有相邻的回答段合并。
 *
 * 工具调用不再并成「一段步骤」—— 想 → 做 → 再做 → 又想 的先后关系靠段序保留,
 * 界面上一行一行排开。
 *
 * @param parts 时间线片段(来自 `applyEvent`)。
 */
export function chainSegments(parts: AgentPart[]): AgentSegment[] {
  const segments: AgentSegment[] = [];
  for (const part of parts) {
    const last = segments[segments.length - 1];
    if (part.type === "tool") {
      segments.push({ kind: "tool", id: part.id, step: part });
      continue;
    }
    if (part.type === "reasoning") {
      segments.push({ kind: "reasoning", id: part.id, text: part.text });
      continue;
    }
    if (last?.kind === "text") {
      segments[segments.length - 1] = { ...last, text: last.text + part.text };
      continue;
    }
    segments.push({ kind: "text", id: part.id, text: part.text });
  }
  return segments;
}

/** 逐台状态聚合成步级状态。 */
function aggregate(statuses: TargetStatus[]): TraceStatus | undefined {
  if (statuses.some((status) => IN_FLIGHT.includes(status))) return "running";
  if (statuses.some((status) => status === "failed")) return "error";
  if (statuses.length > 0 && statuses.every((status) => status === "pending")) return "pending";
  return undefined;
}

/** 没有逐台进度的工具(列连接、记记忆)怎么说话:由收尾事件决定,不猜。 */
function hostlessView(step: AgentToolPart, action: string, preview: string): ChainStepView {
  const expandable = Boolean(preview) || Boolean(step.summary);
  if (!step.done) {
    // 调用已发出但后端还没回结论:说清在做什么,不留空白行,也不谎报完成。
    return { title: action, preview, status: "running", expandable, targets: [] };
  }
  if (!step.ok) {
    return {
      title: `${action}失败`,
      preview,
      status: "error",
      expandable,
      targets: [],
      summary: step.summary,
    };
  }
  return { title: action, preview, expandable, targets: [], summary: step.summary };
}

/**
 * 一次工具调用的措辞与逐台明细。
 *
 * 行上只说动作名与入参预览;失败、未执行把结果说在名字里,进行中交给行状态。
 * 单台/多台不再在行上拼计数 —— 展开后逐台各占一行,状态与连接名各自独立。
 * 内部枚举原值不进文案(AGENTS.md §4.1.1)。
 *
 * @param step 一次工具调用(含已上报的主机)。
 */
export function chainStepView(step: AgentToolPart): ChainStepView {
  const action = toolActionLabel(step.toolName);
  const preview = formatToolArgs(step.argsJson);
  const entries = Object.entries<ChainTarget>(step.targets);
  if (entries.length === 0) return hostlessView(step, action, preview);

  const targets: ChainTargetView[] = entries.map(([key, target]) => {
    const line = traceLine(action, target.status);
    return {
      key,
      title: line.title,
      description: target.connName,
      status: line.status,
      ...(target.outputExcerpt ? { outputExcerpt: target.outputExcerpt } : {}),
      ...(target.error ? { error: target.error } : {}),
    };
  });
  const statuses = entries.map(([, target]) => target.status);
  const ok = statuses.filter((status) => status === "ok").length;
  const blocked = statuses.filter(
    (status) => status === "denied" || status === "cancelled",
  ).length;
  const status = aggregate(statuses);

  let title = action;
  if (status === "error") title = `${action}失败`;
  else if (status === undefined && blocked > 0 && ok === 0) title = `${action}未执行`;

  return {
    title,
    preview,
    status,
    expandable: true,
    targets,
    summary: step.summary,
  };
}
