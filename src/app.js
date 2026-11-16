import http from 'node:http';
import { readFileSync } from 'node:fs';
import { handleAdmin } from './admin.js';
import {
  HttpError,
  sendError,
  sendHtml,
  sendJson,
  writeBody,
} from './http.js';
import { parseQuery } from './util.js';

const HITOKOTO_ROUTES = new Set([
  '/',
  '/hitokoto',
  '/api/hitokoto',
]);

const ADMIN_PAGE = new URL('../public/admin.html', import.meta.url);
const ADMIN_PATHS = new Set(['/admin', '/admin.html']);

function pickFields(item, select) {
  const payload = {
    id: item.id,
    uuid: item.uuid,
    hitokoto: item.hitokoto,
    type: item.type,
    from: item.from,
    from_who: item.from_who,
    creator: item.creator,
    creator_uid: item.creator_uid,
    reviewer: item.reviewer,
    commit_from: item.commit_from,
    created_at: item.created_at,
    length: item.length,
  };
  if (select.length === 0) return payload;
  return Object.fromEntries(select.map((field) => [field, payload[field]]));
}

/** 按 encode 参数输出：json / text / js(JSONP)。 */
function sendHitokoto(res, item, query, method) {
  if (query.encode === 'text') {
    writeBody(res, 200, { 'Content-Type': 'text/plain; charset=utf-8' }, item.hitokoto);
    return;
  }

  const payload = pickFields(item, query.select);

  if (query.encode === 'js') {
    const body = `;${query.callback}(${JSON.stringify(payload).replaceAll('</', '<\\/')});`;
    writeBody(res, 200, { 'Content-Type': 'application/javascript; charset=utf-8' }, body);
    return;
  }

  const body = method === 'HEAD' ? undefined : JSON.stringify(payload);
  writeBody(res, 200, { 'Content-Type': 'application/json; charset=utf-8' }, body);
}

function intParam(searchParams, name, fallback, { min, max }) {
  const raw = searchParams.get(name);
  if (raw === null) return fallback;
  if (!/^\d+$/.test(raw)) throw new HttpError(400, `${name} 必须是非负整数`);
  const value = Number(raw);
  if (value < min || value > max) {
    throw new HttpError(400, `${name} 必须在 ${min} ~ ${max} 之间`);
  }
  return value;
}

function serveAdminPage(res) {
  try {
    sendHtml(res, readFileSync(ADMIN_PAGE, 'utf8'));
  } catch (error) {
    console.error('[hitokoto] 读不到管理页：', error.message);
    sendJson(res, 500, { error: '管理页文件缺失' });
  }
}

function isAuthorized(req, url, token) {
  if (!token) return true;
  const provided = req.headers['x-admin-token']
    ?? url.searchParams.get('token')
    ?? '';
  return provided === token;
}

/**
 * 创建 HTTP 服务。每次请求都会检查句库文件是否被改动，实现热加载；
 * 新文件解析失败时继续用旧数据，只打一条日志。
 *
 * 设置 ADMIN_TOKEN 后，/api/admin/* 需要带 X-Admin-Token 请求头（或 ?token=）。
 */
export function createApp(store, { logger = console, adminToken = process.env.ADMIN_TOKEN ?? '' } = {}) {
  const refresh = () => {
    try {
      store.reload();
    } catch (error) {
      logger.warn?.(`[hitokoto] 句库重载失败，继续使用旧数据：${error.message}`);
    }
  };

  return http.createServer(async (req, res) => {
    refresh();
    try {
      const method = req.method ?? 'GET';
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
      const path = url.pathname.replace(/\/+$/, '') || '/';

      if (method === 'OPTIONS') {
        writeBody(res, 204, {}, undefined);
        return;
      }
      if (method !== 'GET' && method !== 'HEAD' && !path.startsWith('/api/admin/')) {
        writeBody(
          res,
          405,
          { Allow: 'GET, HEAD, OPTIONS', 'Content-Type': 'application/json; charset=utf-8' },
          JSON.stringify({ error: '只支持 GET 请求' }),
        );
        return;
      }

      if (path.startsWith('/api/admin/')) {
        if (!isAuthorized(req, url, adminToken)) {
          sendJson(res, 401, { error: '需要管理口令（X-Admin-Token）' });
          return;
        }
        await handleAdmin(req, res, path, store, url, { tokenRequired: Boolean(adminToken) });
        return;
      }

      if (ADMIN_PATHS.has(path)) {
        serveAdminPage(res);
        return;
      }

      if (path === '/healthz') {
        sendJson(res, 200, { ok: true, size: store.size });
        return;
      }

      if (path === '/api/hitokoto/categories' || path === '/categories') {
        sendJson(res, 200, store.stats());
        return;
      }

      if (path === '/api/hitokoto/list') {
        const query = parseQuery(url.searchParams);
        const offset = intParam(url.searchParams, 'offset', 0, { min: 0, max: 1_000_000 });
        const limit = intParam(url.searchParams, 'limit', 20, { min: 1, max: 200 });
        const items = store.list({ categories: query.categories, offset, limit });
        sendJson(res, 200, {
          total: store.size,
          count: items.length,
          items: items.map((item) => pickFields(item, query.select)),
        });
        return;
      }

      if (HITOKOTO_ROUTES.has(path)) {
        const query = parseQuery(url.searchParams);
        const item = store.random({
          categories: query.categories,
          minLength: query.minLength,
          maxLength: query.maxLength,
        });
        if (!item) {
          sendJson(res, 404, { error: '没有符合条件的句子' });
          return;
        }
        sendHitokoto(res, item, query, method);
        return;
      }

      sendJson(res, 404, { error: '接口不存在' });
    } catch (error) {
      sendError(res, error);
    }
  });
}
