#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DataError, HitokotoStore } from './src/store.js';
import { TYPE_NAMES } from './src/util.js';

const DEFAULT_DATA_FILE = fileURLToPath(new URL('./data/hitokoto.json', import.meta.url));

const HELP = `
本地一言句库维护工具

用法：
  node cli.js add <句子> [--from 出处] [--who 作者] [--type 分类]
  node cli.js list [--type 分类] [--limit 数量] [--json]
  node cli.js remove <id>
  node cli.js check
  node cli.js stats

分类：
  a 动画   b 漫画   c 游戏   d 文学   e 原创   f 来自网络
  g 其他   h 影视   i 诗词   j 网易云  k 哲学   l 抖机灵

示例：
  node cli.js add "把日子过成句子，把句子留给日子。" --type e
  node cli.js add "人生如逆旅，我亦是行人。" --from "临江仙·送钱穆父" --who 苏轼 --type i
  node cli.js list --type i --limit 5
  node cli.js remove 37
`.trim();

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const equals = body.indexOf('=');
    if (equals >= 0) {
      flags[body.slice(0, equals)] = body.slice(equals + 1);
      continue;
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[body] = true;
      continue;
    }
    flags[body] = next;
    index += 1;
  }
  return { positional, flags };
}

function dataFile() {
  return process.env.DATA_FILE || DEFAULT_DATA_FILE;
}

function readDocument(file) {
  if (!existsSync(file)) {
    return { kind: 'object', document: { version: 1, items: [] } };
  }
  const document = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (Array.isArray(document)) return { kind: 'array', document };
  if (Array.isArray(document?.items)) return { kind: 'object', document };
  throw new DataError('句库格式错误：顶层应为数组，或 { "items": [ ... ] }');
}

function writeDocument(file, { kind, document }) {
  const output = kind === 'array'
    ? document
    : { ...document, updated_at: new Date().toISOString() };
  const temp = `${file}.tmp`;
  writeFileSync(temp, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  renameSync(temp, file);
}

function typeLabel(type) {
  return TYPE_NAMES[type] ? `${type}·${TYPE_NAMES[type]}` : type;
}

function commandAdd({ positional, flags }) {
  const hitokoto = positional.join(' ').trim();
  if (!hitokoto) throw new Error('请给出要添加的句子');
  const type = typeof flags.type === 'string' ? flags.type.trim().toLowerCase() : 'e';
  if (!Object.hasOwn(TYPE_NAMES, type)) {
    throw new Error(`未知分类 "${type}"，可用：${Object.keys(TYPE_NAMES).join(', ')}`);
  }

  const file = dataFile();
  const document = readDocument(file);
  const items = document.kind === 'array' ? document.document : document.document.items;
  if (items.some((item) => String(item?.hitokoto ?? '').trim() === hitokoto)) {
    throw new Error(`句库里已经有这句了：${hitokoto}`);
  }
  const nextId = items.reduce((max, item) => Math.max(max, Number(item?.id) || 0), 0) + 1;

  items.push({
    id: nextId,
    uuid: randomUUID(),
    type,
    hitokoto,
    from: typeof flags.from === 'string' ? flags.from.trim() : '',
    from_who: typeof flags.who === 'string' ? flags.who.trim() : null,
    creator: typeof flags.creator === 'string' ? flags.creator.trim() : 'local',
    created_at: new Date().toISOString(),
  });

  writeDocument(file, document);
  console.log(`已添加 #${nextId} [${typeLabel(type)}] ${hitokoto}`);
  console.log(`句库现在共 ${items.length} 条，正在运行的 API 会自动热加载。`);
}

function commandList({ flags }) {
  const file = dataFile();
  const store = new HitokotoStore(file);
  const type = typeof flags.type === 'string' ? flags.type.trim().toLowerCase() : '';
  const limit = Number(flags.limit ?? 20);
  if (!Number.isInteger(limit) || limit <= 0) throw new Error('--limit 需要正整数');
  const items = store.list({ categories: type ? [type] : [], limit });

  if (flags.json) {
    console.log(JSON.stringify(items, null, 2));
    return;
  }
  if (items.length === 0) {
    console.log('（没有匹配的句子）');
    return;
  }
  for (const item of items) {
    const origin = [item.from, item.from_who].filter(Boolean).join(' · ');
    console.log(
      `#${String(item.id).padStart(3, ' ')} [${typeLabel(item.type)}] ${item.hitokoto}${origin ? `  —— ${origin}` : ''}`,
    );
  }
}

function commandRemove({ positional }) {
  const id = Number(positional[0]);
  if (!Number.isInteger(id) || id <= 0) throw new Error('请给出要删除的句子 id');
  const file = dataFile();
  const document = readDocument(file);
  const items = document.kind === 'array' ? document.document : document.document.items;
  const index = items.findIndex((item) => Number(item?.id) === id);
  if (index === -1) throw new Error(`句库里没有 id 为 ${id} 的句子`);
  const [removed] = items.splice(index, 1);
  writeDocument(file, document);
  console.log(`已删除 #${id} ${removed.hitokoto ?? ''}`);
}

function commandCheck() {
  const store = new HitokotoStore(dataFile());
  console.log(`句库：${store.file}`);
  console.log(`总数：${store.size} 条`);
  for (const entry of store.stats().types) {
    console.log(`  ${typeLabel(entry.type).padEnd(8)} ${String(entry.count).padStart(4)} 条`);
  }
  if (store.warnings.length > 0) {
    console.log('');
    console.log(`发现 ${store.warnings.length} 条问题（这些条目已被跳过或修正）：`);
    for (const warning of store.warnings) console.log(`  - ${warning}`);
    process.exitCode = 1;
    return;
  }
  console.log('校验通过，没有发现问题。');
}

function commandStats() {
  const store = new HitokotoStore(dataFile());
  console.log(JSON.stringify(store.stats(), null, 2));
}

const commands = {
  add: commandAdd,
  list: commandList,
  remove: commandRemove,
  check: commandCheck,
  stats: commandStats,
  help: () => console.log(HELP),
};

const [, , name, ...rest] = process.argv;
const command = commands[name];

if (!command) {
  console.log(HELP);
  process.exitCode = name ? 1 : 0;
} else {
  try {
    command(parseArgs(rest));
  } catch (error) {
    console.error(`出错：${error.message}`);
    process.exitCode = 1;
  }
}
