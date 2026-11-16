import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { HitokotoStore } from '../src/store.js';

const SAMPLE = [
  { id: 1, type: 'i', hitokoto: '山重水复疑无路，柳暗花明又一村。', from: '游山西村', from_who: '陆游' },
  { id: 2, type: 'h', hitokoto: '有些鸟儿是关不住的。', from: '肖申克的救赎' },
];

async function boot({ token = '', items = SAMPLE } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hitokoto-admin-'));
  const file = join(dir, 'hitokoto.json');
  writeFileSync(file, JSON.stringify({ version: 1, items }, null, 2), 'utf8');
  const store = new HitokotoStore(file);
  const server = createApp(store, { logger: { warn() {} }, adminToken: token });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    file,
    store,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function request(base, path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['X-Admin-Token'] = token;
  return fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('/admin 返回管理页', async () => {
  const app = await boot();
  try {
    const response = await fetch(`${app.base}/admin`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const html = await response.text();
    assert.match(html, /本地一言/);
    assert.match(html, /调用地址/);
  } finally {
    await app.close();
  }
});

test('meta 返回条数、分类和句库路径', async () => {
  const app = await boot();
  try {
    const meta = await (await request(app.base, '/api/admin/meta')).json();
    assert.equal(meta.total, 2);
    assert.equal(meta.dataFile, app.file);
    assert.equal(meta.tokenRequired, false);
    assert.equal(meta.categories.length, 12);
    assert.deepEqual(meta.types.map((entry) => entry.type).sort(), ['h', 'i']);
  } finally {
    await app.close();
  }
});

test('新增句子会写入文件并留下备份', async () => {
  const app = await boot();
  try {
    const response = await request(app.base, '/api/admin/items', {
      method: 'POST',
      body: { hitokoto: '人生如逆旅，我亦是行人。', type: 'i', from: '临江仙·送钱穆父', from_who: '苏轼' },
    });
    assert.equal(response.status, 201);
    const created = await response.json();
    assert.equal(created.id, 3);
    assert.equal(created.length, 12);

    assert.ok(existsSync(app.file + '.bak'));
    const list = await (await request(app.base, '/api/admin/items?sort=id_desc')).json();
    assert.equal(list.total, 3);
    assert.equal(list.items[0].hitokoto, '人生如逆旅，我亦是行人。');
  } finally {
    await app.close();
  }
});

test('重复句子、非法分类、空句子都会被拒绝', async () => {
  const app = await boot();
  try {
    const dup = await request(app.base, '/api/admin/items', {
      method: 'POST',
      body: { hitokoto: SAMPLE[0].hitokoto, type: 'i' },
    });
    assert.equal(dup.status, 409);

    const badType = await request(app.base, '/api/admin/items', {
      method: 'POST',
      body: { hitokoto: '新的句子', type: 'zz' },
    });
    assert.equal(badType.status, 400);

    const empty = await request(app.base, '/api/admin/items', {
      method: 'POST',
      body: { hitokoto: '   ', type: 'i' },
    });
    assert.equal(empty.status, 400);
    assert.equal(app.store.size, 2);
  } finally {
    await app.close();
  }
});

test('编辑句子，未传的字段保持原样', async () => {
  const app = await boot();
  try {
    const response = await request(app.base, '/api/admin/items/1', {
      method: 'PATCH',
      body: { hitokoto: '山重水复疑无路，柳暗花明又一村！' },
    });
    assert.equal(response.status, 200);
    const item = await response.json();
    assert.equal(item.type, 'i');
    assert.equal(item.from_who, '陆游');
    assert.equal(item.hitokoto.endsWith('！'), true);
  } finally {
    await app.close();
  }
});

test('编辑成已有句子会冲突，改回自己则允许', async () => {
  const app = await boot();
  try {
    const conflict = await request(app.base, '/api/admin/items/1', {
      method: 'PATCH',
      body: { hitokoto: SAMPLE[1].hitokoto },
    });
    assert.equal(conflict.status, 409);

    const same = await request(app.base, '/api/admin/items/1', {
      method: 'PATCH',
      body: { hitokoto: SAMPLE[0].hitokoto, from: '游山西村·其一' },
    });
    assert.equal(same.status, 200);
  } finally {
    await app.close();
  }
});

test('删除句子', async () => {
  const app = await boot();
  try {
    const response = await request(app.base, '/api/admin/items/2', { method: 'DELETE' });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.removed.id, 2);
    assert.equal(app.store.size, 1);

    const missing = await request(app.base, '/api/admin/items/99', { method: 'DELETE' });
    assert.equal(missing.status, 404);
  } finally {
    await app.close();
  }
});

test('导入 merge 跳过重复，导入 replace 整体覆盖', async () => {
  const app = await boot();
  try {
    const merged = await request(app.base, '/api/admin/import', {
      method: 'POST',
      body: {
        mode: 'merge',
        items: [
          { hitokoto: '新句一', type: 'e' },
          { hitokoto: '新句二', type: 'e' },
          { hitokoto: SAMPLE[0].hitokoto, type: 'i' },
          { hitokoto: '', type: 'e' },
        ],
      },
    });
    assert.equal(merged.status, 200);
    const mergeBody = await merged.json();
    assert.equal(mergeBody.imported, 2);
    assert.equal(mergeBody.skipped.length, 2);
    assert.equal(mergeBody.total, 4);

    const replaced = await request(app.base, '/api/admin/import', {
      method: 'POST',
      body: { mode: 'replace', items: [{ hitokoto: '只剩这一句。', type: 'e' }] },
    });
    assert.equal(replaced.status, 200);
    const replaceBody = await replaced.json();
    assert.equal(replaceBody.total, 1);
    assert.equal(app.store.size, 1);
  } finally {
    await app.close();
  }
});

test('replace 模式里有坏数据则整批拒绝', async () => {
  const app = await boot();
  try {
    const response = await request(app.base, '/api/admin/import', {
      method: 'POST',
      body: { mode: 'replace', items: [{ hitokoto: '合法句子' }, { hitokoto: '' }, { type: 'i' }] },
    });
    assert.equal(response.status, 400);
    assert.equal(app.store.size, 2);
  } finally {
    await app.close();
  }
});

test('导出返回附件和完整句库', async () => {
  const app = await boot();
  try {
    const response = await fetch(`${app.base}/api/admin/export`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-disposition'), /attachment; filename="hitokoto-/);
    const document = await response.json();
    assert.equal(document.items.length, 2);
    assert.equal(document.items[0].hitokoto, SAMPLE[0].hitokoto);
  } finally {
    await app.close();
  }
});

test('设置 ADMIN_TOKEN 后管理接口需要口令', async () => {
  const app = await boot({ token: 's3cret' });
  try {
    const anonymous = await request(app.base, '/api/admin/items');
    assert.equal(anonymous.status, 401);

    const viaHeader = await request(app.base, '/api/admin/items', { token: 's3cret' });
    assert.equal(viaHeader.status, 200);

    const viaQuery = await fetch(`${app.base}/api/admin/items?token=s3cret`);
    assert.equal(viaQuery.status, 200);

    const writeWithoutToken = await request(app.base, '/api/admin/items', {
      method: 'POST',
      body: { hitokoto: '偷偷写入', type: 'e' },
    });
    assert.equal(writeWithoutToken.status, 401);
    assert.equal(app.store.size, 2);

    const meta = await (await request(app.base, '/api/admin/meta', { token: 's3cret' })).json();
    assert.equal(meta.tokenRequired, true);
  } finally {
    await app.close();
  }
});

test('对外的一言接口不受管理口令影响', async () => {
  const app = await boot({ token: 's3cret' });
  try {
    const response = await fetch(`${app.base}/?c=i`);
    assert.equal(response.status, 200);
  } finally {
    await app.close();
  }
});
