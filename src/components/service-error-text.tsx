/**
 * 模型服务报错说明的分层展示。
 *
 * 后端把一次失败写成「发生了什么 + 为什么 + 怎么办」,最后一行以「原始返回:」开头,
 * 留作排查凭据(响应体摘要、请求 ID)。前面的部分按正常字号给人读;从那一行起降为
 * 等宽小字 —— 要查的时候找得到,不想看的时候不抢眼。没有这一行的说明原样展示。
 *
 * 前缀由后端下发(`enums.errorRawPrefix`,AGENTS.md §5),这里不抄一份字面量。
 */
"use client";

import { useAgentStore } from "@/stores/agent";

/** 报错说明的属性。 */
export type ServiceErrorTextProps = {
  /** 后端给出的完整说明(含换行)。 */
  text: string;
};

/** 分层展示报错说明。 */
export function ServiceErrorText({ text }: ServiceErrorTextProps) {
  const rawPrefix = useAgentStore((state) => state.enums.errorRawPrefix);
  const at = rawPrefix ? text.indexOf(rawPrefix) : -1;
  if (at < 0)
    return <span className="whitespace-pre-line break-words">{text}</span>;
  const explanation = text.slice(0, at).trimEnd();
  const raw = text.slice(at).trim();
  return (
    <span className="flex flex-col gap-1.5">
      {explanation && (
        <span className="whitespace-pre-line break-words">{explanation}</span>
      )}
      <span className="whitespace-pre-line break-all font-mono text-xs leading-relaxed opacity-75">
        {raw}
      </span>
    </span>
  );
}
