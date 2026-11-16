#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { createApp } from './src/app.js';
import { DataError, HitokotoStore } from './src/store.js';

const DEFAULT_DATA_FILE = fileURLToPath(new URL('./data/hitokoto.json', import.meta.url));
const dataFile = process.env.DATA_FILE || DEFAULT_DATA_FILE;
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';

let store;
try {
  store = new HitokotoStore(dataFile);
} catch (error) {
  if (error instanceof DataError) {
    console.error(`[hitokoto] 启动失败：${error.message}`);
    process.exit(1);
  }
  throw error;
}

for (const warning of store.warnings) {
  console.warn(`[hitokoto] 句库提示：${warning}`);
}

const server = createApp(store);
server.listen(port, host, () => {
  const shown = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const base = `http://${shown}:${port}`;
  console.log('');
  console.log('  本地一言已启动');
  console.log(`  句库    ${dataFile}（${store.size} 条，改动后自动热加载）`);
  console.log(`  管理页  ${base}/admin`);
  console.log(`  接口    ${base}/`);
  console.log(`  随机    curl "${base}/"`);
  console.log(`  诗词    curl "${base}/?c=i&encode=text"`);
  console.log(`  多分类  curl "${base}/?c=d,h,i"`);
  console.log(`  分类表  curl "${base}/categories"`);
  if (process.env.ADMIN_TOKEN) {
    console.log('  口令    已启用 ADMIN_TOKEN，管理接口需要 X-Admin-Token');
  } else {
    console.log('  提示    管理接口没设口令，别把这个端口直接暴露到公网');
  }
  console.log('');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
