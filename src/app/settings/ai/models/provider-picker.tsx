/**
 * 「选择提供商」步骤(cc-switch 预设选择器的同款形态):
 * 顶部常驻搜索 + 两列卡片网格,「自定义」固定第一行,其余按
 * 官方 / 国内提供商分段。卡片 = 图标块 + 名称 + 端点域名。
 *
 * 预设来自后端(端点事实单点定义在 Rust 侧),前端只渲染与过滤。
 */
"use client";

import { useMemo, useState } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import type { ProviderPresetDto } from "@/types";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { CUSTOM_PROVIDER_ID } from "./profile-draft";

/** 选择提供商步骤的属性。 */
export type ProviderPickerProps = {
  /** 内置预设(后端单点定义)。 */
  presets: ProviderPresetDto[];
  /** 当前选中的预设 ID(空 = 还没选过)。 */
  selectedPresetId: string;
  /** 选中一张卡片(含「自定义」)。 */
  onPick: (presetId: string) => void;
};

/** 卡片副行:官方预设写「官方地址」,其余取端点域名。 */
function domainOf(preset: ProviderPresetDto): string {
  const url = preset.baseUrl ?? "";
  if (!url) return "官方地址";
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** 按提供商着色(同一 provider 家族同色,视觉分组)。 */
const PROVIDER_COLORS: Record<string, string> = {
  anthropic: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
  openai: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  zhipu: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  "zhipu-responses": "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  zai: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  deepseek: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
  kimi: "bg-purple-500/15 text-purple-600 dark:text-purple-400",
  qwen: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  ark: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
  minimax: "bg-red-500/15 text-red-600 dark:text-red-400",
  xai: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400",
};

/** 官方(地址为空)与国内提供商分段。 */
function sectionOf(preset: ProviderPresetDto): "official" | "cn" {
  return preset.baseUrl === null ? "official" : "cn";
}

/** 选择提供商(第 1 步)。 */
export function ProviderPicker({
  presets,
  selectedPresetId,
  onPick,
}: ProviderPickerProps) {
  const [query, setQuery] = useState("");

  const sections = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const match = (preset: ProviderPresetDto) =>
      !needle ||
      preset.label.toLowerCase().includes(needle) ||
      (preset.baseUrl ?? "").toLowerCase().includes(needle) ||
      preset.id.toLowerCase().includes(needle);
    const hit = presets.filter(match);
    return [
      { key: "official", title: "官方", items: hit.filter((p) => sectionOf(p) === "official") },
      { key: "cn", title: "国内提供商", items: hit.filter((p) => sectionOf(p) === "cn") },
    ].filter((section) => section.items.length > 0 || !needle);
  }, [presets, query]);

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.preventDefault();
              setQuery("");
            }
          }}
          placeholder="搜索提供商或域名"
          aria-label="搜索提供商"
          className="pe-9 ps-9"
          autoFocus
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="清空搜索"
            className="absolute end-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      <div className="max-h-[46vh] min-h-0 space-y-4 overflow-y-auto pe-1">
        <div className="grid grid-cols-2 gap-2">
          <ProviderCard
            icon={
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted">
                <SlidersHorizontal className="size-4 text-muted-foreground" />
              </span>
            }
            name="自定义"
            detail="手填协议、地址与模型"
            selected={selectedPresetId === CUSTOM_PROVIDER_ID}
            onClick={() => onPick(CUSTOM_PROVIDER_ID)}
          />
        </div>
        {sections.map((section) => (
          <section key={section.key} className="flex flex-col gap-2">
            <h3 className="px-0.5 text-xs font-medium text-muted-foreground">
              {section.title}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {section.items.map((preset) => (
                <ProviderCard
                  key={preset.id}
                  icon={
                    <span
                      className={cn(
                        "flex size-8 shrink-0 items-center justify-center rounded-lg border text-sm font-semibold",
                        PROVIDER_COLORS[preset.id] ??
                          "bg-muted text-muted-foreground",
                      )}
                    >
                      {preset.label.slice(0, 1)}
                    </span>
                  }
                  name={preset.label}
                  detail={domainOf(preset)}
                  selected={selectedPresetId === preset.id}
                  onClick={() => onPick(preset.id)}
                />
              ))}
            </div>
          </section>
        ))}
        {query && sections.every((section) => section.items.length === 0) && (
          <p className="py-8 text-center text-sm text-muted-foreground">
            没有匹配「{query.trim()}」的提供商,可以用自定义配置。
          </p>
        )}
      </div>
    </div>
  );
}

/** 一张提供商卡片(图标 + 名称 + 域名;选中态描边)。 */
function ProviderCard({
  icon,
  name,
  detail,
  selected,
  onClick,
}: {
  icon: React.ReactNode;
  name: string;
  detail: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={selected || undefined}
      aria-label={name}
      className={cn(
        "flex h-[52px] min-w-0 items-center gap-3 rounded-lg border bg-background px-3 text-start transition-colors hover:bg-accent/50",
        selected ? "border-primary" : "border-border",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium" title={name}>
          {name}
        </span>
        <span className="block truncate text-xs text-muted-foreground" title={detail}>
          {detail}
        </span>
      </span>
    </button>
  );
}
