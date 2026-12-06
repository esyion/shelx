/**
 * 设置 → AI → 模型(路由 `/settings/ai/models`):接入点、默认模型的管理入口。
 *
 * 一个接入点 = 一家提供商的一把密钥 + 勾选的若干模型;新对话用「默认模型」起步,
 * 对话里可以随时切换。管理界面在 `models-page.tsx`;进页时拉一次列表、
 * 默认模型与内置提供商。
 */
"use client";

import { useEffect } from "react";
import { PageHeader } from "../../page-header";
import { ModelsSettings } from "./models-page";
import { useAgentStore } from "@/stores/agent";

/** 设置 → AI → 模型页。 */
export default function ModelsSettingsPage() {
  useEffect(() => {
    void useAgentStore.getState().load();
    void useAgentStore.getState().loadProviderFamilies();
  }, []);

  return (
    <div className="flex flex-col gap-4 pb-6">
      <PageHeader
        title="模型配置"
        description="添加提供商的密钥并勾选要用的模型;新对话用默认模型,对话里可以随时切换。"
      />
      <ModelsSettings />
    </div>
  );
}
