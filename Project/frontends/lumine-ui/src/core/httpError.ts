/**
 * 上游 HTTP 失败的可读化。
 *
 * 只做字符串判断：不发起请求、不写日志、不碰 React，因此可以被
 * `node --experimental-strip-types` 直接导入做离线断言（本项目不引入测试框架）。
 * 边界：把状态码 + 正文压成一行给界面看；不做重试，也不决定日志级别。
 */

/** 正文里最多保留多少字符：够看清是哪类错误，又不至于把整页 HTML 糊到消息区 */
const MAX_CHARS = 300;

/**
 * 凭证一律打码：上游把 key 回显在错误正文里时，界面与日志都不出现原文。
 * 覆盖三种常见回显形态——裸 `sk-` 前缀、`Authorization: Bearer …`、`api_key: …`（带引号或不带）。
 */
export const redactSecrets = (text: string): string =>
  text
    .replace(/sk-[A-Za-z0-9_-]{6,}/gi, "sk-***")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]{8,}/gi, "Bearer ***")
    .replace(/("api[-_]?key"\s*:\s*")[^"]{6,}(")/gi, "$1***$2")
    .replace(/('api[-_]?key'\s*:\s*')[^']{6,}(')/gi, "$1***$2")
    .replace(/(api[-_]?key\s*[:=]\s*")[^"]{6,}(")/gi, "$1***$2")
    .replace(/(api[-_]?key\s*[:=]\s*')[^']{6,}(')/gi, "$1***$2")
    .replace(/(api[-_]?key\s*[:=]\s*)(?!\*)[A-Za-z0-9._~+/-]{8,}/gi, "$1***");

const compact = (text: string): string => text.replace(/\s+/g, " ").trim();

const cut = (text: string): string => (text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text);

type Json = Record<string, unknown>;

const asRecord = (value: unknown): Json | null =>
  typeof value === "object" && value !== null ? (value as Json) : null;

const asText = (value: unknown): string => (typeof value === "string" ? value : "");

/**
 * OpenAI 兼容错误体固定是 `{"error":{"message":…,"code":…,"request_id":…}}`；
 * 也接受裸 `{"message":…}`。解析不出来（HTML 网关页、纯文本）时全返回空串，由调用方退化到原文。
 */
const readDetail = (body: string): { message: string; code: string; requestId: string } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { message: "", code: "", requestId: "" };
  }
  const root = asRecord(parsed);
  if (!root) return { message: "", code: "", requestId: "" };
  const holder = asRecord(root.error) ?? root;
  return {
    message: asText(holder.message),
    code: asText(holder.code),
    requestId: asText(holder.request_id) || asText(root.request_id),
  };
};

/**
 * 非 2xx 响应合成一句可读错误：`HTTP 429 (insufficient_quota): Rate limit … (request_id: …)`。
 * @param requestId 正文里没有 request id 时的兜底（通常取自响应头 `x-request-id`）
 */
export function describeHttpFailure(status: number, body: string, requestId = ""): string {
  const detail = readDetail(body);
  const fallback = cut(redactSecrets(compact(body)));
  const message = cut(redactSecrets(compact(detail.message))) || fallback;
  const id = (detail.requestId || requestId).trim();
  const code = redactSecrets(compact(detail.code));

  const head = `HTTP ${status}${code ? ` (${code})` : ""}`;
  if (!message) return head;
  // 正文里的 message 常常自带 request_id；再追加响应头的那个只会有两个 id，更难读
  const inline = /request_id/i.test(message) || (id !== "" && message.includes(id));
  const tail = id && !inline ? ` (request_id: ${id})` : "";
  return `${head}: ${message}${tail}`;
}
