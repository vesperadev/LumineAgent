import type { Step, StepStatus } from "./types";

const isStatus = (value: unknown): value is StepStatus =>
  value === "pending" || value === "running" || value === "done" || value === "failed";

/**
 * 运行时兜底：消息里的 `steps` 来自 localStorage 存档或 step 事件，类型声明挡不住实际数据。
 *
 * - 非数组、元素非对象、缺 `id` / `label`（渲染层拿它们做 key 与文字）→ 丢弃；
 * - `status` 不合法 → 按 `pending` 渲染（与 `StepGlyph` 的 ○ 兜底同义），比整条丢掉更接近原意；
 * - `detail` 非字符串、`durationMs` 非有限数字 → 丢该字段，避免 React child 报错与 `NaN`。
 *
 * 零运行时依赖（`import type` 会被剥离），可被 `node --experimental-strip-types` 直接导入做离线断言。
 */
export function safeSteps(value: unknown): Step[] {
  if (!Array.isArray(value)) return [];
  const steps: Step[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) continue;
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.id !== "string" || typeof candidate.label !== "string") continue;
    steps.push({
      id: candidate.id,
      label: candidate.label,
      status: isStatus(candidate.status) ? candidate.status : "pending",
      ...(typeof candidate.detail === "string" ? { detail: candidate.detail } : {}),
      ...(typeof candidate.durationMs === "number" && Number.isFinite(candidate.durationMs)
        ? { durationMs: candidate.durationMs }
        : {}),
    });
  }
  return steps;
}
