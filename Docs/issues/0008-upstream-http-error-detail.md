# 0008 — 上游 HTTP 失败只剩状态码，正文与 request id 全丢

- 来源：2026-11-21 十评审 R10（可观测性）P1 第 1 项
- 分支：`doubao/daily-20261122-upstream-http-error`

## 现象

`Project/frontends/lumine-ui/src/core/engine.ts` 的 `remote()` 判断非 2xx 时直接
`throw new Error(\`HTTP ${res.status}\`)`，**没有读响应正文**。用户在界面上看到的只有一句 `HTTP 429`：

- 分不出是鉴权失败（401）、额度用尽（402/429 的不同 code）、模型不存在（404）、还是网关超时（5xx）；
- 上游在正文里回的 `request_id` 一并丢失，报障时无法对上服务商的请求记录；
- 后端 `chat.rs` 已经把正文带出来了（`ChatError::Upstream { status, message }`），前端这一层又把它扔掉。

同一类问题在 `streamBody` 通道（IPC）里不存在——那条路径的失败由 Rust 侧转成 error 事件，正文已在事件里。

## 根因

`engine.ts:627`（改前行号）：

```ts
if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
```

`res.text()` 从未被调用，状态码之外的信号被丢弃。

## 改动点

1. 新增 `src/core/httpError.ts`（零依赖纯模块，只做字符串判断）：
   - `describeHttpFailure(status, body, requestId?)`：优先取 `error.message`，退化到正文原文；
     折叠空白、按 300 字符截断；带上 `request_id`（正文里没有就用响应头 `x-request-id`）；
     正文已含 `request_id` 时不重复追加。
   - `redactSecrets(text)`：按形态打码，覆盖裸 `sk-…`、`Authorization: Bearer …`、
     `"api_key": "…"` / `'api_key': '…'` / `api_key=…`，替换为 `sk-***` / `Bearer ***` / `***`，
     防止上游把凭证回显到界面或日志。
2. `engine.ts` 的 `remote()`：
   - 非 2xx 时读一次正文并交给 `describeHttpFailure`；
   - `res.body` 为空（2xx 但无流）单独给一句「响应无正文流」，不再与状态码错误混在一起。

3. `PrefsModels.tsx` 的 `fetchVendorModels`：非 2xx 时同样走 `describeHttpFailure`，
   不再把整段 JSON（可能含回显的 key）直接铺到设置面板上。

## 验收标准

- 离线断言（`node --experimental-strip-types` 直连导入 `httpError.ts`）**14/14 passed**：
  401 取 `error.message`、正文已含 request_id 不重复、响应头 id 兜底、HTML 网关页折叠+截断、
  空正文、`sk-` 打码、`Bearer` 打码、`{"api_key": "…"}` 打码、`{'api_key': '…'}` 打码、
  `api_key=…` 打码、`code` 内 `sk-` 打码、`code` 进头部、`redactSecrets` 独立、旧行为对照。
- `npm run build` 零类型错误（48 modules、293ms、`index-DQKWJO8U.js` 330.08 kB）。
- 真失败路径只看代码：`remote()` 抛出的 Error message 会经 `send()` 的 catch → `finish("error", message)` → `MessageBlock.tsx:104` 显示，链路未改。

## 非目标

- 不做重试、不弹 toast、不改 `ChatState.error` 的会话级提示（那是 `0007-B`）。
- 不动 IPC 通道的错误路径。
- 不动后端 `chat.rs` 的 `upstream_error_message`。

## 回滚

```bash
git revert <本格代码提交 sha>
```

## 已知限制

- `res.text()` 会把整个错误正文读进内存再截断；上游返回特别大的 HTML 网关页时有一次瞬时读取。
  错误响应一般很小，暂不加流式读取上限，记在此处。
- 打码是形态匹配，没有收敛终点：单引号键名 + `=`（`'api_key'='…'`）这一形态仍未覆盖，
  评审列为建议、本轮不修（与「凭证会以任意编码出现」同类，按章程记未修项）。
- `code` 进头部前只折叠空白、未截断，上游若给出超长 code，错误行会随之变长。

## 评审记录

- 第 1 轮（十评审，只读）：0 阻断 / 4 应改 / 20 建议，判定「需修复后提交」。
  4 条应改：PrefsModels 未复用统一口径、打码只认 `sk-`、`code` 未打码、注释指向本分支不存在的后端函数。
- 第 2 轮（同一批确认）：应改全部闭合；R1 复核实跑发现 `$3` 用了不存在的捕获组
  （单引号那条只有 2 组，闭引号被吞、字面 `$3` 漏出）→ 改 `$2`，并补 `'api_key': '…'` 键名形态。
- 收口：**可以提交**，无新应改，仅 1 条建议（单引号键名 + `=` 形态）记未修。
