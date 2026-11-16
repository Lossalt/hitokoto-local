import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { HitokotoStore } from '../src/store.js';

const SAMPLE = [
  { id: 1, type: 'i', hitokoto: '山重水复疑无路，柳暗花明又一村。', from: '游山西村', from_who: '陆游' },
  { id: 2, type: 'i', hitokoto: '长风破浪会有时，直挂云帆济沧海。', from: '行路难·其一', from_who: '李白' },
  { id: 3, type: 'h', hitokoto: '有些鸟儿是关不住的。', from: '肖申克的救赎' },
  { id: 4, type: 'e', hitokoto: '山高路远，行则将至。' },
];

async function boot(items = SAMPLE) {
  const dir = mkdtempSync(join(tmpdir(), 'hitokoto-'));
  const file = join(dir, 'hitokoto.json');
  writeFileSync(file, JSON.stringify({ version: 1, items }), 'utf8');
  const store = new HitokotoStore(file);
  const server = createApp(store, { logger: { warn() {} } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    store,
    file,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function getJson(base, path) {
  const response = await fetch(`${base}${path}`);
  return { response, body: await response.json() };
}

test('默认返回完整的一言 JSON', async () => {
  const app = await boot();
  try {
    const { response, body } = await getJson(app.base, '/');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), '*');
    for (const field of ['id', 'uuid', 'hitokoto', 'type', 'from', 'from_who', 'creator', 'created_at', 'length']) {
      assert.ok(field in body, `缺少字段 ${field}`);
    }
    assert.equal(body.length, [...body.hitokoto].length);
    assert.match(body.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    await app.close();
  }
});

test('c 参数按分类过滤，支持重复参数和逗号分隔', async () => {
  const app = await boot();
  try {
    for (let i = 0; i < 12; i += 1) {
      const { body } = await getJson(app.base, '/?c=i');
      assert.equal(body.type, 'i');
    }
    const types = new Set();
    for (let i = 0; i < 20; i += 1) {
      const { body } = await getJson(app.base, '/?c=i&c=h');
      types.add(body.type);
    }
    assert.deepEqual([...types].sort(), ['h', 'i']);

    const { body: comma } = await getJson(app.base, '/api/hitokoto?c=i,h');
    assert.ok(['i', 'h'].includes(comma.type));
  } finally {
    await app.close();
  }
});

test('encode=text 只返回句子本身', async () => {
  const app = await boot();
  try {
    const response = await fetch(`${app.base}/?c=i&encode=text`);
    assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
    const text = await response.text();
    assert.ok(SAMPLE.some((item) => item.hitokoto === text));
  } finally {
    await app.close();
  }
});

test('callback 输出 JSONP', async () => {
  const app = await boot();
  try {
    const response = await fetch(`${app.base}/?callback=show`);
    assert.equal(response.headers.get('content-type'), 'application/javascript; charset=utf-8');
    const text = await response.text();
    assert.match(text, /^;show\(\{.*\}\);$/);
    assert.equal(JSON.parse(text.slice(6, -2)).type.length, 1);
  } finally {
    await app.close();
  }
});

test('select 只返回指定字段', async () => {
  const app = await boot();
  try {
    const { body } = await getJson(app.base, '/?select=hitokoto,from');
    assert.deepEqual(Object.keys(body).sort(), ['from', 'hitokoto']);
  } finally {
    await app.close();
  }
});

test('min_length / max_length 过滤长度', async () => {
  const app = await boot();
  try {
    const { body } = await getJson(app.base, '/?min_length=16');
    assert.ok(body.length >= 16);
    const { response } = await getJson(app.base, '/?max_length=1');
    assert.equal(response.status, 404);
  } finally {
    await app.close();
  }
});

test('参数或路径错误时返回明确的状态码', async () => {
  const app = await boot();
  try {
    assert.equal((await fetch(`${app.base}/?c=z`)).status, 400);
    assert.equal((await fetch(`${app.base}/?encode=xml`)).status, 400);
    assert.equal((await fetch(`${app.base}/?select=nope`)).status, 400);
    assert.equal((await fetch(`${app.base}/?encode=js`)).status, 400);
    assert.equal((await fetch(`${app.base}/nope`)).status, 404);

    const post = await fetch(`${app.base}/`, { method: 'POST' });
    assert.equal(post.status, 405);
  } finally {
    await app.close();
  }
});

test('categories 与实际条数一致', async () => {
  const app = await boot();
  try {
    const { body } = await getJson(app.base, '/categories');
    assert.equal(body.total, SAMPLE.length);
    assert.equal(body.types.reduce((sum, entry) => sum + entry.count, 0), SAMPLE.length);
    const poetry = body.types.find((entry) => entry.type === 'i');
    assert.deepEqual(poetry, { type: 'i', name: '诗词', count: 2 });
  } finally {
    await app.close();
  }
});

test('list 支持 limit 和 offset', async () => {
  const app = await boot();
  try {
    const { body } = await getJson(app.base, '/api/hitokoto/list?limit=2&offset=1');
    assert.equal(body.count, 2);
    assert.equal(body.items[0].id, 2);
  } finally {
    await app.close();
  }
});

test('句库改动后自动热加载', async () => {
  const app = await boot();
  try {
    writeFileSync(
      app.file,
      JSON.stringify({ version: 1, items: [...SAMPLE, { id: 5, type: 'l', hitokoto: '新加的一句。' }] }),
      'utf8',
    );
    const future = new Date(Date.now() + 2000);
    utimesSync(app.file, future, future);

    const { response, body } = await getJson(app.base, '/?c=l');
    assert.equal(response.status, 200);
    assert.equal(body.hitokoto, '新加的一句。');
  } finally {
    await app.close();
  }
});

test('句库写坏时继续用旧数据', async () => {
  const app = await boot();
  try {
    writeFileSync(app.file, '{ 坏掉的 JSON', 'utf8');
    const future = new Date(Date.now() + 2000);
    utimesSync(app.file, future, future);

    const { response, body } = await getJson(app.base, '/?c=i');
    assert.equal(response.status, 200);
    assert.equal(body.type, 'i');
  } finally {
    await app.close();
  }
});

test('没写 uuid 的句子在重载后 uuid 保持不变', async () => {
  const app = await boot([{ id: 1, type: 'i', hitokoto: '落霞与孤鹜齐飞。' }]);
  try {
    const first = (await getJson(app.base, '/?c=i')).body.uuid;
    const future = new Date(Date.now() + 2000);
    utimesSync(app.file, future, future);
    const second = (await getJson(app.base, '/?c=i')).body.uuid;
    assert.equal(first, second);
  } finally {
    await app.close();
  }
});

test('store 跳过坏条目并给出 warning', async () => {
  const app = await boot([...SAMPLE, { type: 'i' }, '不是对象', { id: 9, type: 'i', hitokoto: SAMPLE[0].hitokoto }]);
  try {
    assert.equal(app.store.size, SAMPLE.length);
    assert.ok(app.store.warnings.length >= 2);
  } finally {
    await app.close();
  }
});
