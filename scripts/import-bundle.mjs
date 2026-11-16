#!/usr/bin/env node
/**
 * 从一言官方句子包导入句子到本地句库。
 *
 * 数据源：https://sentences-bundle.hitokoto.cn/
 * 仓库：  https://github.com/hitokoto-osc/sentences-bundle
 *
 * 用法：
 *   node scripts/import-bundle.mjs                    # 在线拉取，默认每条请求间隔 1.2s
 *   node scripts/import-bundle.mjs --dry-run          # 只统计，不写入
 *   node scripts/import-bundle.mjs --dir ./bundle     # 用已经下载好的目录
 *   node scripts/import-bundle.mjs --delay 2000       # 放慢请求
 *   node scripts/import-bundle.mjs --limit 100        # 只导入前 100 条（调试用）
 *
 * 说明：句子包里的 created_at 是 Unix 秒，导入时会转成 ISO 时间；
 * 已存在的句子按正文去重，不会覆盖你手改过的内容。
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HitokotoStore } from '../src/store.js';

const DEFAULT_BASE = 'https://sentences-bundle.hitokoto.cn';
const DEFAULT_DATA = fileURLToPath(new URL('../data/hitokoto.json', import.meta.url));
const KEYS = 'abcdefghijkl'.split('');
const USER_AGENT = 'hitokoto-local/0.1 (personal sentence library import)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv) {
  const options = { base: DEFAULT_BASE, delay: 1200, limit: Infinity, dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = argv[index + 1];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--dir') { options.dir = value; index += 1; }
    else if (arg === '--base') { options.base = value.replace(/\/+$/, ''); index += 1; }
    else if (arg === '--data') { options.data = value; index += 1; }
    else if (arg === '--delay') { options.delay = Number(value); index += 1; }
    else if (arg === '--limit') { options.limit = Number(value); index += 1; }
    else if (arg === '--help' || arg === '-h') { options.help = true; }
    else throw new Error(`不认识的参数：${arg}`);
  }
  if (!Number.isFinite(options.delay) || options.delay < 300) {
    throw new Error('--delay 至少 300ms，别把人家服务器打爆');
  }
  if (options.limit !== Infinity && (!Number.isInteger(options.limit) || options.limit <= 0)) {
    throw new Error('--limit 需要正整数');
  }
  return options;
}

function dataFile(options) {
  const file = options.data || process.env.DATA_FILE || DEFAULT_DATA;
  if (!existsSync(file)) throw new Error(`句库文件不存在：${file}`);
  return file;
}

async function fetchJson(url, attempt = 1) {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    if (attempt >= 3) throw new Error(`拉取失败 ${url}：${error.message}`);
    const wait = 1500 * attempt;
    console.warn(`  请求失败（${error.message}），${wait}ms 后重试 ${attempt}/3`);
    await sleep(wait);
    return fetchJson(url, attempt + 1);
  }
}

async function loadFromDir(dir) {
  const groups = [];
  for (const key of KEYS) {
    const file = join(dir, `${key}.json`);
    if (!existsSync(file)) {
      console.warn(`  跳过 ${key}：找不到 ${file}`);
      continue;
    }
    groups.push([key, JSON.parse(await readFile(file, 'utf8'))]);
  }
  return groups;
}

async function loadFromRemote(base, delay) {
  const groups = [];
  for (const key of KEYS) {
    const url = `${base}/sentences/${key}.json`;
    groups.push([key, await fetchJson(url)]);
    console.log(`  已拉取 ${key}.json（${groups.at(-1)[1].length} 条）`);
    if (key !== KEYS.at(-1)) await sleep(delay);
  }
  return groups;
}

function collect(groups, limit) {
  const seen = new Set();
  const items = [];
  const stats = { perType: {}, duplicates: 0, invalid: 0 };

  for (const [key, list] of groups) {
    if (!Array.isArray(list)) throw new Error(`${key}.json 不是数组，句子包格式可能变了`);
    for (const raw of list) {
      const hitokoto = typeof raw?.hitokoto === 'string' ? raw.hitokoto.trim() : '';
      if (!hitokoto) { stats.invalid += 1; continue; }
      if (seen.has(hitokoto)) { stats.duplicates += 1; continue; }
      seen.add(hitokoto);
      items.push({ ...raw, hitokoto, type: typeof raw.type === 'string' ? raw.type : key });
      stats.perType[raw.type || key] = (stats.perType[raw.type || key] ?? 0) + 1;
      if (items.length >= limit) return { items, stats };
    }
  }
  return { items, stats };
}

function summarizeSkipped(skipped) {
  const reasons = new Map();
  for (const entry of skipped) reasons.set(entry.reason, (reasons.get(entry.reason) ?? 0) + 1);
  return [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('用法：node scripts/import-bundle.mjs [--dir 目录] [--base 地址] [--data 句库] [--delay 毫秒] [--limit 条数] [--dry-run]');
    return;
  }

  const file = dataFile(options);
  console.log(`数据源：${options.dir ? options.dir : options.base}`);
  console.log(`句库：  ${file}`);

  const groups = options.dir
    ? await loadFromDir(options.dir)
    : await loadFromRemote(options.base, options.delay);

  const { items, stats } = collect(groups, options.limit);
  const perType = Object.entries(stats.perType)
    .map(([type, count]) => `${type} ${count}`)
    .join(' · ');
  console.log('');
  console.log(`解析完成：${items.length} 条待导入（分类：${perType}）`);
  console.log(`句子包内重复 ${stats.duplicates} 条，空句子 ${stats.invalid} 条`);

  if (options.dryRun) {
    console.log('dry-run，未写入句库。');
    return;
  }

  const store = new HitokotoStore(file);
  const before = store.size;
  const result = store.importItems(items, 'merge', {
    creator: 'sentences-bundle',
    commit_from: 'bundle',
  });
  const after = store.size;

  console.log('');
  console.log(`导入完成：新增 ${after - before} 条，句库共 ${after} 条`);
  if (result.skipped.length > 0) {
    console.log(`跳过 ${result.skipped.length} 条：`);
    for (const [reason, count] of summarizeSkipped(result.skipped)) {
      console.log(`  - ${reason} × ${count}`);
    }
  }
  console.log('旧句库已备份为 data/hitokoto.json.bak，管理页刷新即可看到。');
}

main().catch((error) => {
  console.error(`导入失败：${error.message}`);
  process.exit(1);
});
