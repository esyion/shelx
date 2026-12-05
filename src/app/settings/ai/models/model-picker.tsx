/**
 * 「模型名」字段:可搜索的下拉选择 + 手动输入,以及「获取模型列表」。
 *
 * 列表来自后端 `list_profile_models`(命中预设时用官方列表地址);
 * 拉取失败原文就地可见、可重试(AGENTS.md §6 五态齐备);没拉过列表
 * 或列表里没有时,输入框本身就是自由输入 —— 选中列表项与手填走同一条
 * 表单字段,不设两套状态。「获取模型列表」常驻输入框旁(cc-switch 同款),
 * 不藏进下拉里。
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import { ListChecks, Loader2, RefreshCw } from "lucide-react";
import type { RemoteModelDto } from "@/types";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { FieldError } from "@/components/ui/field";

/** 模型选择字段的属性。 */
export type ModelPickerProps = {
  /** 当前模型名(表单字段值)。 */
  value: string;
  /** 改模型名(输入与选中都会走到这)。 */
  onChange: (value: string) => void;
  /** 已拉到的模型列表;`null` = 还没拉过。 */
  models: RemoteModelDto[] | null;
  /** 拉取模型列表(失败时组件内展示错误)。 */
  onFetch: () => void;
  /** 拉取进行中。 */
  fetching: boolean;
  /** 拉取失败原因;`null` = 无错。 */
  error: string | null;
  /** 只禁用「获取列表」按钮(还没填密钥等前置不满足;手填不受影响)。 */
  fetchDisabled?: boolean;
  /** 行内校验错误(zod 文案)。 */
  invalid?: boolean;
};

/** 模型选择(可搜索下拉 + 手输 + 获取列表)。 */
export function ModelPicker({
  value,
  onChange,
  models,
  onFetch,
  fetching,
  error,
  fetchDisabled = false,
  invalid = false,
}: ModelPickerProps) {
  /** 输入框内容:手填与选中都汇到这一处,再同步给表单字段。 */
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);

  const items = useMemo(() => {
    const needle = text.trim().toLowerCase();
    const exact = (models ?? []).some((model) => model.id.toLowerCase() === needle);
    if (!needle || exact) return models ?? [];
    return (models ?? []).filter(
      (model) =>
        model.id.toLowerCase().includes(needle) ||
        (model.ownedBy ?? "").toLowerCase().includes(needle),
    );
  }, [models, text]);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 [&_[data-slot=input-group]]:w-full">
          <Combobox
            value={value}
            onValueChange={(next) => {
              if (typeof next === "string" && next) onChange(next);
            }}
          >
          <ComboboxInput
            aria-label="模型名"
            aria-invalid={invalid || undefined}
            placeholder="下拉选择或直接输入模型名"
            autoComplete="off"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              onChange(event.target.value);
            }}
            showClear={false}
          />
          <ComboboxContent>
            <ComboboxList>
              {items.map((model) => (
                <ComboboxItem key={model.id} value={model.id}>
                  <span className="min-w-0 flex-1 truncate">{model.id}</span>
                  {model.ownedBy && (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {model.ownedBy}
                    </span>
                  )}
                </ComboboxItem>
              ))}
              <ComboboxEmpty>
                {models === null
                  ? "点旁边的「获取模型列表」,或直接输入模型名"
                  : text.trim()
                    ? `列表里没有「${text.trim()}」,直接保存按手填处理`
                    : "端点没有返回模型"}
              </ComboboxEmpty>
            </ComboboxList>
          </ComboboxContent>
          </Combobox>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0 gap-1"
          disabled={fetching || fetchDisabled}
          onClick={onFetch}
        >
          {fetching ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : models === null ? (
            <ListChecks className="size-3.5" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          {models === null ? "获取模型列表" : "刷新"}
        </Button>
      </div>
      {models !== null && (
        <p className="text-xs text-muted-foreground">
          已拉到 {models.length} 个模型,输入可过滤;列表外的名字按手填保存。
        </p>
      )}
      {error && <FieldError>{error}</FieldError>}
    </div>
  );
}
