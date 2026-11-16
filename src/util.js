import { createHash, randomInt } from 'node:crypto';

/** 一言分类，与公共 API（v1.hitokoto.cn）保持一致。 */
export const TYPE_NAMES = Object.freeze({
  a: '动画',
  b: '漫画',
  c: '游戏',
  d: '文学',
  e: '原创',
  f: '来自网络',
  g: '其他',
  h: '影视',
  i: '诗词',
  j: '网易云',
  k: '哲学',
  l: '抖机灵',
});

/** 返回给调用方的字段全名，`select=` 只允许这里面挑。 */
export const RESPONSE_FIELDS = Object.freeze([
  'id',
  'uuid',
  'hitokoto',
  'type',
  'from',
  'from_who',
  'creator',
  'creator_uid',
  'reviewer',
  'commit_from',
  'created_at',
  'length',
]);

const ENCODINGS = new Set(['json', 'text', 'js']);

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/** 由内容派生稳定的 uuid：句库不写 uuid 也能保持同一条句子 id 不变。 */
export function stableUuid(seed) {
  const hash = createHash('sha1').update(seed, 'utf8').digest('hex');
  const variant = ((Number.parseInt(hash[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `5${hash.slice(13, 16)}`,
    `${variant}${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
}

export function codePointLength(text) {
  return [...text].length;
}

export function pickRandom(list) {
  return list[randomInt(list.length)];
}

function parseInteger(value, name) {
  if (!/^\d+$/.test(value)) {
    throw new HttpError(400, `${name} 必须是非负整数`);
  }
  return Number(value);
}

/**
 * 解析公共 API 支持的查询参数。
 * c 既支持重复参数（?c=d&c=h），也支持逗号分隔（?c=d,h）。
 */
export function parseQuery(searchParams) {
  const charset = (searchParams.get('charset') ?? 'utf-8').trim().toLowerCase();
  if (charset !== 'utf-8' && charset !== 'utf8') {
    throw new HttpError(400, `不支持的 charset：${charset}，只支持 utf-8`);
  }

  const categories = [
    ...new Set(
      searchParams
        .getAll('c')
        .flatMap((value) => value.split(/[,|]/))
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
  for (const category of categories) {
    if (!Object.hasOwn(TYPE_NAMES, category)) {
      throw new HttpError(
        400,
        `未知分类 "${category}"，可用分类：${Object.keys(TYPE_NAMES).join(', ')}`,
      );
    }
  }

  const callback = (searchParams.get('callback') ?? '').trim();
  const encode = (searchParams.get('encode') ?? '').trim().toLowerCase()
    || (callback ? 'js' : 'json');
  if (!ENCODINGS.has(encode)) {
    throw new HttpError(400, `不支持的 encode：${encode}，可用：json, text, js`);
  }
  if (encode === 'js') {
    if (!callback) throw new HttpError(400, 'encode=js 需要同时提供 callback 参数');
    if (!/^[A-Za-z_$][\w$.]*$/.test(callback)) {
      throw new HttpError(400, 'callback 只能是合法的 JS 函数名');
    }
  }

  const select = (searchParams.get('select') ?? '')
    .split(',')
    .map((field) => field.trim())
    .filter(Boolean);
  for (const field of select) {
    if (!RESPONSE_FIELDS.includes(field)) {
      throw new HttpError(400, `select 不支持的字段 "${field}"，可用：${RESPONSE_FIELDS.join(', ')}`);
    }
  }

  const minLengthRaw = searchParams.get('min_length');
  const maxLengthRaw = searchParams.get('max_length');
  const minLength = minLengthRaw === null ? null : parseInteger(minLengthRaw, 'min_length');
  const maxLength = maxLengthRaw === null ? null : parseInteger(maxLengthRaw, 'max_length');
  if (minLength !== null && maxLength !== null && minLength > maxLength) {
    throw new HttpError(400, 'min_length 不能大于 max_length');
  }

  return {
    categories,
    encode,
    callback,
    select: [...new Set(select)],
    minLength,
    maxLength,
    charset,
  };
}
