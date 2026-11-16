import { readJsonBody, sendJson } from './http.js';
import { toPublicItem } from './store.js';
import { HttpError, TYPE_NAMES } from './util.js';

function stamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

/**
 * 管理接口，全部挂在 /api/admin/ 下。
 * 返回结构给管理页用，和对外的一言接口分开。
 */
export async function handleAdmin(req, res, path, store, url, { tokenRequired = false } = {}) {
  const method = req.method ?? 'GET';

  if (path === '/api/admin/meta' && method === 'GET') {
    sendJson(res, 200, {
      ...store.stats(),
      dataFile: store.file,
      warnings: store.warnings,
      tokenRequired,
      categories: Object.entries(TYPE_NAMES).map(([type, name]) => ({ type, name })),
    });
    return;
  }

  if (path === '/api/admin/items') {
    if (method === 'GET') {
      const query = url.searchParams;
      const type = (query.get('type') ?? '').trim().toLowerCase();
      if (type && !Object.hasOwn(TYPE_NAMES, type)) {
        throw new HttpError(400, `未知分类 "${type}"`);
      }
      const sort = query.get('sort') === 'id_asc' ? 'id_asc' : 'id_desc';
      const offset = Math.max(0, Number.parseInt(query.get('offset') ?? '0', 10) || 0);
      const limitRaw = Number.parseInt(query.get('limit') ?? '20', 10) || 20;
      const limit = Math.min(200, Math.max(1, limitRaw));
      const { total, items } = store.query({
        categories: type ? [type] : [],
        search: query.get('q') ?? '',
        sort,
        offset,
        limit,
      });
      sendJson(res, 200, {
        total,
        count: items.length,
        offset,
        limit,
        items: items.map(toPublicItem),
      });
      return;
    }

    if (method === 'POST') {
      const body = await readJsonBody(req);
      const item = store.addItem(body);
      sendJson(res, 201, toPublicItem(item));
      return;
    }
  }

  const itemMatch = path.match(/^\/api\/admin\/items\/(\d+)$/);
  if (itemMatch) {
    const id = Number(itemMatch[1]);
    if (method === 'PUT' || method === 'PATCH') {
      const body = await readJsonBody(req);
      const item = store.updateItem(id, body);
      sendJson(res, 200, toPublicItem(item));
      return;
    }
    if (method === 'DELETE') {
      const item = store.deleteItem(id);
      sendJson(res, 200, { ok: true, removed: toPublicItem(item) });
      return;
    }
  }

  if (path === '/api/admin/import' && method === 'POST') {
    const body = await readJsonBody(req);
    const list = Array.isArray(body) ? body : body.items;
    if (!Array.isArray(list)) {
      throw new HttpError(400, '导入内容应为数组，或 { "items": [ ... ] }');
    }
    const result = store.importItems(list, body.mode ?? 'merge');
    sendJson(res, 200, { ...result, total: store.size });
    return;
  }

  if (path === '/api/admin/export' && method === 'GET') {
    const payload = store.exportDocument();
    sendJson(res, 200, payload, {
      'Content-Disposition': `attachment; filename="hitokoto-${stamp()}.json"`,
    });
    return;
  }

  throw new HttpError(404, '管理接口不存在');
}
