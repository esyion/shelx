/**
 * 设置项控件里放权类取值的风险确认(AGENTS.md §9:测用户可见行为)。
 *
 * 「操作批准方式」选「自动」= 以后每个新对话都不再询问:
 * - 先弹风险确认,勾选知情前确认键不可点;取消则不保存,下拉停在原来的值;
 * - 同意后把档位与同意记录写在同一笔保存里(后端对没有同意记录的「自动」直接拒绝);
 * - 切回「手动」是收回权限,直接保存。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SettingSpec } from "@/types";
import { SettingControl } from "./setting-control";
import { SETTING_COPY } from "./settings-copy";

/** 照后端契约形状登记「操作批准方式」;文案表里登记了「自动」需要先同意。 */
const approvalSpec: SettingSpec = {
  default: "manual",
  group: "agent",
  kind: { kind: "enum", options: ["manual", "auto"] },
  path: "agent.approvalMode",
  unit: null,
};

const saved = { ok: true, error: null, violations: null } as const;

/** 渲染「操作批准方式」这一项,返回保存桩。 */
function renderControl(current: "manual" | "auto") {
  const onSave = vi.fn(async () => saved);
  render(
    <SettingControl
      spec={approvalSpec}
      copy={SETTING_COPY["agent.approvalMode"]!}
      value={current}
      onSave={onSave}
    />,
  );
  return onSave;
}

/** 下拉(标签与控件真正关联,可按中文名找到)。 */
function select() {
  return screen.getByRole("combobox", {
    name: "操作批准方式",
  }) as HTMLSelectElement;
}

/** 选中一档(改值即提交,与设置页「修改即时保存」一致)。 */
function choose(option: "manual" | "auto") {
  fireEvent.change(select(), { target: { value: option } });
}

afterEach(() => {
  cleanup();
});

describe("操作批准方式:选「自动」要先知情同意", () => {
  it("下拉里只有手动与自动两项,都用人话", () => {
    renderControl("manual");
    const labels = [...select().options].map((option) => option.text);
    expect(labels).toEqual(["手动", "自动"]);
  });

  it("选「自动」先弹风险确认:勾选知情前确认键不可点", async () => {
    renderControl("manual");
    choose("auto");

    const dialog = await screen.findByRole("dialog", {
      name: "开启「自动」模式?",
    });
    expect(
      (
        within(dialog).getByRole("button", {
          name: "允许自动执行",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("取消则不保存,下拉停在原来的值", async () => {
    const onSave = renderControl("manual");
    choose("auto");
    const dialog = await screen.findByRole("dialog", {
      name: "开启「自动」模式?",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onSave).not.toHaveBeenCalled();
    expect(select().value).toBe("manual");
  });

  it("勾选知情并允许后,档位与同意记录写在同一笔保存里", async () => {
    const onSave = renderControl("manual");
    choose("auto");
    const dialog = await screen.findByRole("dialog", {
      name: "开启「自动」模式?",
    });

    fireEvent.click(
      within(dialog).getByRole("checkbox", {
        name: "我已了解风险,并对自己的数据安全负责",
      }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "允许自动执行" }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith("agent.approvalMode", "auto", {
        agent: { autoRiskAccepted: true },
      }),
    );
  });

  it("切回「手动」是收回权限:直接保存,不弹确认", async () => {
    const onSave = renderControl("auto");
    choose("manual");

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith("agent.approvalMode", "manual", undefined);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
