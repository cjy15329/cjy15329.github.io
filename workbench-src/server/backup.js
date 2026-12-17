import { ZipArchive } from 'archiver';
import Database from 'better-sqlite3';
import { cp, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

// 每日自动备份：SQLite 一致快照 + 照片目录 + 聊天室状态与读数配置，保留最近 7 天。
export async function createAutoBackup({ db, dataDir, stamp }) {
  const root = join(dataDir, 'auto-backups');
  const dir = join(root, stamp);
  await mkdir(dir, { recursive: true });
  await db.backup(join(dir, 'workbench.sqlite'));
  const photos = join(dataDir, 'photos');
  if (existsSync(photos)) await cp(photos, join(dir, 'photos'), { recursive: true });
  const chatState = join(dataDir, 'chatroom', 'state.json');
  if (existsSync(chatState)) await cp(chatState, join(dir, 'chat-state.json'));
  for (const name of ['news-sources.json', 'dashboard-sources.json']) {
    const file = join(dataDir, name);
    if (existsSync(file)) await cp(file, join(dir, name));
  }
  const days = (await readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(entry.name))
    .map(entry => entry.name).sort().reverse();
  for (const old of days.slice(7)) await rm(join(root, old), { recursive: true, force: true });
  return dir;
}

export async function backup({ db, dataDir, sourcesPath, dashboardSourcesPath }, res) {
  const workDir = await mkdtemp(join(tmpdir(), 'lab-backup-'));
  try {
    const snapshotPath = join(workDir, 'workbench.sqlite');
    // 使用 SQLite 在线备份 API 获取一致快照，避免热拷贝丢失 WAL 中的提交。
    await db.backup(snapshotPath);
    const snapshot = new Database(snapshotPath, { readonly: true });
    let photos;
    try {
      // 恢复时要求重新登录，历史会话与限流记录从快照中清除。
      const fields = snapshot.pragma('table_info(photos)').some(column => column.name === 'previewPath')
        ? 'path, thumbnailPath, previewPath' : 'path, thumbnailPath';
      photos = snapshot.prepare('SELECT ' + fields + ' FROM photos').all();
    } finally {
      snapshot.close();
    }
    const writableSnapshot = new Database(snapshotPath);
    try {
      writableSnapshot.exec('DELETE FROM sessions; DELETE FROM login_limits;');
      writableSnapshot.pragma('wal_checkpoint(TRUNCATE)');
      writableSnapshot.pragma('journal_mode = DELETE');
    } finally {
      writableSnapshot.close();
    }
    const photoRoot = join(dataDir, 'photos');
    const files = new Map();
    for (const photo of photos) {
      for (const name of [photo.path, photo.thumbnailPath, photo.previewPath].filter(Boolean)) {
        const absolute = resolve(photoRoot, name);
        const local = relative(photoRoot, absolute);
        if (!local || local.startsWith('..') || isAbsolute(local)) throw new Error('快照中存在无效照片路径');
        files.set('photos/' + local.replaceAll('\\', '/'), absolute);
      }
    }
    for (const path of files.values()) {
      if (!(await stat(path)).isFile()) throw new Error('备份中的照片文件缺失');
    }
    const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' }).format();
    res.attachment(`workbench-backup-${date}.zip`);
    const archive = new ZipArchive({ zlib: { level: 4 } });
    archive.on('warning', (error) => archive.destroy(error));
    archive.file(snapshotPath, { name: 'workbench.sqlite' });
    const sources = await stat(sourcesPath).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (sources?.isFile()) archive.file(sourcesPath, { name: 'config/news-sources.json' });
    if (dashboardSourcesPath) {
      const readings = await stat(dashboardSourcesPath).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (readings?.isFile()) archive.file(dashboardSourcesPath, { name: 'config/dashboard-sources.json' });
    }
    // 迁移包补上聊天室：状态（含全部消息/设置）与附件原文件，换机时整间房一起搬走。
    const chatStatePath = join(dataDir, 'chatroom', 'state.json');
    if (await stat(chatStatePath).catch(() => null)) archive.file(chatStatePath, { name: 'chatroom/state.json' });
    const chatFilesDir = join(dataDir, 'chatroom', 'files');
    if (existsSync(chatFilesDir)) archive.directory(chatFilesDir, 'chatroom/files');
    archive.append('', { name: 'photos/', type: 'directory' });
    for (const [name, path] of files) archive.file(path, { name });
    archive.append([
      '个人工作台数据备份',
      '恢复请参阅交付仓库 README.md。停止服务后，将 workbench.sqlite 和 photos/ 恢复到数据目录，chatroom/ 恢复到数据目录下，移除旧数据库的 WAL/SHM，再启动并登录。',
      'config/news-sources.json 是可选资讯配置快照。环境变量、模型密钥及明文推送令牌不包含在压缩包内。',
      '数据库中包含管理员 bcrypt 密码哈希及推送令牌摘要。请妥善保管备份。',
    ].join('\n'), { name: '恢复说明.txt' });
    await Promise.all([pipeline(archive, res), archive.finalize()]);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
