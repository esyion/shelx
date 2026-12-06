/**
 * 「模型」字段:这个接入点启用哪些模型(cc-switch 同款:获取模型列表 → 勾选)。
 *
 * - 能拉列表的提供商:点「获取模型列表」后出现可勾选清单(带搜索与全选 / 清空),
 *   推荐模型预先勾好,拉不到列表时它们就是现成选项;
 * - 不提供列表接口的提供商:不摆「获取列表」的假按钮,直接给推荐模型;
 * - 列表里没有的模型可以在下方手动添加:添加后作为一行出现在清单里(带「手动添加」
 *   标记),取消勾选即可移出。
 * 拉取失败的原文就地可见、可重试(AGENTS.md §6 五态齐备)。
 */
"use client";

import { useMemo, useState } from "react";
import { ListChecks, Loader2, Plus, RefreshCw, Search } from "lucide-react";
import type { RemoteModelDto } from "@/types";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ServiceErrorText } from "@/components/service-error-text";

/** 模型字段属性。 */
export type ModelListEditorProps = {
  /** 已启用的模型(保序)。 */
  value: string[];
  /** 改启用的模型。 */
  onChange: (models: string[]) => void;
  /** 提供商的推荐模型(预选进清单,带「推荐」标记)。 */
  recommended: string[];
  /** 这家是否提供模型列表接口。 */
  canList: boolean;
  /** 已拉到的远端列表;`null` = 还没拉过。 */
  remote: RemoteModelDto[] | null;
  /** 拉取模型列表。 */
  onFetch: () => void;
  /** 拉取进行中。 */
  fetching: boolean;
  /** 拉取失败原因;`null` = 无错。 */
  fetchError: string | null;
  /** 不能拉列表的原因(如还没填密钥);`null` = 可以拉。 */
  fetchBlockedReason: string | null;
  /** 行内校验错误。 */
  invalid: string | null;
};

/** 模型清单编辑器。 */
export function ModelListEditor({
  value,
  onChange,
  recommended,
  canList,
  remote,
  onFetch,
  fetching,
  fetchError,
  fetchBlockedReason,
  invalid,
}: ModelListEditorProps) {
  const [query, setQuery] = useState("");
  const [manual, setManual] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);

  /**
   * 清单 = 推荐模型在前,其后是远端列表里其余的模型,最后是手动添加的(保序去重)。
   * 已启用但两个来源里都没有的模型一定在清单里,否则「已选 1 个」却看不到它、也取消不了。
   */
  const options = useMemo(() => {
    const seen = new Set<string>();
    const list: { id: string; recommended: boolean; manual: boolean }[] = [];
    const push = (id: string, manual: boolean) => {
      if (seen.has(id)) return;
      seen.add(id);
      list.push({ id, recommended: recommended.includes(id), manual });
    };
    for (const id of recommended) push(id, false);
    for (const id of (remote ?? []).map((model) => model.id)) push(id, false);
    for (const id of value) push(id, true);
    return list;
  }, [recommended, remote, value]);

  const needle = query.trim().toLowerCase();
  const shown = needle
    ? options.filter((item) => item.id.toLowerCase().includes(needle))
    : options;

  function toggle(model: string, checked: boolean): void {
    if (checked) {
      if (!value.includes(model)) onChange([...value, model]);
    } else {
      onChange(value.filter((item) => item !== model));
    }
  }

  function addManual(): void {
    const model = manual.trim();
    if (!model) return;
    if (value.includes(model)) {
      setManualError(`「${model}」已经在清单里`);
      return;
    }
    onChange([...value, model]);
    setManual("");
    setManualError(null);
  }

  return (
    <Field data-invalid={invalid ? true : undefined}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel htmlFor="profile-models">模型</FieldLabel>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            已选 {value.length} 个
          </span>
          {canList && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1"
              disabled={fetching || fetchBlockedReason !== null}
              title={fetchBlockedReason ?? undefined}
              onClick={onFetch}
            >
              {fetching ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : remote === null ? (
                <ListChecks className="size-3.5" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              {remote === null ? "获取模型列表" : "刷新列表"}
            </Button>
          )}
        </div>
      </div>
      <FieldDescription>
        {canList
          ? "点「获取模型列表」从提供商拉取,再勾选要在这台设备上用的模型。"
          : "这家提供商不提供模型列表接口,请从下面的模型里勾选,或手动添加。"}
      </FieldDescription>

      {fetchError && (
        <Alert variant="destructive">
          <AlertDescription>
            <ServiceErrorText text={fetchError} />
          </AlertDescription>
          <AlertAction>
            <Button type="button" size="sm" variant="outline" onClick={onFetch}>
              重试
            </Button>
          </AlertAction>
        </Alert>
      )}

      <div
        id="profile-models"
        // 提交后聚焦到这里(「至少勾选一个模型」):容器自己能被聚焦,焦点才落得到。
        tabIndex={-1}
        className="flex flex-col gap-2 rounded-lg border p-2"
      >
        {options.length > 8 && (
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索模型"
              aria-label="搜索模型"
              className="h-8 pe-2 ps-8"
            />
          </div>
        )}
        {options.length > 1 && (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() =>
                onChange([
                  ...new Set([...value, ...shown.map((item) => item.id)]),
                ])
              }
            >
              全选
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() =>
                onChange(
                  value.filter(
                    (item) => !shown.some((entry) => entry.id === item),
                  ),
                )
              }
            >
              清空
            </Button>
          </div>
        )}
        <ScrollArea className={options.length > 6 ? "max-h-56" : undefined}>
          <div className="flex flex-col gap-0.5">
            {shown.map((item) => (
              <label
                key={item.id}
                className="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1 text-sm hover:bg-accent/50"
              >
                <Checkbox
                  checked={value.includes(item.id)}
                  onCheckedChange={(checked) =>
                    toggle(item.id, Boolean(checked))
                  }
                  aria-label={item.id}
                />
                <span
                  className="min-w-0 flex-1 truncate font-mono text-xs"
                  title={item.id}
                >
                  {item.id}
                </span>
                {item.recommended ? (
                  <Badge variant="secondary" className="shrink-0">
                    推荐
                  </Badge>
                ) : (
                  item.manual && (
                    <Badge
                      variant="outline"
                      className="shrink-0 text-muted-foreground"
                    >
                      手动添加
                    </Badge>
                  )
                )}
              </label>
            ))}
            {shown.length === 0 && (
              <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                {needle
                  ? `没有匹配「${query.trim()}」的模型`
                  : canList
                    ? "点右上角「获取模型列表」,或在下方手动添加模型名"
                    : "在下方手动添加模型名"}
              </p>
            )}
          </div>
        </ScrollArea>
      </div>

      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <Input
            value={manual}
            onChange={(event) => {
              setManual(event.target.value);
              setManualError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addManual();
              }
            }}
            placeholder="列表里没有?输入模型名"
            aria-label="手动添加模型"
            aria-invalid={manualError ? true : undefined}
            className="h-8 font-mono text-xs"
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 shrink-0"
          disabled={!manual.trim()}
          onClick={addManual}
        >
          <Plus data-icon="inline-start" />
          添加
        </Button>
      </div>
      {manualError && <FieldError>{manualError}</FieldError>}
      {invalid && <FieldError>{invalid}</FieldError>}
    </Field>
  );
}
