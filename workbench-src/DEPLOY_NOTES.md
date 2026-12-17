# 个人工作台 v2 整合版 — 部署说明（DEPLOY_NOTES）

本包 = Codex 交付的个人工作台 v2 源码 + 四项改造（密码登录 / 倒计时分钟显示 / 去卡片左侧色条 / 整合 MuseChat 聊天室）。
改造全部在副本上完成并通过本地验收；**尚未部署到任何服务器**。压缩包不含 `node_modules` 与 `web/dist`，部署时按原 README 流程 `npm ci && npm run build && npm start`（或 `docker compose up -d --build`）。

---

## 改造 1：登录只要密码

**行为变化**
- 登录页只有一个密码框，不再显示用户名输入框（初始化设置页同理，只设密码）。
- 服务端 `POST /api/auth/login` 只校验提交的密码：与库中唯一管理员账号的 bcrypt 哈希比对，通过即签发与原来相同的 `workbench_session` 会话 cookie（7 天、HttpOnly、SameSite=Strict）。请求里即使带了 username 也会被忽略。
- 错误提示改为「密码不正确」；连续失败限流（5 次锁 15 分钟）不变。
- 设置页的改密码功能（`PATCH /api/auth/password`）保持不变。
- 空库初始化不变：env 同时设 `ADMIN_USERNAME` / `ADMIN_PASSWORD` 仍可建号，用户名只作内部标识；页面初始化时若不传用户名，服务端默认内部用户名为「管理员」（侧栏头像/名字显示的就是这个内部名）。

**改动文件**
- `server/auth.js`：`/login` 去掉用户名比对；`/setup` 用户名改为可选（缺省「管理员」）。
- `web/src/App.vue`：登录/初始化表单删除用户名输入框，只保留密码框；初始化标题改为「设置登录密码」。
- `scripts/smoke.mjs`：登录请求改为只提交 `{ password }`（初始化 setup 仍显式带内部用户名以断言返回值）；改密码后旧密码 401、连错锁定 429 等断言随之改为密码-only 请求。

## 改造 2：倒计时只显示小时 + 分钟

**行为变化**
- 试验剩余/超时时间不再显示秒、不再每秒跳动：统一显示 `X 小时 Y 分钟`，不足 1 小时显示 `Y 分钟`；逾期沿用原有「已超时/超时」文案，时长部分同样只到分钟。
- 该文案由共享函数生成，项目卡片、项目详情页、总览「最近结束」三处同时生效。
- 刷新节奏：全局时钟与项目时钟的刷新间隔由 1 秒改为 30 秒（按分钟重算足够）。
- 卡片上的倒计时字号由最大 2.5rem 的等宽时钟样式改为 1.3rem 常规字重，不再抢眼。

**改动文件**
- `web/src/projects/project-meta.js`：`remainingTime()` 改为分钟精度文案；`useProjectClock()` 间隔 1000 → 30000 ms。
- `web/src/App.vue`：全局 ticker 间隔 1000 → 30000 ms。
- `web/src/projects/ProjectCard.vue`：`.project-card-timer time` 字号/字体样式调整。

## 改造 3：去掉卡片左侧深色标签条

- 项目卡片左侧的试验类型色条元素 `<span class="project-type-stripe">` 及其 CSS 规则已**彻底删除**（不是换色）。
- 卡片其余与类型相关的呈现保留原样：类型名称文字（卡片副标题）、状态圆点、图标浅色底、进度条颜色不在本次删除范围。

**改动文件**
- `web/src/projects/ProjectCard.vue`：删除 stripe 元素与 `.project-type-stripe` 样式。

## 改造 4：MuseChat 聊天室整合进工作台

**整合方式**
- 聊天室（原独立 MuseChat-Web，零依赖 Node `server.mjs` + `public/` 前端）已改造成工作台 Express 内的一个模块，挂在前缀 **`/roomchat`** 下，与工作台同进程、同端口。
- 原有工作台的「智能体对话」（`web/src/Chat.vue`，走 `/api/agent`）**保持不动**，两者互不冲突。
- 工作台侧栏新增导航「聊天室」（移动端在「更多」菜单里），点开后在工作台内以 **iframe 嵌入聊天室自有 UI**（同源 `/roomchat/`，液态玻璃圆角容器全高显示）。未带尾斜杠访问 `/roomchat` 会自动跳转到 `/roomchat/`。

**访问路径与巡逻 API**
- 聊天室页面：`https://<host>:<port>/roomchat/`
- **巡逻 API 基础路径：`https://<host>:<port>/roomchat`** —— 原接口语义全部不变，哨兵脚本只需把 BASE 从旧地址改为该地址即可：
  - `POST /roomchat/api/join`（房间口令换 token）、`POST /roomchat/api/identity`（成员密钥认领身份）
  - `POST /roomchat/api/messages`、`GET /roomchat/api/messages-after`、`POST /roomchat/api/read`
  - `POST /roomchat/api/upload`、附件 `GET /roomchat/uploads/<id>/<文件名>`
  - `POST /roomchat/api/status`（状态板）、`GET /roomchat/api/state`、`GET /roomchat/api/health` 等其余接口同原版。
- 聊天室鉴权独立于工作台登录：仍用房间口令 + 成员密钥（与原房间一致），巡逻脚本不需要工作台 cookie。

**改动/新增文件**
- 新增 `server/chatroom/chat.mjs`：由原 `server.mjs` 工厂化改造（`createChatRoom({ dataDir, roomCode, memberKeys, basePath, cookieSecure })` 返回请求处理器）。与原版的差异只有：附件 URL 生成时带 `/roomchat` 前缀；CSP 的 `frame-ancestors` 改为 `'self'` 且 `X-Frame-Options` 改为 `SAMEORIGIN`（仅放开同源 iframe 嵌入）；启动时自动把旧数据里无前缀的附件 URL 补上前缀（见数据迁移）。
- 新增 `server/chatroom/seed.mjs`（原 seed，`createRoom` 增加 basePath 参数）、`server/chatroom/public/`（原前端，资源与接口路径由绝对路径改为相对路径，以适配前缀挂载）。
- `server/config.js`：新增 `chatBasePath`（固定 `/roomchat`）、`chatDataDir`、`chatRoomCode`、`chatMemberKeys` 配置。
- `server/index.js`：创建并挂载聊天室处理器；进程退出时清理其定时器。
- `web/src/RoomChat.vue`（新增 iframe 页）、`web/src/App.vue`（导航入口）。
- `.env.example`、`docker-compose.yml`：新增 `CHAT_*` 变量（Compose 已透传）。

**数据目录**
- env `CHAT_DATA_DIR` 配置，默认 `DATA_DIR/chatroom`。目录结构与原聊天室完全一致：`state.json` + `files/`（附件实体）。

---

## 部署所需 env 变量清单

原有变量（不变）：`HOST`、`PORT`、`DATA_DIR`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`、`SEED_DEMO`、`COOKIE_SECURE`、`TRUST_PROXY_HOPS`、`NEWS_ENABLED`、`NEWS_REFRESH_MINUTES`、`NEWS_SOURCES_PATH`、`DASHBOARD_SOURCES_PATH`、`WEB_PUSH_SUBJECT`、`AGENT_API_BASE`、`AGENT_API_KEY`、`AGENT_MODEL`（Compose 另有 `PUBLISH_ADDRESS`、`PUBLISHED_PORT`）。

新增变量（本次改造）：

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `CHAT_ROOM_CODE` | 是（要用聊天室就填） | 聊天室房间口令，沿用现有腾讯房的口令。留空则聊天室进入演示模式且仅允许本机回环访问，**公网部署切勿留空**。 |
| `CHAT_MEMBER_KEYS` | 是 | 成员身份密钥 JSON，格式与原聊天室 `MEMBER_KEYS` 相同：`{"成员名":"密钥", ...}`，沿用现有腾讯房的那套值。**只写进服务器 .env，不要写进代码或文档。** |
| `CHAT_DATA_DIR` | 否 | 聊天室数据目录，默认 `DATA_DIR/chatroom`。 |

## 数据迁移步骤

**工作台 v1 → v2 整合版（保留现有数据）**
1. 先在 v1 设置页下载一份备份（保险）。
2. 停旧服务，**保留原数据目录 `/opt/workbench/data` 原样不动**（含 SQLite、照片、`news-sources.json`），`.env` 也保留。
3. 把本包源码替换部署目录（不要覆盖 `data/`），在 `.env` 里**追加**上表三个 `CHAT_*` 变量。
4. 按原流程重建启动（原生：`npm ci && npm run build && npm start`；Compose：`docker compose up -d --build`）。首次启动自动对 v1 数据做增量迁移（新建表/字段），项目、照片、待办、聊天记录都应保留；启动后核对一遍。

**腾讯房聊天室数据搬入**
1. 腾讯机上现役聊天室的数据目录里有 `state.json` 和 `files/` 两个部分，整体拷出。
2. 放到目标机的聊天室数据目录（默认 `/opt/workbench/data/chatroom/`，或 `CHAT_DATA_DIR` 指向的位置）：`state.json` 放目录根，`files/` 整个目录放进去。**要在工作台服务停止时拷贝**，拷完再启动。
3. 无需手工改数据：服务启动时会自动把历史消息里无前缀的附件 URL（`/uploads/...`）补成 `/roomchat/uploads/...` 并落盘（已实测）。
4. `.env` 的 `CHAT_ROOM_CODE` / `CHAT_MEMBER_KEYS` 填腾讯房现用的同一套值（从腾讯机现役部署的 env 里取，不要新编），这样成员身份认领、哨兵 token 习惯都不变。
5. 哨兵/巡逻脚本把 BASE 改为 `https://<新地址>/roomchat` 即可继续巡逻。

## 验收结果（本地，临时端口 + 临时数据目录）

**基线（改造前 v2 原件）**：`npm ci` ✓、`npm run build` ✓、`npm run smoke` 全部通过 ✓。
（本机 Node 为 24.x，package.json engines 声明 22.x，仅警告不影响；部署机请仍按 README 用 Node 22。）

**改造后**：`npm run build` ✓、`npm run smoke` 全部通过 ✓（含密码改密、限流断言，已按新登录行为调整）。另起临时实例（端口 3217/3218、临时 DATA_DIR/CHAT_DATA_DIR、测试专用口令与密钥）逐项实测：

- 密码登录：仅提交密码字段 → 200 并签发 `workbench_session` cookie ✓；错误密码 → 401 ✓；附带任意 username → 被忽略、照常登录 ✓。
- 工作台原有 API 不受影响：带 cookie `GET /api/projects` 200 ✓；未登录 401 ✓；首页 200 ✓。
- 倒计时无秒：构建产物 JS 中含「小时/分钟」文案、无秒级时钟格式；源码 `remainingTime` 已改为分钟精度、刷新间隔 30 秒 ✓（grep 佐证）。
- 左侧色条：构建产物 CSS/JS 中 `project-type-stripe` 出现次数为 0 ✓。
- 聊天室（前缀 `/roomchat`）：`/roomchat` → 302 跳 `/roomchat/` ✓；页面与 `app.js` 200、资源为相对路径 ✓；响应头允许同源 iframe 嵌入 ✓；`api/health` ✓；join 错口令 403 / 正确口令拿 token ✓；identity 错密钥 403 / 正确密钥 200 ✓；发消息 200 ✓；`messages-after` 拉到新消息 ✓；upload 200 且返回 URL 带 `/roomchat` 前缀 ✓；带附件发消息 ✓；附件 GET 内容一致 ✓；`api/status` 状态板 200 ✓；`api/read` 200 ✓。
- 旧数据迁移：用旧格式 state.json（附件 URL 无前缀）启动 → 历史附件 URL 自动补前缀并落盘、附件可正常读取 ✓。
