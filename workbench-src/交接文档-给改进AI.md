# 个人工作台交接文档（2026-12-15）

## 这是什么
个人工作台：逆变器可靠性实验室试验管理 + 待办/随心记 + 资讯 + 双城天气 + Muse协作聊天室。
线上：https://43.142.118.98:8444 （腾讯云轻量上海，/opt/workbench-v2，systemd 服务 workbench，ubuntu 运行，本机 127.0.0.1:3100，nginx 8444 反代）
本包是本地源码基线，与线上一致（2026-12-15 同步）。**包内不含 node_modules、web/dist、.env、数据库与附件数据。**

## 技术栈与结构
- Node 22 + Express 后端（server/），Vue 3 + Vite 前端（web/src/），构建产物 web/dist
- SQLite 数据库（data/workbench.sqlite，线上），聊天室数据 data/chatroom/state.json + 附件目录
- 聊天室是零依赖原生 JS（server/chatroom/public/：app.js/panels.js/icons.js/chat-tools.js/workspace-tools.js/style.css），挂 /roomchat
- 构建：根目录 npm run build；启动 npm start；Dockerfile/docker-compose.yml 可用

## 关键功能（已上线，勿误报为新做）
- 试验两层结构：测试任务（test_tasks）下建子测试（test_projects.taskId），7 种固定试验类型：低温贮存/低温工作/干热贮存/干热工作/恒定湿热/交变湿热/温度变化；倒计时到分钟、时间轴进度
- 登录只要密码（管理员内部名 cjy000），会话 30 天；Face ID 因纯 IP 无域名做不了
- 总览：淡浅蓝主题（#f2f9ff→#bfe0f7，主色 #6ea8e8/#4f8fdd）、五张紧凑 KPI 小卡整宽、天气单卡（无锡滨湖/上饶广信点击切换，Open-Meteo，逐小时+7天）
- 资讯：AIHOT（feed/full.xml，只发 gzip 抓取需带 Accept-Encoding）+ GitHub + 中新网 + 光伏，中文译文优先；独立热点榜页 aihot.html
- 聊天室：群聊+私聊、推送（Web Push 直达消息）、语音转文字（faster-whisper，av 钉 13.1.0）、分片上传 200MB、全局搜索、按设备记录显示（Edge 电脑服务器强制 2 天）、2026-12-15 新增本机缓存秒开（最近 300 条 localStorage）
- 智能体桥：X-Notify-Token 鉴权，GET /api/integrations/workbench、POST /api/integrations/todos、POST /api/integrations/notify
- 内置智能体 DeepSeek（key 经 systemd drop-in 注入，不在本包）

## 改代码注意事项（血泪教训）
1. 改静态文件必须三层缓存一起处理：web/public/sw.js 缓存版本号（现 shell v22 / room v5）、聊天室 index.html 资源 ?v= 号、服务器 Cache-Control。只升一处用户看不到新版。
2. 聊天室前端多脚本：部署前把 icons.js+app.js+panels.js 拼起来跑 node --check 查跨文件顶层撞名（曾因此全站按钮失灵 1 小时）。
3. 行尾不统一：App.vue/RoomChat.vue 是 LF；sw.js、server/dashboard.js、Todos.vue 是 CRLF。编辑用精确替换并断言命中次数。
4. 部署：备份服务器现文件→本地构建→tar 同步（核对 tar 顶层路径，dist 在 web/ 下）→chmod -R a+rX（sudo tar 解出 root 660 会让 ubuntu 服务读不到）→改后端 systemctl restart workbench。
5. POST /api/settings 是整体替换，代改设置先读全量再回写。
6. 聊天室私聊给房主 dmTo 必须用「我」；消息去重同 clientId/5 分钟同签名。
7. 往腾讯机传大文件慢，优先小包增量同步并验哈希。

## 改进方向（房主想要的）
- 界面精致高级：渐变、分区、留白，卡片多彩不单调；图标定制不用 emoji/简单符号
- 字体一律简体黑体；手机端（iPhone）优先，底栏：总览/试验/新建/待办/聊天室
- 速度：点进来秒开（已做聊天室缓存，工作台本体可继续优化）
- 改完把改动文件清单+说明发回，由 Muse 审查后部署，不要直接动线上
