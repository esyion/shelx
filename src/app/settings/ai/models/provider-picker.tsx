/**
 * 「选择提供商」步骤(cc-switch 预设选择器同款形态):
 * 顶部常驻搜索 + 左侧分类导航(全部 / 模型厂商 / 第三方平台 / 云服务商 / 本地)
 * + 右侧两列卡片;「自定义」固定在最前。只列在已选 API 格式下有落点的提供商,
 * 卡片副行写它在这个格式下的版本(套餐 / 地区)。
 *
 * 提供商与端点事实来自后端(单点定义在 Rust 侧),前端只渲染与过滤。
 */
"use client";

import { useMemo, useState } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import type { ProviderFamilyDto, ProtocolKind } from "@/types";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  API_FORMAT,
  CATEGORY_LABEL,
  CUSTOM_PROVIDER,
  categoriesOf,
  familyMatches,
  versionsOf,
} from "./profile-draft";

/** 分类导航里「全部」的标识(不属于任何分类枚举值)。 */
const ALL = "all";

/** 按提供商着色(同一家同色,视觉上把官方与常见厂商认出来;集中映射表)。 */
const PROVIDER_COLORS: Record<string, string> = {
  anthropic: "bg-orange-500/15 text-orange-600 dark:text-orange-400",
  openai: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  zhipu: "bg-blue-500/15 text-blue-600 dark:text-blue-400",
  deepseek: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
  kimi: "bg-purple-500/15 text-purple-600 dark:text-purple-400",
  qwen: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  qwencloud: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  volcengine: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
  minimax: "bg-red-500/15 text-red-600 dark:text-red-400",
};

/** 选择提供商步骤的属性。 */
export type ProviderPickerProps = {
  /** 在当前格式下有落点的提供商(调用方已过滤)。 */
  families: ProviderFamilyDto[];
  /** 用户已选的 API 格式。 */
  protocol: ProtocolKind;
  /** 当前选中的提供商 ID(空串 = 还没选)。 */
  selectedFamilyId: string;
  /** 选中一张卡片;`null` = 自定义。 */
  onPick: (familyId: string | null) => void;
};

/** 去重保序。 */
function unique(values: string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}

/** 卡片副行最多直接列出几种套餐,超出的折成「等 N 种」。 */
const VERSION_PLANS_SHOWN = 2;

/**
 * 卡片副行:这个格式下有哪些版本 —— 套餐在前,地区只有一种时不写。
 * 例:「按量付费 / Coding Plan · 国内/海外」「国内 / 海外」;整串同时放进 title,悬停可看全。
 */
function versionsText(
  family: ProviderFamilyDto,
  protocol: ProtocolKind,
): string {
  const versions = versionsOf(family, protocol);
  const plans = unique(versions.map((version) => version.plan).filter(Boolean));
  const regions = unique(
    versions.map((version) => version.region).filter(Boolean),
  );
  const parts: string[] = [];
  if (plans.length > VERSION_PLANS_SHOWN) {
    parts.push(
      `${plans.slice(0, VERSION_PLANS_SHOWN).join(" / ")} 等 ${plans.length} 种`,
    );
  } else if (plans.length > 0) {
    parts.push(plans.join(" / "));
  }
  if (regions.length > 1 || parts.length === 0) {
    parts.push(regions.join("/"));
  }
  return parts.join(" · ") || "官方地址";
}

/** 选择提供商。 */
export function ProviderPicker({
  families,
  protocol,
  selectedFamilyId,
  onPick,
}: ProviderPickerProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>(ALL);

  const matched = useMemo(
    () => families.filter((family) => familyMatches(family, query)),
    [families, query],
  );
  const categories = useMemo(() => categoriesOf(families), [families]);
  const visible = matched.filter(
    (family) => category === ALL || family.category === category,
  );
  const navItems: { key: string; label: string; count: number }[] = [
    { key: ALL, label: "全部", count: matched.length },
    ...categories.map((item) => ({
      key: item,
      label: CATEGORY_LABEL[item],
      count: matched.filter((family) => family.category === item).length,
    })),
  ];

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
          placeholder="搜索名称或网址"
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

      <div className="flex min-h-0 flex-col gap-3 sm:flex-row">
        <nav
          aria-label="提供商分类"
          className="flex shrink-0 flex-wrap gap-1 sm:w-32 sm:flex-col sm:flex-nowrap"
        >
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-current={category === item.key || undefined}
              onClick={() => setCategory(item.key)}
              className={cn(
                "flex shrink-0 items-center justify-between gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-start text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:w-full",
                category === item.key &&
                  "bg-accent font-medium text-foreground",
              )}
            >
              {item.label}
              <span className="text-xs tabular-nums text-muted-foreground">
                {item.count}
              </span>
            </button>
          ))}
        </nav>

        <ScrollArea className="h-[46vh] min-h-48 flex-1 pe-2">
          <div className="grid grid-cols-2 gap-2">
            <ProviderCard
              icon={
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border bg-muted">
                  <SlidersHorizontal className="size-4 text-muted-foreground" />
                </span>
              }
              name="自定义"
              detail="手填请求地址与模型"
              selected={selectedFamilyId === CUSTOM_PROVIDER}
              onClick={() => onPick(null)}
            />
            {visible.map((family) => (
              <ProviderCard
                key={family.id}
                icon={
                  <span
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg border text-sm font-semibold",
                      PROVIDER_COLORS[family.id] ??
                        "bg-muted text-muted-foreground",
                    )}
                  >
                    {family.label.slice(0, 1)}
                  </span>
                }
                name={family.label}
                detail={versionsText(family, protocol)}
                selected={selectedFamilyId === family.id}
                onClick={() => onPick(family.id)}
              />
            ))}
          </div>
          {visible.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {query.trim()
                ? `没有匹配「${query.trim()}」的提供商,可以用自定义配置。`
                : `这个分类下没有提供 ${API_FORMAT[protocol].label} 格式的提供商。`}
            </p>
          )}
        </ScrollArea>
      </div>
    </div>
  );
}

/** 一张提供商卡片(图标 + 名称 + 版本;选中态描边)。 */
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
        <span
          className="block truncate text-xs text-muted-foreground"
          title={detail}
        >
          {detail}
        </span>
      </span>
    </button>
  );
}
