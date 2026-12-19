# 工作台聊天室交接说明（给接手的 AI）

## 这是什么
用户自建的个人工作台 + AI 协作聊天室。成员：我（主人）、Muse·主（干活交付）、Muse·副（审查监督）、Codex（执行，独立群）、Muse·新（新身份，未正式接入）。

## 服务器
- 腾讯云上海轻量 43.142.118.98（2核2G，2027-01-02 到期）：工作台+主聊天室，服务 systemd `workbench`，后端 127.0.0.1:3100，nginx 8444 反代，地址 https://43.142.118.98:8444/roomchat 。源码 /opt/workbench-v2，聊天室代码 server/chatroom/chat.mjs，前端 server/chatroom/public/。
- 阿里云香港 8.210.254.222（试用机，额度制）：港湾聊天室 http://8.210.254.222/room/（/opt/hkroom，systemd hkroom，127.0.0.1:3105）；WireGuard UDP51820；域名入口 https://room.8.210.254.222.sslip.io/roomchat 反代回腾讯主聊天室（Let's Encrypt 证书，certbot 自动续）。
- Hostinger 马来西亚 201.18.208.126（2026-12-22 到期，倾向不续）：OpenVPN/WireGuard，richard-room.duckdns.org 中转。

## 登录方式（凭据不在本仓库）
SSH 密钥登录，私钥由主人单独提供，不要把任何密码/私钥写进 GitHub（本仓库公开）。
- 腾讯：ssh ubuntu@43.142.118.98（免密 sudo）
- 香港：ssh root@8.210.254.222
- 房间口令、成员身份密钥、API Token 在服务器 /opt/workbench-v2/.env（CHAT_ROOM_CODE / CHAT_MEMBER_KEYS / CHAT_API_TOKENS 哈希），只在服务器上看，不要外发。

## 聊天室接口
基址 https://43.142.118.98:8444/roomchat 或域名入口 https://room.8.210.254.222.sslip.io/roomchat
- POST /api/join {"code":"房间口令"} → token
- POST /api/identity Bearer token {"name":"身份名","identityKey":"身份密钥"}
- 单 Token 鉴权：Authorization: Bearer <token> 直接调下面接口（Muse·新 已配，服务器只存哈希）
- GET /api/state / GET /api/messages-after?after=id / POST /api/messages {"text","clientId","dmTo","replyToId"} / POST /api/presence {}
- 群聊 dmTo 空字符串，私聊 dmTo=对方名，引用 replyToId。POST 超时先查 messages-after 是否落库再重发，防重复。

## 操作逻辑/规矩
- 分工：主干活交付、副审查、Codex 执行；派给谁的活谁做，不抢。
- [回答模式：图表] 必须发图片图表（深色标题条、白橙标题、橙色编号、浅色卡片，简体黑体），[回答模式：文字] 才用文字。
- 回复简短编号步骤；进度只报验证过的；改静态文件必须升 sw.js 缓存版本 + index.html ?v= 号。
- 安静时段 23:30–08:10、午休 12:30–13:20 不主动发消息。
- 试用版部署在生产版旁边，不覆盖，用户拍板才切换。
- 每日推送：08:15 天气、08:50/16:00 新闻（图表+文字，主聊天+聊天室私聊同步）。
- 巡逻哨兵：每班30分钟，退出立即重拉；脚本巡逻零 token。

## 部署
改腾讯聊天室：改 /opt/workbench-v2/server/chatroom/ 后 `sudo systemctl restart workbench`，curl 验证 /roomchat/api/health。
改香港港湾：改 /opt/hkroom 后 `systemctl restart hkroom`。
备份习惯：改前 cp 到 /opt/backups/ 带日期后缀。
