import "@testing-library/jest-dom/vitest";

// jsdom 没有 ResizeObserver;react-resizable-panels(AppShell 停靠右栏)挂载时需要它。
// 空实现即可:布局断言只看树结构,不依赖真实测量。
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

if (typeof globalThis.ResizeObserver === "undefined") {
  Object.defineProperty(globalThis, "ResizeObserver", {
    value: ResizeObserverStub,
    writable: true,
    configurable: true,
  });
}

// jsdom 也没有 Element.getAnimations;shadcn 的 ScrollArea(Base UI)挂载后会等子树动画
// 结束再重算滚动条,缺了它每次挂载都抛未捕获异常。没有动画可等,返回空列表即可。
if (typeof Element.prototype.getAnimations === "undefined") {
  Object.defineProperty(Element.prototype, "getAnimations", {
    value: () => [],
    writable: true,
    configurable: true,
  });
}
