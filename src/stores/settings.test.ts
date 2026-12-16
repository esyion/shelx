/**
 * 设置 store 的行为测试(AGENTS.md §9:测用户可见行为,不测实现细节)。
 *
 * 只 mock 路由 `api.ts`(项目既有约定),不 mock gateway。
 * 重点锁住放权类取值(自动模式)的保存形态:同意记录必须与取值同在一笔补丁里,
 * 失败时回滚并带回后端错误原文。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettings } from "@/types";

const api = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getSettingsSchema: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock("@/app/api", () => api);

import { GatewayError } from "@/gateway";
import { useSettingsStore } from "@/stores/settings";

/** 一份最小设置(只填本组用例关心的 AI 助手分组)。 */
function settings(approvalMode: "manual" | "auto", autoRiskAccepted = false) {
  return {
    agent: { approvalMode, autoRiskAccepted },
  } as unknown as AppSettings;
}

beforeEach(() => {
  vi.clearAllMocks();
  useSettingsStore.setState({
    settings: settings("manual"),
    schema: null,
  });
});

describe("按路径保存单个设置项", () => {
  it("普通取值:补丁里只有这一项", async () => {
    api.updateSettings.mockResolvedValue(settings("manual"));
    const result = await useSettingsStore
      .getState()
      .setSetting("agent.approvalMode", "manual");
    expect(result.ok).toBe(true);
    expect(api.updateSettings).toHaveBeenCalledWith({
      agent: { approvalMode: "manual" },
    });
  });

  it("放权类取值:同意记录与取值写在同一笔补丁里", async () => {
    api.updateSettings.mockResolvedValue(settings("auto", true));
    const result = await useSettingsStore
      .getState()
      .setSetting("agent.approvalMode", "auto", {
        agent: { autoRiskAccepted: true },
      });
    expect(result.ok).toBe(true);
    expect(api.updateSettings).toHaveBeenCalledWith({
      agent: { approvalMode: "auto", autoRiskAccepted: true },
    });
    expect(useSettingsStore.getState().settings?.agent.approvalMode).toBe("auto");
  });

  it("保存失败(如后端因缺少同意记录拒绝):回滚并带回错误原文", async () => {
    api.updateSettings.mockRejectedValue(
      new GatewayError(
        "AGENT_RISK_NOT_ACCEPTED",
        "开启自动模式前,需要先了解风险并同意",
      ),
    );
    const result = await useSettingsStore
      .getState()
      .setSetting("agent.approvalMode", "auto");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("开启自动模式前");
    expect(useSettingsStore.getState().settings?.agent.approvalMode).toBe("manual");
  });
});
