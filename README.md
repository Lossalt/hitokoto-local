# hitokoto-local

本地维护的一言：**网页管理后台 + 一言 API**，句子存在一个 JSON 文件里，改完即生效（热加载），接口返回格式兼容公共一言 `v1.hitokoto.cn`，博客/主题里原来调用公共 API 的地方换个地址就能用。

![管理页](docs/admin.png)

- 打开 `/admin` 就能增删改查、搜索筛选、导入导出，页面上直接显示调用地址
- 零依赖，Node.js 18+，`node server.js` 直接跑
- 句库改动按文件 mtime 自动热加载，写坏的 JSON 不会顶掉正在用的旧数据
- 保存前自动备份为 `data/hitokoto.json.bak`
- 支持 `c` 分类、`encode=text`、JSONP、`select`、`min_length`/`max_length`
- 附带官方句子库导入脚本，自带限速，可以一次灌满 1 万多条
- 自带 `docker-compose.yml`，`docker compose up -d --build` 一条命令拉起，句库挂载在 `./data`
- 25 项自动化测试，`npm test` 全绿

## 快速开始

```bash
cd hitokoto-local
npm start            # 默认 0.0.0.0:8787
# 或改端口：PORT=8080 npm start
```

| 地址 | 用途 |
| --- | --- |
| http://127.0.0.1:8787/admin | 管理后台 |
| http://127.0.0.1:8787/ | 一言 API |

## Docker / Compose 一键启动

镜像基于 `node:22-alpine`，项目零依赖，构建很快；句库通过 `./data` 挂载进容器，容器重建不丢，宿主机改了也会热加载。

```bash
cd hitokoto-local
cp .env.example .env        # 可选：改端口、PUID/PGID、管理口令
docker compose up -d --build
```

起来之后管理页还是 `http://<主机>:8787/admin`，接口还是 `http://<主机>:8787/`。

- **换端口**：`.env` 里改 `HITOKOTO_PORT=8080`，再 `docker compose up -d`
- **让宿主机直接编辑句库**：`.env` 里把 `PUID` / `PGID` 改成 `id -u` / `id -g` 的输出；容器启动时会按这个属主整理 `data/`。不匹配也能跑，只是生成的文件可能要用 `sudo` 才能改
- **管理口令**：`.env` 里设 `ADMIN_TOKEN=...`；留空表示不设防，别把端口直接暴露到公网
- **首次启动**：`./data` 是空目录时会从镜像内置句库复制一份，不会因为缺文件启动失败
- **升级 / 停止 / 日志**：`git pull && docker compose up -d --build`、`docker compose down`、`docker compose logs -f`
- 改完 compose 可以先 `docker compose config` 看渲染结果

> `docker compose` 需要当前用户在 `docker` 组里，或者命令前加 `sudo`。

## 管理页

打开 `/admin` 可以：

- 看句库总量、各分类条数，点分类标签直接筛选
- 搜索句子 / 出处 / 作者，分页浏览
- 新增、编辑、删除句子（句子、分类、出处、作者）
- 导入 JSON（选文件或粘贴，合并模式跳过重复，覆盖模式先确认）
- 导出整库 JSON 备份
- 页面顶部显示句库文件路径，右上角「刷新」重新读取
- 复制调用地址，「试一下」按钮直接取一句预览

保存时会先把旧文件复制成 `data/hitokoto.json.bak`，再原子替换，写坏了还能从备份恢复。

### 管理口令（可选）

默认没有密码，适合本机/内网使用。要暴露到别的机器上时加个口令：

```bash
ADMIN_TOKEN=你的口令 npm start
```

之后管理页会要求输入一次口令（存在浏览器 localStorage），管理接口也可以直接带请求头 `X-Admin-Token: 你的口令`（或 `?token=`）。对外的一言接口不受影响。

## 接口

| 路径 | 说明 |
| --- | --- |
| `GET /`、`/hitokoto`、`/api/hitokoto` | 随机一句 |
| `GET /api/hitokoto/list?limit=20&offset=0` | 按顺序列出句子（`limit` 最大 200） |
| `GET /categories`、`/api/hitokoto/categories` | 分类与条数统计 |
| `GET /healthz` | 健康检查，返回 `{"ok":true,"size":36}` |

只接受 GET/HEAD，CORS 全开，`Cache-Control: no-store`。

### 查询参数

| 参数 | 说明 |
| --- | --- |
| `c` | 分类，可重复（`?c=d&c=h`）或逗号分隔（`?c=d,h`）；不传则全部分类 |
| `encode` | `json`（默认）、`text`（只返回句子）、`js`（JSONP，需配合 `callback`） |
| `callback` | JSONP 回调函数名 |
| `select` | 只返回指定字段，逗号分隔，如 `select=hitokoto,from,type` |
| `charset` | 只支持 `utf-8`，其他值返回 400 |
| `min_length` / `max_length` | 按字数（Unicode 码点）筛选 |

### 返回示例

```json
{
  "id": 1,
  "uuid": "b1f4b1a8-7c2b-5c8e-9b1e-3b6b3b2a1c4d",
  "hitokoto": "人生若只如初见，何事秋风悲画扇。",
  "type": "i",
  "from": "木兰花·拟古决绝词柬友",
  "from_who": "纳兰性德",
  "creator": "local",
  "creator_uid": 0,
  "reviewer": 0,
  "commit_from": "local",
  "created_at": "2026-11-16T12:30:00+08:00",
  "length": 18
}
```

`length` 按 Unicode 码点计算，`uuid` 在句库没写时会由「分类 + 句子 + 出处 + 作者」派生，改别的句子不会让它变。`created_at` 没写时用句库文件最后修改时间。

字段错误、未知分类、未知路径分别返回 400 / 404，错误体是 `{"error":"..."}`。

## 管理接口

管理页用的接口都在 `/api/admin/` 下，也可以自己脚本调：

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/admin/meta` | 条数、分类、句库路径、是否有提示 |
| `GET /api/admin/items?q=&type=&offset=&limit=&sort=id_desc` | 管理列表（带搜索/分页） |
| `POST /api/admin/items` | 新增，body：`{hitokoto, type, from, from_who}` |
| `PUT /api/admin/items/:id` | 编辑，没传的字段保持原样 |
| `DELETE /api/admin/items/:id` | 删除 |
| `POST /api/admin/import` | `{mode:"merge"\\|"replace", items:[...]}` |
| `GET /api/admin/export` | 下载整库 JSON |

重复句子返回 409，参数问题 400，找不到 404。

## 分类

| 代码 | 含义 | 代码 | 含义 |
| --- | --- | --- | --- |
| `a` | 动画 | `g` | 其他 |
| `b` | 漫画 | `h` | 影视 |
| `c` | 游戏 | `i` | 诗词 |
| `d` | 文学 | `j` | 网易云 |
| `e` | 原创 | `k` | 哲学 |
| `f` | 来自网络 | `l` | 抖机灵 |

## 直接改 JSON

`data/hitokoto.json` 支持两种写法：顶层数组，或 `{ "version": 1, "items": [...] }`（当前用的后者）。

```json
{
  "id": 37,
  "type": "i",
  "hitokoto": "人生如逆旅，我亦是行人。",
  "from": "临江仙·送钱穆父",
  "from_who": "苏轼"
}
```

只有 `hitokoto` 是必填的：`id` 缺省自动分配，`type` 缺省归 `g`，`from`/`from_who` 可空，`uuid`/`created_at` 会自动补。重复句子、空句子、非对象条目会在加载时被跳过并在启动日志/`npm run check` 里提示。

保存文件后无需重启，下一个请求就会用新内容。

## 命令行

不想开网页时也可以：

```bash
node cli.js add "句子" --from 出处 --who 作者 --type i
node cli.js list --type i --limit 5
node cli.js remove 37
node cli.js check     # 校验句库，有问题退出码为 1
node cli.js stats     # 各分类条数（JSON）
```

## 导入官方句子库

`scripts/import-bundle.mjs` 会从 [hitokoto-osc/sentences-bundle](https://github.com/hitokoto-osc/sentences-bundle)（`https://sentences-bundle.hitokoto.cn/`）按分类拉取全部句子，按正文去重后合并进本地句库：

```bash
node scripts/import-bundle.mjs              # 在线拉取，每条请求间隔 1.2s
node scripts/import-bundle.mjs --dry-run    # 只统计不写库
node scripts/import-bundle.mjs --dir ./bundle   # 用已经下载好的 12 个 json
node scripts/import-bundle.mjs --delay 2000 # 更慢一点
```

- 默认 1.2 秒一条请求、失败重试 3 次，不会密集打对方服务器
- 句子包约 1.1 万条（去重后 1.06 万），`created_at` 会从 Unix 秒转成 ISO
- 已存在的句子按正文跳过，不会覆盖你手改过的条目
- 导入前自动把旧库备份成 `data/hitokoto.json.bak`

句子内容来自一言社区贡献者，使用请遵循[一言的服务条款](https://hitokoto.cn/)与句子包仓库的许可；本项目只是把它们存到本地个人句库里。

## 接到博客里

以 Sakurairo 之类的 WordPress 主题为例：后台「首页设置 → 一言」把一言 API 地址从 `https://v1.hitokoto.cn/` 换成 `http://<NAS 地址>:8787/` 即可；需要限定分类就填 `http://<NAS 地址>:8787/?c=i`。

如果博客自己也跑在 Docker 里，别写 `127.0.0.1`（那指博客容器自己），用 NAS 的局域网地址；和本项目放在同一个 compose 网络里的话，也可以直接用服务名 `http://hitokoto:8787/`。

## 直接双击打开管理页

`public/admin.html` 也可以直接用浏览器打开（`file://`），默认连 `127.0.0.1:8787`，右上角「改 API 地址」可以换端口/主机。正常用还是建议走 `http://127.0.0.1:8787/admin`，没有跨域和地址问题。

## 目录结构

```
hitokoto-local/
├── server.js           # 启动入口（PORT / HOST / DATA_FILE / ADMIN_TOKEN）
├── src/
│   ├── app.js          # 路由、参数编码、静态管理页
│   ├── admin.js        # 管理接口（增删改查 / 导入导出）
│   ├── http.js         # JSON 响应、请求体解析、错误处理
│   ├── store.js        # 句库加载、热加载、写入、随机/列表/统计
│   └── util.js         # 分类表、查询参数解析、uuid 派生
├── public/admin.html   # 管理后台（单文件，无构建）
├── scripts/
│   └── import-bundle.mjs  # 官方句子库导入（限速 + 去重）
├── Dockerfile           # 运行镜像（node:22-alpine，零依赖）
├── docker-compose.yml  # 一键启动：端口、./data 挂载、健康检查
├── .env.example        # 端口 / PUID / PGID / 管理口令
├── docker/entrypoint.sh  # 首次填库、按 PUID 降权运行
├── cli.js              # 命令行增删查校验
├── data/hitokoto.json  # 句库（当前 10638 条）
├── docs/admin.png      # 管理页截图
└── test/               # api.test.js / admin.test.js
```

## 测试

```bash
npm test
```

覆盖一言返回字段、分类过滤、text/JSONP、`select`、长度筛选、错误码、热加载、坏 JSON 回退、uuid 稳定性，以及管理接口的增删改、重复冲突、导入导出、口令校验。
