# 试验项目接口与数据结构

接口使用同源登录 Cookie。本文的路径均相对于 `/api/projects`。时间字段是 UTC Unix 毫秒整数，空值为 `null`。工作台和 Excel 按 `Asia/Shanghai` 显示。

## 项目接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 获取所有项目及其样品，按更新时间倒序 |
| GET / POST | `/types` | 获取类型字符串数组。POST 接收 `{"name":"自定义类型"}` 并返回该类型字符串 |
| POST | `/` | 新建项目并返回完整详情 |
| GET / PATCH / DELETE | `/:id` | 查询、部分更新、删除。删除成功返回 204 |
| POST | `/:id/start` | 将未开始项目设为进行中，写入实际开始时间及「开始」时间轴记录 |
| POST | `/:id/end` | 将进行中或有异常的项目设为已完成，写入实际结束时间及「结束」时间轴记录 |
| POST | `/:id/timeline` | 添加一条时间轴记录，可带照片 |
| PATCH / DELETE | `/:id/timeline/:entryId` | 编辑记录的 `timestamp` 或 `content`，或软删除记录 |
| POST | `/:id/timeline/:entryId/photos` | 向现有时间轴记录上传一张照片，支持失败后单张重试 |
| PATCH | `/:id/issues/:issueId` | 编辑问题的现象、处理过程、严重程度、处理状态和影响结论开关 |
| GET | `/:id/photos/:photoId/original` | 读取原图 |
| GET | `/:id/photos/:photoId/preview` | 读取 HEIC 的 JPEG 预览 |
| GET | `/:id/photos/:photoId/thumbnail` | 读取 WebP 缩略图 |
| DELETE | `/:id/photos/:photoId` | 删除照片索引并返回最新项目详情 |
| POST | `/:id/copy` | 复制试验配置与样品，返回新的未开始项目 |
| POST | `/:id/template` | 将试验配置与样品保存为模板 |
| GET | `/templates` | 列出模板 |
| DELETE | `/templates/:templateId` | 删除模板，成功返回 204 |
| GET | `/sample-library?q=型号或SN` | 搜索样品库，`q` 可省略 |
| GET | `/sample-library/:sampleId` | 查询该型号与 SN 所参与的项目 |
| GET | `/:id/conclusion-draft` | 获取结束小结草稿，返回 `{"conclusion":"..."}` |
| GET | `/ledger?month=YYYY-MM` | 下载所选月份的 XLSX 台账 |
| GET | `/:id/export/json` | 下载项目 JSON，包含 `schemaVersion: 1` |
| GET | `/:id/export/xlsx` | 下载独立工作簿 |
| GET | `/:id/export/zip` | 下载工作簿、项目 JSON 和原图 |

新建项目时必须提供 `name` 和 `type`。可在项目表单直接输入自定义类型，保存时类型一并入库。项目可包含 `condition`、`criterion`、`notes`、`conclusion`、`plannedStart`、`plannedEnd`、`actualStart`、`actualEnd`、`status`、`inspectionIntervalHours` 和 `samples`。传入 `samples` 时整组替换，每条样品应包含非空的 `model` 和 `sn`。巡检间隔以小时表示，`null` 继承全局设置，`0` 关闭本项目巡检提醒。列表和详情的 `nextInspectionAt` 是最近有效巡检时间或实际开始时间加上间隔，未开启巡检或项目不在进行中时为 `null`。

`status` 取值为 `pending`（未开始）、`running`（进行中）、`completed`（已完成）、`abnormal`（有异常）和 `cancelled`（已取消）。开始、结束接口可选 `timestamp` 和 `content`，默认使用当前时间和动作名称。结束接口接受已编辑的 `conclusion`。若省略，优先保留项目已有小结，否则自动生成包括时长、有效记录条数、异常数、最高严重程度和关键节点的草稿。项目 PATCH 支持手动校正状态及各时间。进行中和有异常必须有实际开始时间，已完成必须同时有实际开始和结束时间。

时间轴 POST 接受 `multipart/form-data` 或 JSON，通用字段为 `type`、`content`、`timestamp`。类型枚举为 `start`、`inspection`、`abnormal`、`handling`、`note`、`end`。使用可重复的 `photos` 文件字段，每条最多 8 张，每张不超过 20 MiB。异步上传流程可用 `pendingPhotos:true` 先创建只有照片的记录，从响应 `addedEntryId` 取记录 ID，再逐张上传。逐张上传使用单个 `photos` 或 `photo` 字段，传入同一个可选 `uploadKey` 可安全重试；已提交过的上传返回 200，首次提交返回 201。

支持 JPEG、PNG、WebP、GIF、AVIF、HEIC/HEIF。缩略图最长边不超过 720 像素，原图按上传字节保存。浏览器开启压缩时，提交的是压缩后文件。HEIC 在服务端通过 WASM 单独解码，生成最长边 4096 像素的 JPEG 预览和缩略图，原始 HEIC 仍可下载和导出。灯箱使用 `previewUrl`，下载使用 `originalUrl?download=1`。解码失败返回 415 和中文原因提示。[libheif-js](https://github.com/catdad-experiments/libheif-js)

编辑记录的内容或时间后写入 `editedAt`。软删除写入数据库字段 `deletedAt`，项目详情只提供 `deletedTimelineCount`。已删记录、随附照片及其作为来源的异常问题都隐藏在项目详情和项目导出中。全量备份保留这些数据库索引和附件。单独删除照片会移除照片索引，文件可由设置清理功能或下次启动回收。

异常、处理记录的可选字段为 `severity`、`issueStatus` 和 `affectsConclusion`。异常记录可传 `markAbnormal=true` 将进行中项目同步标为有异常。处理记录可用 `issueId` 关联现有问题、追加处理过程和照片。未关联现有问题时会生成独立问题记录。问题 PATCH 使用 `status` 字段，时间轴 POST 使用 `issueStatus`。严重程度枚举为 `concern`、`abnormal`、`serious`，处理状态为 `open`、`working`、`closed`。上传布尔字段时可用字符串 `true` 或 `false`。

复制与保存模板均可选 `{"name":"自定义名称"}`。两者带走试验类型、条件、判定依据、巡检间隔及样品。模板对象另有 `id`、`createdAt`，可直接用上述配置字段填写新建表单。样品按原始 `model`、`sn` 组合唯一，搜索结果包含 `projectCount`，详情另含 `projects`。演示数据不进入样品库。台账按上海时区选中计划或实际区间与当月相交的项目，四个日期均未设置时按创建月选中。

## 项目 JSON v1

下载 JSON 的根对象是完整项目。API 详情采用相同字段，省略 `schemaVersion`。以当前项目为单位，所有 ID 都来自同一数据库。

| 范围 | 字段 |
| --- | --- |
| 根对象 | `schemaVersion`、`id`、`name`、`type`、`condition`、`criterion`、`notes`、`conclusion`、`plannedStart`、`plannedEnd`、`actualStart`、`actualEnd`、`status`、`inspectionIntervalHours`、`nextInspectionAt`、`demo`、`createdAt`、`updatedAt`、`samples`、`timeline`、`issues`、`photos` |
| `samples[]` | `id`、`projectId`、`model`、`sn` |
| `timeline[]` | `id`、`projectId`、`type`、`timestamp`、`content`、`issueId`、`editedAt`、`photos`。时间倒序 |
| `issues[]` | `id`、`projectId`、`entryId`、`phenomenon`、`handling`、`severity`、`status`、`affectsConclusion`、`createdAt`、`updatedAt`、`photos`。包含源异常及其关联处理记录的照片 |
| `photos[]` | `id`、`projectId`、`entryId`、`fileName`、`mimeType`、`width`、`height`、`createdAt`、`archivePath`、`originalUrl`、`previewUrl`、`thumbnailUrl` |

`archivePath` 是项目 ZIP 内的原图相对路径，使用不可变的 UUID 文件名，便于区分多个同名原图。`fileName` 保留上传时的显示名称。工作簿有项目信息、样品、时间轴、问题清单和照片清单五张表。时间轴及问题表附照片文件名和归档路径，照片清单提供完整映射。只下载 JSON 时，文件内的图片 URL 需要登录后读取。

## SQLite 保存关系

- `project_types` 保存预置及自定义试验类型。
- `test_projects` 保存项目信息和创建、更新时间。演示行的 `demo` 为 1。
- `test_samples` 保存各项目的样品型号、SN。
- `timeline_entries` 保存记录类型、正文、时间和可选问题 ID。
- `issues` 通过 `entryId` 指向来源记录。后续处理记录的 `issueId` 指向同一问题。
- `photos` 关联项目和时间轴，`path`、`thumbnailPath`、可空的 `previewPath` 指向数据卷下 `photos/` 中的原图、缩略图和 HEIC 预览。可选 `uploadKey` 在同一记录上唯一。
- `project_templates` 保存命名的试验配置快照，样品用独立 JSON 数组保存。删除来源项目不影响模板。
- `sample_library` 以 `model` 和 `sn` 组合去重。样品移出项目后可继续在库中检索。

初始化自动添加 v2 列、新表与索引并回填已有非演示样品，保留 v1 的项目和照片 ID。项目 JSON 的 v1 字段兼容，新增字段可选读取。样品、时间轴、问题和照片索引用外键随项目删除。全量备份依照 SQLite 快照的照片索引读取文件，正在下载归档或上传时清理会延后。

未开始项目到达计划开始时间后提醒一次，时间写入 `test_projects.startReminderSentAt`。进行中和异常项目在计划结束前提醒一次、超时后每 2 小时提醒，并按实际开始或最近有效巡检时间起算巡检间隔。变更计划结束时间或新增巡检会更新相应窗口。通知通过持久化幂等键去重。
