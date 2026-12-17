import { config, initializeSources } from './config.js';
import { openDatabase } from './database.js';
import { initializeAdmin } from './auth.js';

try {
  const db = openDatabase(config);
  try {
    initializeSources();
    const created = await initializeAdmin(db);
    console.log(created ? '已初始化管理员和数据目录' : '数据目录已就绪。首次管理员可在浏览器创建，或通过环境变量创建。');
  } finally {
    db.close();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
