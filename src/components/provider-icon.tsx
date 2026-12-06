/**
 * 提供商品牌图标:预设 id 命中内置内联 SVG(源文件与生成管线见
 * `src/lib/icons/providers/`)时渲染品牌矢量图标;没有矢量图标的
 * 提供商(如 byteplus / teleai)按首字母 + 品牌色色块兜底,与
 * cc-switch 的 ProviderIcon 形态一致。
 */
"use client";

import { PROVIDER_ICON_SVG } from "@/lib/icons/providers.gen";
import { cn } from "@/lib/utils";

/** 首字母兜底时按提供商着色(同一家同色;集中映射表,禁止散落硬编码)。 */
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

/** 提供商图标的属性。 */
export type ProviderIconProps = {
  /** 预设提供商 family id;空串(自定义配置)直接走首字母兜底。 */
  familyId: string;
  /** 提供商名称,兜底首字母的默认来源。 */
  label: string;
  /** 兜底字符,默认取 label 首字;自定义配置等无品牌场景可显式传入。 */
  fallback?: string;
  /** 容器边长(px);SVG 按其 62.5% 缩放,与首字母字号的视觉比例对齐。 */
  size?: number;
  /** 附加类名(如圆角、底色)。 */
  className?: string;
};

/** 提供商品牌图标(矢量优先,首字母兜底)。 */
export function ProviderIcon({
  familyId,
  label,
  fallback,
  size = 32,
  className,
}: ProviderIconProps) {
  const svg = PROVIDER_ICON_SVG[familyId];
  if (svg) {
    return (
      // SVG 内容是构建期从仓库内置源文件生成的常量(gen:icons 管线),
      // 不含任何运行时输入,内联渲染以保留品牌色并随主题反白单色图标。
      <span
        aria-hidden="true"
        className={cn(
          "flex shrink-0 items-center justify-center text-foreground",
          className,
        )}
        style={{ width: size, height: size, fontSize: size * 0.625 }}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-lg border font-semibold",
        PROVIDER_COLORS[familyId] ?? "bg-muted text-muted-foreground",
        className,
      )}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(size * 0.44, 11),
      }}
    >
      {(fallback ?? label).slice(0, 1)}
    </span>
  );
}
