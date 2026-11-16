import { randomUUID, randomInt } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { codePointLength, HttpError, stableUuid, TYPE_NAMES } from './util.js';

/** 句库文件本身有问题（读不到 / JSON 坏了 / 结构不对 / 写不进去）。 */
export class DataError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DataError';
  }
}

const PERSIST_FIELDS = ['id', 'uuid', 'type', 'hitokoto', 'from', 'from_who', 'creator', 'created_at'];
const PERSIST_FIELD_SET = new Set(PERSIST_FIELDS);
const MAX_HITOKOTO_LENGTH = 500;
const MAX_SOURCE_LENGTH = 200;

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** 官方句子包里 created_at 是 Unix 秒，这里统一成 ISO；认不出来的原样保留。 */
function normalizeCreatedAt(value) {
  const raw = text(value);
  if (/^\d{9,10}$/.test(raw)) return new Date(Number(raw) * 1000).toISOString();
  return raw;
}

/**
 * 校验新增 / 编辑时传入的字段。patch 为 undefined 时直接报错，
 * base 用于 PATCH 语义：没传的字段沿用原值。
 */
export function validateItemInput(input, base = {}) {
  const hitokoto = input.hitokoto === undefined
    ? text(base.hitokoto)
    : text(input.hitokoto);
  if (!hitokoto) throw new HttpError(400, '句子不能为空');
  if (codePointLength(hitokoto) > MAX_HITOKOTO_LENGTH) {
    throw new HttpError(400, `句子最长 ${MAX_HITOKOTO_LENGTH} 字`);
  }

  const type = String(input.type ?? base.type ?? '').trim().toLowerCase() || 'e';
  if (!Object.hasOwn(TYPE_NAMES, type)) {
    throw new HttpError(400, `未知分类 "${type}"，可用：${Object.keys(TYPE_NAMES).join(', ')}`);
  }

  const from = input.from === undefined ? text(base.from) : text(input.from);
  if (codePointLength(from) > MAX_SOURCE_LENGTH) {
    throw new HttpError(400, `出处最长 ${MAX_SOURCE_LENGTH} 字`);
  }

  const rawWho = input.from_who === undefined ? base.from_who : input.from_who;
  const fromWho = rawWho === null || rawWho === undefined ? null : text(rawWho) || null;
  if (fromWho && codePointLength(fromWho) > MAX_SOURCE_LENGTH) {
    throw new HttpError(400, `作者最长 ${MAX_SOURCE_LENGTH} 字`);
  }

  return { hitokoto, type, from, from_who: fromWho };
}

/** 把句库里的原始条目整理成服务端可直接用的结构。 */
function normalizeItems(list, fallbackCreatedAt) {
  const items = [];
  const warnings = [];
  const seen = new Set();
  const usedIds = new Set();
  let nextAutoId = 1;

  list.forEach((raw, index) => {
    const where = `第 ${index + 1} 条`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      warnings.push(`${where}：不是对象，已跳过`);
      return;
    }

    const hitokoto = text(raw.hitokoto);
    if (!hitokoto) {
      warnings.push(`${where}：缺少 hitokoto，已跳过`);
      return;
    }
    if (seen.has(hitokoto)) {
      warnings.push(`${where}：与前面的句子重复，已跳过 -> ${hitokoto}`);
      return;
    }
    seen.add(hitokoto);

    let type = text(raw.type).toLowerCase();
    if (!Object.hasOwn(TYPE_NAMES, type)) {
      if (type) warnings.push(`${where}：未知分类 "${type}"，已归为 g（其他）`);
      type = 'g';
    }

    let id = Number.isInteger(raw.id) && raw.id > 0 ? raw.id : null;
    if (id === null) {
      while (usedIds.has(nextAutoId)) nextAutoId += 1;
      id = nextAutoId;
    } else if (usedIds.has(id)) {
      warnings.push(`${where}：id ${id} 重复，已自动换一个新 id`);
      while (usedIds.has(nextAutoId)) nextAutoId += 1;
      id = nextAutoId;
    }
    usedIds.add(id);
    if (id >= nextAutoId) nextAutoId = id + 1;

    const from = text(raw.from);
    const fromWho = text(raw.from_who) || null;

    const extras = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!PERSIST_FIELD_SET.has(key)) extras[key] = value;
    }

    items.push({
      id,
      uuid: text(raw.uuid) || stableUuid(`${type}\u0000${hitokoto}\u0000${from}\u0000${fromWho ?? ''}`),
      hitokoto,
      type,
      from,
      from_who: fromWho,
      creator: text(raw.creator) || 'local',
      creator_uid: Number.isInteger(raw.creator_uid) ? raw.creator_uid : 0,
      reviewer: Number.isInteger(raw.reviewer) ? raw.reviewer : 0,
      commit_from: text(raw.commit_from) || 'local',
      created_at: normalizeCreatedAt(raw.created_at) || fallbackCreatedAt,
      length: codePointLength(hitokoto),
      extras,
    });
  });

  return { items, warnings };
}

/** 写回文件时只写必要字段，同时保留手工添加的自定义字段。 */
function toPersisted(item) {
  const output = {
    id: item.id,
    uuid: item.uuid,
    type: item.type,
    hitokoto: item.hitokoto,
    from: item.from,
  };
  if (item.from_who) output.from_who = item.from_who;
  output.creator = item.creator;
  output.created_at = item.created_at;
  return { ...output, ...item.extras };
}

/** 对外输出时只暴露一言标准字段，extras 和 _raw 不外泄。 */
export function toPublicItem(item) {
  return {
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
}

/**
 * 句库存储：读文件、按 mtime 热加载、随机取句、增删改、导入导出。
 * 热加载失败时不会替换现有数据，只抛错让调用方决定要不要继续用旧数据。
 */
export class HitokotoStore {
  #file;
  #loadedAt = 0;
  #items = [];
  #byType = new Map();
  #typeCounts = new Map();
  #warnings = [];
  #document = { version: 1, items: [] };

  constructor(file) {
    this.#file = file;
    this.#load(true);
  }

  get file() {
    return this.#file;
  }

  get size() {
    return this.#items.length;
  }

  get warnings() {
    return [...this.#warnings];
  }

  /** 文件没变时返回 false，变了则重新加载并返回 true。 */
  reload() {
    return this.#load(false);
  }

  #load(force) {
    let stats;
    try {
      stats = statSync(this.#file);
    } catch (error) {
      throw new DataError(`读不到句库文件 ${this.#file}：${error.message}`);
    }
    if (!force && stats.mtimeMs === this.#loadedAt) return false;

    let content;
    try {
      content = readFileSync(this.#file, 'utf8');
    } catch (error) {
      throw new DataError(`读不到句库文件 ${this.#file}：${error.message}`);
    }

    let document;
    try {
      document = JSON.parse(stripBom(content));
    } catch (error) {
      throw new DataError(`句库 JSON 解析失败：${error.message}`);
    }

    const list = Array.isArray(document)
      ? document
      : Array.isArray(document?.items)
        ? document.items
        : null;
    if (!list) {
      throw new DataError('句库格式错误：顶层应为数组，或 { "items": [ ... ] }');
    }

    const { items, warnings } = normalizeItems(list, new Date(stats.mtimeMs).toISOString());
    this.#document = Array.isArray(document) ? { version: 1, items: [] } : document;
    this.#items = items;
    this.#warnings = warnings;
    this.#loadedAt = stats.mtimeMs;
    this.#reindex();
    return true;
  }

  #reindex() {
    const byType = new Map();
    const typeCounts = new Map();
    for (const item of this.#items) {
      if (!byType.has(item.type)) byType.set(item.type, []);
      byType.get(item.type).push(item);
      typeCounts.set(item.type, (typeCounts.get(item.type) ?? 0) + 1);
    }
    this.#byType = byType;
    this.#typeCounts = typeCounts;
  }

  #persist(items) {
    const persisted = items.map(toPersisted);
    const document = Array.isArray(this.#document)
      ? persisted
      : {
        ...this.#document,
        version: this.#document.version ?? 1,
        updated_at: new Date().toISOString(),
        items: persisted,
      };
    const temp = `${this.#file}.tmp`;
    try {
      if (existsSync(this.#file)) copyFileSync(this.#file, `${this.#file}.bak`);
      writeFileSync(temp, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
      renameSync(temp, this.#file);
    } catch (error) {
      throw new DataError(`写入句库失败：${error.message}`);
    }
    this.#document = Array.isArray(document) ? { version: 1, items: [] } : document;
    this.#items = items;
    this.#loadedAt = statSync(this.#file).mtimeMs;
    this.#reindex();
  }

  #nextId() {
    return this.#items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
  }

  #assertUnique(hitokoto, exceptId = null) {
    const conflict = this.#items.find(
      (item) => item.hitokoto === hitokoto && item.id !== exceptId,
    );
    if (conflict) throw new HttpError(409, `句库里已经有这句了（id ${conflict.id}）`);
  }

  hasType(type) {
    return this.#byType.has(type);
  }

  random({ categories = [], minLength = null, maxLength = null } = {}) {
    let pool = categories.length
      ? categories.flatMap((type) => this.#byType.get(type) ?? [])
      : this.#items;

    if (minLength !== null || maxLength !== null) {
      pool = pool.filter(
        (item) =>
          (minLength === null || item.length >= minLength)
          && (maxLength === null || item.length <= maxLength),
      );
    }

    if (pool.length === 0) return null;
    return pool[randomInt(pool.length)];
  }

  list({ categories = [], offset = 0, limit = 20, sort = 'file', search = '' } = {}) {
    let pool = categories.length
      ? categories.flatMap((type) => this.#byType.get(type) ?? [])
      : this.#items;

    const keyword = search.trim().toLowerCase();
    if (keyword) {
      pool = pool.filter(
        (item) =>
          item.hitokoto.toLowerCase().includes(keyword)
          || item.from.toLowerCase().includes(keyword)
          || (item.from_who ?? '').toLowerCase().includes(keyword),
      );
    }

    if (sort === 'id_desc' || sort === 'id_asc') {
      const direction = sort === 'id_desc' ? -1 : 1;
      pool = [...pool].sort((a, b) => (a.id - b.id) * direction);
    }

    return pool.slice(offset, offset + limit);
  }

  count({ categories = [], search = '' } = {}) {
    return this.list({ categories, search, offset: 0, limit: Number.MAX_SAFE_INTEGER }).length;
  }

  stats() {
    return {
      total: this.#items.length,
      types: Object.entries(TYPE_NAMES)
        .map(([type, name]) => ({ type, name, count: this.#typeCounts.get(type) ?? 0 }))
        .filter((entry) => entry.count > 0),
    };
  }

  getById(id) {
    return this.#items.find((item) => item.id === id) ?? null;
  }

  addItem(input) {
    const fields = validateItemInput(input);
    this.#assertUnique(fields.hitokoto);
    const item = {
      ...fields,
      id: this.#nextId(),
      uuid: randomUUID(),
      creator: 'local',
      creator_uid: 0,
      reviewer: 0,
      commit_from: 'local',
      created_at: new Date().toISOString(),
      length: codePointLength(fields.hitokoto),
      extras: {},
    };
    this.#persist([...this.#items, item]);
    return item;
  }

  updateItem(id, input) {
    const index = this.#items.findIndex((item) => item.id === id);
    if (index === -1) throw new HttpError(404, `没有 id 为 ${id} 的句子`);
    const base = this.#items[index];
    const fields = validateItemInput(input, base);
    this.#assertUnique(fields.hitokoto, id);
    const next = {
      ...base,
      ...fields,
      length: codePointLength(fields.hitokoto),
    };
    const items = [...this.#items];
    items[index] = next;
    this.#persist(items);
    return next;
  }

  deleteItem(id) {
    const index = this.#items.findIndex((item) => item.id === id);
    if (index === -1) throw new HttpError(404, `没有 id 为 ${id} 的句子`);
    const [removed] = this.#items.splice(index, 1);
    this.#persist(this.#items);
    return removed;
  }

  /**
   * mode=merge：逐条校验后追加，重复/非法条目跳过并返回原因；
   * mode=replace：先整体校验，任何一条不合法就整批拒绝，避免丢数据。
   */
  importItems(list, mode = 'merge', { creator = 'local', commit_from = 'local' } = {}) {
    if (!Array.isArray(list) || list.length === 0) {
      throw new HttpError(400, '导入内容应为非空数组');
    }
    if (mode !== 'merge' && mode !== 'replace') {
      throw new HttpError(400, 'mode 只能是 merge 或 replace');
    }

    if (mode === 'replace') {
      const next = [];
      const errors = [];
      const seen = new Set();
      list.forEach((raw, index) => {
        try {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            throw new HttpError(400, '不是对象');
          }
          const fields = validateItemInput(raw);
          if (seen.has(fields.hitokoto)) throw new HttpError(400, '句子重复');
          seen.add(fields.hitokoto);
          next.push({
            ...fields,
            id: index + 1,
            uuid: text(raw.uuid) || randomUUID(),
            creator: text(raw.creator) || creator,
            creator_uid: 0,
            reviewer: 0,
            commit_from: text(raw.commit_from) || commit_from,
            created_at: normalizeCreatedAt(raw.created_at) || new Date().toISOString(),
            length: codePointLength(fields.hitokoto),
            extras: {},
          });
        } catch (error) {
          errors.push(`第 ${index + 1} 条：${error.message}`);
        }
      });
      if (errors.length > 0) {
        throw new HttpError(400, `导入内容有 ${errors.length} 处问题，未做任何修改：${errors.slice(0, 5).join('；')}`);
      }
      this.#persist(next);
      return { mode, imported: next.length, skipped: [], total: next.length };
    }

    const existing = new Set(this.#items.map((item) => item.hitokoto));
    const skipped = [];
    const created = [];
    list.forEach((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        skipped.push({ index, reason: '不是对象' });
        return;
      }
      try {
        const fields = validateItemInput(raw);
        if (existing.has(fields.hitokoto)) {
          skipped.push({ index, reason: '句库里已有这句' });
          return;
        }
        existing.add(fields.hitokoto);
        created.push({
          ...fields,
          id: this.#nextId() + created.length,
          uuid: text(raw.uuid) || randomUUID(),
          creator: text(raw.creator) || creator,
          creator_uid: 0,
          reviewer: 0,
          commit_from: text(raw.commit_from) || commit_from,
          created_at: normalizeCreatedAt(raw.created_at) || new Date().toISOString(),
          length: codePointLength(fields.hitokoto),
          extras: {},
        });
      } catch (error) {
        skipped.push({ index, reason: error.message });
      }
    });
    if (created.length > 0) this.#persist([...this.#items, ...created]);
    return {
      mode,
      imported: created.length,
      skipped,
      total: this.#items.length,
    };
  }

  exportDocument() {
    return {
      version: this.#document.version ?? 1,
      updated_at: new Date().toISOString(),
      items: this.#items.map(toPersisted),
    };
  }

  /** 管理页列表用：一个方法同时返回分页数据和总数。 */
  query({ categories = [], search = '', sort = 'id_desc', offset = 0, limit = 20 } = {}) {
    const total = this.count({ categories, search });
    const items = this.list({ categories, search, sort, offset, limit });
    return { total, items };
  }
}
