# 个人工作台 v2

面向逆变器可靠性实验室的单用户工作台。首页汇集运行中的试验、今日与逾期待办、未读通知和资讯。项目下可维护样品、记录巡检与异常、查看照片，并导出 Excel、JSON 或含原图的 ZIP。

## 从 v1 升级

先在 v1 设置页下载备份，再停止旧服务。保留现有的数据目录或命名卷、Compose 项目名和本机 `.env`，替换为 v2 源码。使用 Compose 时执行 `docker compose up -d --build`。直接运行时依次执行 `npm ci`、`npm run build`、`npm start`。首次启动会增量创建新表和字段。保留原样的 v1 默认资讯列表会扩充到五类来源，自定义列表会继续使用。升级后核对项目、照片、待办和聊天记录。

## 本地用 Docker Compose 启动

1. 准备 Docker Engine（Windows 或 macOS 可用 Docker Desktop）和 Docker Compose v2。解压源码，进入含 `docker-compose.yml` 的目录。
2. 如需演示数据或自定义端口，将 `.env.example` 复制为 `.env` 并修改相应设置。默认配置可直接启动。首次验收可设置 `SEED_DEMO=1`。
3. 执行以下命令，然后打开 [本机工作台](http://127.0.0.1:3000)。

   ```sh
   docker compose up -d
   docker compose ps
   docker compose logs --tail=80 workbench
   ```

4. 首次打开时创建管理员。也可以事先在 `.env` 中填写 `ADMIN_USERNAME` 和 `ADMIN_PASSWORD`，随后直接登录。用户名支持中文。密码至少 8 字符，且 UTF-8 编码不超过 72 字节。账号初始化完成后，可从 `.env` 中移除初始密码并重新创建容器。此后通过设置页改密码。

端口默认只绑定本机。SQLite、资讯源配置、原图和缩略图都由 `workbench-data` 命名卷持久化。执行 `docker compose down` 会保留卷。删除卷会删除数据。

## 直接在本机运行

在项目目录使用 Node.js 22.12 或更高的 **22.x** 版本。Windows 用 PowerShell 时，下列 `npm` 可写成 `npm.cmd`。

```sh
npm ci
npm run build
npm start
```

从 [本机工作台](http://127.0.0.1:3000) 创建管理员或登录。默认数据目录为 `./data`。需要先初始化目录、表结构和环境变量指定的管理员时，运行 `npm run init`。这条命令可以重复执行。

开发时在两个终端运行 `npm run dev` 和 `npm run dev:web`，再打开 Vite 打印的地址。Vite 将同源 API 请求代理至后端。生产构建由后端直接托管。

## 配置

| 变量 | 默认值与用途 |
| --- | --- |
| `PUBLISH_ADDRESS` / `PUBLISHED_PORT` | Compose 宿主机监听地址和端口，默认 `127.0.0.1:3000` |
| `HOST` / `PORT` | 直接运行时监听地址和端口，默认 `127.0.0.1:3000`。Compose 容器内固定 `0.0.0.0:3000` |
| `DATA_DIR` | 直接运行时默认 `./data`。Compose 中固定为命名卷挂载点 `/app/data` |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 可选。空库时同时设置才会创建管理员，之后以数据库为准 |
| `SEED_DEMO` | 默认 `0`。`1` 生成两个虚构的试验项目和三条待办。恢复为 `0` 并重启会清除带演示标记的项目、待办及其提醒 |
| `COOKIE_SECURE` | HTTPS 部署设为 `1`。直接通过本地 HTTP 使用 `0` |
| `TRUST_PROXY_HOPS` | 默认 `0`。在恰好一层可信反向代理后运行时设为 `1` |
| `NEWS_ENABLED` / `NEWS_REFRESH_MINUTES` | 默认每 30 分钟自动拉取，最短 5 分钟。设 `NEWS_ENABLED=0` 关闭定时拉取，仍可从资讯页手动刷新 |
| `NEWS_SOURCES_PATH` | 可选的显式资讯源路径，默认使用数据目录内的 `news-sources.json` |
| `DASHBOARD_SOURCES_PATH` | 天气和黄金 JSON 字段映射，默认 `config/dashboard-sources.json` |
| `WEB_PUSH_SUBJECT` | VAPID 联系方式，使用 `mailto:` 邮件地址或 HTTPS 地址。出厂占位值为 `mailto:workbench@example.com`，启用推送时填维护方联系方式 |
| `AGENT_API_BASE` / `AGENT_API_KEY` / `AGENT_MODEL` | OpenAI 兼容接口的基础地址、密钥和模型名。默认地址为 `https://api.deepseek.com`，默认模型为 `deepseek-flash`。密钥留空时使用本地关键词应答 |

设置页可修改提醒提前量、巡检间隔、界面主题、免打扰和分类弹窗。主题默认跟随系统。免打扰默认开启，北京时间 23:30–08:10。免打扰或关闭分类弹窗后，消息仍进入通知中心，并累计铃铛角标。服务器每分钟扫描开始、结束、巡检、超时、待办和倒数日提醒。SSE 自动重连并补发最近漏收的通知。

### 安装与设备推送

1. 从 HTTPS 地址打开工作台。桌面本地开发也可使用 localhost。
2. 在浏览器菜单安装工作台。iPhone 或 iPad 使用 Safari 分享菜单的「添加到主屏幕」。
3. 从已安装的工作台进入「设置与备份 → 本设备 Web Push」，点击「启用本设备推送」并允许通知。每台设备分别订阅和退订。

首次启动自动生成 VAPID 密钥并保存至数据卷中的 SQLite。工作台关闭后，浏览器 Service Worker 仍可接收推送，点击通知可打开相关页面。iOS/iPadOS 16.4 起支持已添加到主屏幕的 Web App 推送。工作台离线时显示离线壳，恢复连接后可重新读取业务数据。[WebKit 安装与授权说明](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

### 添加资讯源

「设置与备份 → 资讯源」可新增、编辑、测试、启停和删除来源。保存会更新数据目录内的 `news-sources.json`，无须重启。初次启动会将仓库中 `config/news-sources.json` 的五类默认来源复制到数据目录。Compose 环境也可从命令行维护。

```sh
docker compose cp workbench:/app/data/news-sources.json ./news-sources.json
# 编辑本地 news-sources.json
docker compose exec -T workbench sh -eu -c \
  'cat > /app/data/news-sources.next; mv /app/data/news-sources.next /app/data/news-sources.json' < ./news-sources.json
```

打开资讯页点击「刷新资讯」，或等下一次定时拉取。配置支持 RSS 2.0、Atom 和 JSON，源失败时读取上次缓存。首页只显示未读头条。分类与字段映射见 [待办、资讯与智能体接口](docs/productivity-api.md)。

天气和黄金配置位于 `config/dashboard-sources.json`。每项的 `url`、`fields.value` 及可选 `fields.detail` 分别指定公开 JSON 地址和点分字段路径。可配置 `unit`、`detailUnit` 和 `source`。预置为无锡天气及 USD/金衡盎司黄金报价。首页展示最近一次成功拉取的时间，尚无读数时显示「暂不可用」。两项随资讯刷新周期更新。[Open-Meteo 字段](https://open-meteo.com/en/docs) · [Gold API 字段和单位](https://gold-api.com/docs)

### 接入智能体模型

填写获授权使用的 `AGENT_API_KEY`，需要时调整 `AGENT_API_BASE` 和 `AGENT_MODEL`。服务调用基础地址后的 `/chat/completions`，请求带进行中试验、今日待办和未关闭问题的摘要。聊天页会显示模型配置状态。发送「记录…」可生成记事确认卡，只有选定项目并点击「确认写入」后才会新增时间轴记录。启用远程模型前，请确认工作数据可发送给对应服务。[DeepSeek Chat Completions](https://api-docs.deepseek.com/api/create-chat-completion/)

## VPS 部署步骤

1. 在服务器准备 Docker Engine、Compose v2，以及已有的 HTTPS 入口。将源码包解压到部署目录。
2. 从 `.env.example` 创建 `.env`。配置初始管理员，设 `SEED_DEMO=0`、`COOKIE_SECURE=1`。如果站点与公网之间恰好一层可信的反向代理，设 `TRUST_PROXY_HOPS=1`。保留 `PUBLISH_ADDRESS=127.0.0.1`。根据代理和端口配置保管 `.env`。
3. 执行 `docker compose up -d --build` 和 `docker compose ps`。从服务器执行 `curl -fsS http://127.0.0.1:3000/api/health`，应返回 `{"ok":true}`。
4. 配置 HTTPS 反向代理指向 `127.0.0.1:3000`。以同机 Nginx 为例，在已有的 HTTPS server 配置中放入以下 location。将 `client_max_body_size` 设为 170 MB 可接收每条时间轴最多 8 张、单张 20 MiB 的照片。

   ```nginx
   location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_http_version 1.1;
       proxy_set_header Host $http_host;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_buffering off;
       proxy_read_timeout 90s;
       client_max_body_size 170m;
   }
   ```

5. 检查代理配置后重载。打开 HTTPS 地址，用管理员账号登录。在设置页生成推送令牌，配置给会调用通知接口的外部智能体。首次初始化成功后可移除 `.env` 中的初始密码并执行 `docker compose up -d`。

容器以普通用户运行。密码使用 bcrypt 保存，会话使用 HttpOnly、SameSite=Strict Cookie。相同 IP 在 15 分钟内连续登录失败 5 次会被锁定 15 分钟。图片上传校验格式和体积，SQLite 查询使用参数绑定。

## 外部推送接口

`POST /api/integrations/notify` 使用请求头 `X-Notify-Token` 独立认证。设置页生成令牌，仅在生成时显示明文。重置会立即撤销旧令牌。以下命令使用 Bash。请将地址改为实际地址，并在提示时输入设置页给出的令牌。

```bash
WORKBENCH_URL='http://127.0.0.1:3000'
read -r -s -p '推送令牌: ' WORKBENCH_NOTIFY_TOKEN
printf '\n'
curl --fail-with-body -sS -X POST "$WORKBENCH_URL/api/integrations/notify" \
  -H "X-Notify-Token: $WORKBENCH_NOTIFY_TOKEN" \
  -H 'Content-Type: application/json' \
  --data-binary '{"title":"联调消息","body":"已收到外部智能体通知。","category":"agent","link":"#/projects"}'
unset WORKBENCH_NOTIFY_TOKEN
```

| 字段 | 规则 |
| --- | --- |
| `title` | 必填，1–120 字符 |
| `body` | 必填，1–4,000 字符 |
| `category` | `test`（试验）、`abnormal`（异常）、`todo`（待办）、`agent`（智能体）、`system`（系统）。默认 `agent` |
| `link` | 可选，站内路径（如 `#/projects/1`）或 HTTP(S) 链接 |

成功返回 HTTP `201` 和通知对象 `{id,title,body,category,link,createdAt,readAt}`。令牌无效时为 `401`，字段不合法时为 `400`。消息写入 SQLite 后，通过 `GET /api/notifications/stream` 发送 `notification` 事件。登录后的页面会展示气泡，并更新铃铛未读数。通知中心支持分类和已读操作。

### 外部资讯投递

`POST /api/integrations/news` 使用相同的 `X-Notify-Token`。请求字段为 `{category,title,url,summary,source}`，摘要可留空。类别支持 `china`、`ai`、`github`、`solar` 和 `interests`。成功返回 HTTP `201`，同一来源重复投递同一地址会更新条目并保留已读和收藏状态。沿用上面的 Bash 地址和令牌变量，在清理变量前执行。

```bash
curl --fail-with-body -sS "$WORKBENCH_URL/api/integrations/news" \
  -H "X-Notify-Token: $WORKBENCH_NOTIFY_TOKEN" \
  -H 'Content-Type: application/json' \
  --data-binary '{"category":"solar","title":"储能行业简报","url":"https://example.org/storage","summary":"示例摘要","source":"外部智能体"}'
```

## 备份与恢复

设置页「下载备份」生成 ZIP，包含一致的 `workbench.sqlite`、快照引用的原图与缩略图、HEIC 的浏览预览、数据源配置快照及恢复说明。会话和登录限流记录会从快照移除。管理员密码哈希、设置、推送令牌摘要和 VAPID 密钥保留在快照中，请妥善保管备份。自定义天气和黄金配置可从 `config/dashboard-sources.json` 恢复到环境变量指定的位置。

### 从 ZIP 恢复到 Docker 卷

在部署目录的 Linux shell 执行。将第一行 ZIP 路径改为实际文件名。每次使用一个新的临时解压目录，旧卷内容会保存在卷内的 `before-restore-*` 目录，便于回退。

```sh
(
set -eu
BACKUP_ZIP="$PWD/workbench-backup-2026-12-03.zip"
RESTORE_DIR="$(mktemp -d "$PWD/restore.XXXXXX")"
unzip "$BACKUP_ZIP" -d "$RESTORE_DIR"
test -s "$RESTORE_DIR/workbench.sqlite"
test -d "$RESTORE_DIR/photos"
docker compose stop workbench
docker compose run --rm --no-deps --user root \
  --volume "$RESTORE_DIR:/restore:ro" workbench sh -eu -c '
    test -s /restore/workbench.sqlite
    test -d /restore/photos
    cd /app/data
    previous="before-restore-$(date -u +%Y%m%dT%H%M%SZ)"
    mkdir "$previous"
    for path in workbench.sqlite workbench.sqlite-wal workbench.sqlite-shm photos news-sources.json; do
      if [ -e "$path" ]; then mv "$path" "$previous/"; fi
    done
    cp /restore/workbench.sqlite workbench.sqlite
    cp -R /restore/photos photos
    if [ -f /restore/config/news-sources.json ]; then
      cp /restore/config/news-sources.json news-sources.json
    fi
    chown -R node:node workbench.sqlite photos
    if [ -f news-sources.json ]; then chown node:node news-sources.json; fi
  '
docker compose up -d workbench
docker compose logs --tail=80 workbench
)
```

用备份时间点的管理员密码登录，核对项目样品、时间轴、原图、待办和聊天记录。若恢复的是演示库，希望保留演示数据时先设置 `SEED_DEMO=1`。若恢复到直接运行的版本，先停止 Node 服务，把旧数据目录改名留存，新建原来的数据目录并放入相同的 `workbench.sqlite`、`photos/` 和重命名后的 `news-sources.json`，再启动。

### 迁移整个卷

源机器停止服务后，可以导出完整数据卷，在目标机器使用相同的部署目录结构和 `.env` 创建容器并导入卷。以下命令同样在部署目录执行。

```sh
# 源机器
docker compose stop workbench
docker compose run --rm --no-deps --user root -v "$PWD:/transfer" workbench \
  tar -C /app/data -czf /transfer/workbench-volume.tgz .

# 把源码、适用的部署配置和 workbench-volume.tgz 安全复制到目标机器
# 目标机器，使用空卷
docker compose build
docker compose run --rm --no-deps --user root -v "$PWD:/transfer:ro" workbench \
  tar -C /app/data -xzf /transfer/workbench-volume.tgz
docker compose up -d
```

## 代码、接口与数据

```text
server/                Express REST、SSE、定时任务、初始化和数据备份
  projects/            项目、样品、时间轴、问题、照片与 Excel/JSON 导出
  productivity/        待办、资讯缓存与智能体对话
web/                   Vue 3 + Vite 单页应用
  src/projects/        试验列表、创建、详情、时间轴、问题与相册
config/                首次启动使用的资讯源模板
docs/                  API 说明与交付验收
scripts/smoke.mjs       隔离数据目录的全流程冒烟测试
```

Express 5 提供路由、静态托管和原生流式响应；better-sqlite3 提供 SQLite 事务、WAL 和在线备份。Vue 3 管理试验表单、每秒倒计时、实时通知和跨页面状态，Vite 编译后的静态文件随 Express 一起运行。ExcelJS 生成 `.xlsx`，Sharp 生成 WebP 缩略图。

SQLite 的日期字段统一存 UTC 毫秒，界面输入输出与 Excel 显示使用 `Asia/Shanghai`。项目 JSON 固定 `schemaVersion: 1`，包含项目、样品、时间轴、问题和照片引用。稳定字段与可下载照片路径见 [试验项目接口与数据结构](docs/projects-api.md)。

| 表 | 主要数据 |
| --- | --- |
| `users` | 单一管理员、用户名、密码哈希、创建时间 |
| `settings` | 提醒、主题、推送令牌摘要及演示初始化标记 |
| `sessions` / `login_limits` | 会话摘要与截至时间，IP 失败计数与过期时间 |
| `test_projects` / `project_types` | 项目主数据、状态和试验类型 |
| `test_samples` / `timeline_entries` / `issues` / `photos` | 样品、操作记录、异常处理及对应原图与缩略图 |
| `todos` | 待办、截止时间、状态、优先级、标签 |
| `notifications` | 通知内容、分类、已读时间、去重键 |
| `news_items` | 资讯来源、标题、摘要、链接、发布时间和缓存时间 |
| `agent_messages` | 发言角色、内容和时间 |
| `push_subscriptions` / `notification_keys` | 设备推送订阅和通知去重记录 |
| `project_templates` / `sample_library` | 项目模板和历史样品库 |

智能体接口为 `POST /api/agent/chat` 接收 `{message}`、返回 `{user,assistant}`。历史通过 `GET /api/agent/history` 读取，模型状态通过 `GET /api/agent/status` 查询，记事确认通过 `POST /api/agent/notes/:messageId/confirm` 提交。参见 [待办、资讯与智能体接口](docs/productivity-api.md)。

Chromium 的顶栏、移动端导航、当前导航项、主按钮、激活标签和通知气泡使用固定版本 `@sasivisvan/glass-morphism@1.0.2` 的 SVG 位移折射。Safari、Firefox 和低内存设备的小控件降级为模糊与边缘描光，大卡片保留模拟材质。倾斜仅在带 `data-tilt` 的展示卡生效。减少动态效果会关闭倾斜及漂移。[Glass-Morphism 浏览器支持](https://github.com/Sasivisvan/Glass-Morphism#browser-support)

## 验收清单

先执行 `npm ci`、`npm run build` 和 `npm run smoke`。脚本使用临时数据目录和本地随机端口，完成后清理。模型和推送服务使用 mock，HEIC 用例使用真实编码的合成样本。

装有 Docker Engine 和 Compose v2 时，可在仓库目录执行 `bash scripts/docker-smoke.sh`。脚本依次构建、启动、检查服务健康、登录、调用试验及导出/备份接口，最后关闭服务并清理该次测试项目的命名卷。另可按以下步骤核对界面。

1. 打开工作台并创建管理员，再退出、登录。
2. 新建「干热工作」项目，填写两台示例样品，点击「开始试验」。添加巡检、备注和一条带照片的异常记录，确认问题清单、缩略图与原图。
3. 设试验结束提醒提前量为 30 分钟，改项目计划结束为约一分钟后，确认通知气泡随后出现且可在通知中心看到。项目到期后应显示红色超时状态。
4. 在设置页生成推送令牌，运行外部推送 curl 示例，观察无需刷新即出现的气泡和铃铛角标。
5. 下载 Excel 并打开，核对项目信息、样品、时间轴、问题清单、照片清单。再下载照片 ZIP，核对归档路径和实际文件。
6. 桌面鼠标划过卡片，观察小角度倾斜、高光和回弹。手机宽度下核对单列卡片、底部导航与各表单。切换浅色模式并检查可读性。
7. 从设置页导出备份，按上述步骤恢复至空数据目录或空卷，确认账号、项目信息和原图都可读取。

本次实际验证范围见 [交付说明](docs/交付说明.md)。
