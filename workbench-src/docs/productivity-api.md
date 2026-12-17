# 待办、资讯与智能体接口

以下接口使用同源登录 Cookie。业务日期字段存 UTC 毫秒，界面按北京时间显示。外部资讯接口独立使用推送令牌。

## 待办

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/todos` | 读取待办与子任务。顺序保存后优先按手动顺序显示。 |
| `POST /api/todos` | 新建待办，返回记录和 HTTP `201`。 |
| `PATCH /api/todos/:id` | 更新指定字段，返回更新后的记录。 |
| `DELETE /api/todos/:id` | 删除待办，返回 HTTP `204`。 |
| `PUT /api/todos/order` | 接收 `{ids:[id,...]}`，保存列表顺序，返回 HTTP `204`。 |
| `PATCH /api/todos/:id/subtasks/:subtaskId` | 接收 `{completed:boolean}`，返回更新后的待办与子任务。 |

`title` 必填。其他字段为 `notes`、`dueAt`（UTC 毫秒或 `null`）、`priority`（`high`、`medium`、`low`）、`tag`、`completed`、`repeatRule` 和 `subtasks`。`repeatRule` 可取 `none`、`daily`、`weekly`、`weekdays`、`monthly`。创建子项传 `{title,completed}`，编辑时携带已有子项的 `id`。

完成重复待办时，旧条保留且只生成一条后继。按北京时间推算截止日，月重复保留原定日，短月落在该月最后一天。后继的子任务恢复未完成。待办在到期提醒窗口内会通知一次，更改到期时间可以产生新的提醒。

## 资讯

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/news` | 获取最多 200 条文章。支持 `category`、`source`、`unread=1`、`starred=1`。 |
| `GET /api/news/origins` | 返回可用于筛选的来源及标识。 |
| `PATCH /api/news/:id` | 接收 `read` 或 `starred` 布尔值，返回更新后的文章。 |
| `POST /api/news/refresh` | 热加载配置并刷新，返回 `{succeeded,failed}`。 |
| `GET /api/news/sources` | 列出数据目录中保存的资讯源。 |
| `POST /api/news/sources` | 新建来源并存盘。 |
| `PATCH /api/news/sources/:id` | 更新来源或变更启停状态。 |
| `DELETE /api/news/sources/:id` | 删除来源配置并返回 HTTP `204`，保留已缓存的历史。 |
| `POST /api/news/sources/test` | 单独测试表单配置，返回 `{ok,count,sample}` 或 `{ok:false,count:0,error}`。 |
| `POST /api/integrations/news` | 请求头 `X-Notify-Token` 独立鉴权。接收 `{category,title,url,summary,source}`。 |

文章保留 `id`、`title`、`url`、`summary`、`category`、`source`、`sourceKey`、`publishedAt`、`readAt` 和 `starred`。默认来源含国内 `china`、AI 圈 `ai`、GitHub 热门 `github`、光伏储能 `solar`、兴趣 `interests`。GitHub 源通过 `{since7d}` 限定新仓库范围，再按星标数量排序。

来源表单可填写 `name`、`url`、`category`、`format` 和 `enabled`。公开地址返回格式为 `rss`（含 Atom）或 `json`。JSON 可返回数组或 `{items:[...]}`，默认读取 `title`、`url`、`summary`、`publishedAt` 及常见别名。其他结构可用 `itemsPath` 指定文章的数组路径，`fields` 按点分路径映射字段。设置页保存后原子替换配置文件。单源抓取失败时保留已有缓存。

外部投递以来源名称和文章 URL 去重，重复投递更新标题和分类并保留个人已读/收藏状态。[投递示例](../README.md#外部资讯投递)

## 智能体

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/agent/status` | 返回 `{configured:boolean}`。 |
| `GET /api/agent/history` | 读取历史消息以及已保存的记事确认卡。 |
| `POST /api/agent/chat` | 接收 `{message}`，返回 `{user,assistant}` 和 HTTP `201`。 |
| `POST /api/agent/notes/:messageId/confirm` | 接收 `{projectId}`，确认写入候选项目并返回结果。重复确认返回原结果。 |

密钥留空时使用本地关键词应答。配置密钥后，服务调用 OpenAI 兼容模型，携带上下文、进行中试验剩余时间、今日待办和未关闭问题。消息按 Markdown 渲染并禁用原始 HTML。识别到记事意图时，可以返回带 `noteDraft` 的助手消息。项目由进行中试验的名称、型号或 SN 匹配产生候选。确认前只保存草稿，确认时检查目标状态并在事务中写入时间轴。
