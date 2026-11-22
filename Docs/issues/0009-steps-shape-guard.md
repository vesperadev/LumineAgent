# 0009 — `steps` 形状不合法时消息渲染直接抛错

- 来源：`Docs/issues/0007` 的 C 项（2026-11-21 第 3 轮十评审 R1 复核时发现，当轮未修）
- 分支：`doubao/daily-20261122-steps-guard`

## 现象

消息的 `steps` 字段来自两个不可信来源：mock 模式下的 `localStorage`（`openSession` 直接把存档 `Message[]` 灌进 state），
以及将来的 step 事件。类型上声明为 `Step[]`，但运行时可能是 `null`、字符串、对象，元素也可能不是对象。

- `MessageBlock.tsx:86` 用 `message.steps ?? []` 兜底：非数组（如 `"plan"`、`{…}`）不会被兜住，`.reduce` 直接抛 `steps.reduce is not a function`；
- `engine.ts:533` 的 `patchSteps` 同样写 `m.steps ?? []`，一旦该消息收到 step 事件也会抛。

结果与 0006 同型：一条坏消息把整个消息区渲染打穿，用户看到的是一片空白 + 控制台异常。

## 根因

`??` 只挡 `null`/`undefined`，不挡别的类型；类型断言（`as Message[]`）在运行时不产生任何校验。

## 改动点

1. 新增 `src/core/steps.ts`：`safeSteps(value: unknown): Step[]`（零运行时依赖，`import type` 会被剥离）
   - 非数组 → `[]`；元素非对象、缺字符串 `id` / `label` → 丢弃；
   - `status` 不合法 → 按 `pending` 渲染（与 `StepGlyph` 的 ○ 兜底同义，不丢整条）；
   - `detail` 非字符串、`durationMs` 非有限数字 → 丢掉该字段（对象型 `detail` 会让 React 抛
     "Objects are not valid as a React child"，字符串 `durationMs` 会让求和变成拼接/`NaN`）。
2. `src/ui/MessageBlock.tsx`：`const steps = safeSteps(message.steps)`，替换 `message.steps ?? []`。
3. `src/core/engine.ts` 的 `patchSteps`：`mutate(m.steps ?? [])` → `mutate(safeSteps(m.steps))`，
   保证「收到 step 事件」这条路径同样不被坏数据打断。

三处都只做「不崩 + 忽略/兜底坏数据」，不重建 steps（那是数据源的事）。

## 验收标准

- `npm run build` 零类型错误（49 modules、248ms、`index-WNziX_0v.js` 330.54 kB）。
- 离线断言（`node --experimental-strip-types` 直连导入 `steps.ts`）**10/10 passed**：
  `null`、`undefined`、字符串、裸对象、合法数组原样保留、混合脏数组只留合法项、
  守卫后 `reduce` 安全、对象型 `detail` 被丢弃、字符串型 `durationMs` 被丢弃、非法 `status` 兜底 `pending`。
- 改前对照（同一脚本内实跑）：旧写法 `message.steps ?? []` 在 `"plan"` 与裸对象两种输入下都抛
  `TypeError: reduce is not a function`，证明是真崩溃路径。
- 渲染层不易离线验证：以「守卫在十种输入下的返回值」作为替代证据，组件本身未手跑（见已知限制）。

## 状态

已实现并提交（分支 `doubao/daily-20261122-steps-guard`），十评审两轮后判定可提交。

## 非目标

- 不在 `openSession` 里重建/修复 messages 结构（那是 0006 的解析守卫范围，已做数组级 + 元素级 role/text 校验）。
- 不改 `types.ts` 的类型声明（`Step[]` 仍是契约，这里是运行时兜底）。

## 回滚

```bash
git revert <本格代码提交 sha>
```

## 已知限制

- 只保证不崩：坏条目被静默丢弃、非法 `status` 被降级成 `pending`，界面不会提示「这条消息的步骤已损坏」。
- 若后续后端真的开始下发 steps，`safeSteps` 应上移到数据边界（engine 读取处）而不是留在渲染层。
- 组件本身未手跑（需要 Tauri 桌面壳 + 手改 localStorage 存档才看得到），证据是离线断言 + 静态核对。
