/**
 * 全项目共享的动效参数(基于 `motion`)。
 *
 * 定位为桌面工具级微交互:快进稳停、无夸张回弹,避免各处手写魔法数字;
 * 根布局通过 `<MotionConfig reducedMotion="user">` 统一尊重系统减弱动态效果偏好。
 */

/** 克制的 decelerate 缓动曲线(接近 Apple 界面收尾手感)。 */
export const EASE_OUT_APPLE = [0.22, 1, 0.36, 1] as const;

/** 指示器滑块弹簧:快响应、高阻尼、无回弹。 */
export const SPRING_INDICATOR = {
  type: "spring",
  stiffness: 520,
  damping: 38,
  mass: 0.8,
} as const;

/** 轻入场过渡(对话轮次、空态落位)。 */
export const TRANSITION_ENTER = {
  duration: 0.2,
  ease: EASE_OUT_APPLE,
} as const;

/** 图标与微状态切换过渡(发送 / 停止切换等)。 */
export const TRANSITION_SWAP = {
  duration: 0.14,
  ease: EASE_OUT_APPLE,
} as const;
