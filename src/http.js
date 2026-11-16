import { HttpError } from './util.js';

export { HttpError };

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE',
  'Access-Control-Allow-Headers': 'Content-Type, X-Admin-Token',
};

export const BASE_HEADERS = {
  ...CORS_HEADERS,
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

export function writeBody(res, status, headers, body) {
  res.writeHead(status, { ...BASE_HEADERS, ...headers });
  res.end(body);
}

export function sendJson(res, status, data, extraHeaders = {}) {
  const body = res.req?.method === 'HEAD' ? undefined : JSON.stringify(data);
  writeBody(res, status, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders }, body);
}

export function sendHtml(res, html) {
  writeBody(res, 200, { 'Content-Type': 'text/html; charset=utf-8' }, html);
}

export function sendError(res, error) {
  if (error instanceof HttpError) {
    sendJson(res, error.status, { error: error.message });
    return;
  }
  console.error('[hitokoto] 未处理的异常：', error);
  sendJson(res, 500, { error: '服务器内部错误' });
}

/** 读取并解析 JSON 请求体，限制大小，错误统一转成 HttpError。 */
export async function readJsonBody(req, { limit = 2 * 1024 * 1024 } = {}) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, '请求体太大');
    chunks.push(chunk);
  }
  if (size === 0) throw new HttpError(400, '请求体为空');
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, '请求体不是合法的 JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, '请求体应为 JSON 对象');
  }
  return parsed;
}
