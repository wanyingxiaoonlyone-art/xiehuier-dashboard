# 歇会儿独立数据看板

GitHub Pages 仅托管静态前端。管理员登录后查询 Supabase；本仓库不包含 Apple 私钥、同步触发密钥、service-role key、管理员密码、原生 App 源码或用户行为快照。

## 配置与登录

- `config.json` 由维护者管理，本次保留不变；其中只允许 Supabase URL 和公开 publishable/anon key。
- `config.public.example.json` 是公开配置示例，不可直接覆盖生产配置。
- 页面通过 Supabase Auth 密码登录，再调用 `xiehuier_dashboard` RPC；只有管理员白名单可读聚合数据。
- 浏览器只在 sessionStorage 中保存会话 token；不存邮箱、密码或完整用户对象。退出会清理会话、指标和轮询。
- 每 60 秒重新查询一次聚合数据，筛选变化会取消旧请求。刷新页面不等于实时生成 Apple 日报。

## 指标口径

### 行为数据

- 默认仅统计 App Store 正式渠道；测试渠道需单独选择。
- DAU 按 UTC 自然日去重匿名安装设备，不等于自然人数。
- 启动、工作完成、平台与小游戏指标遵循同一组服务器筛选。
- 小游戏完成率是完成次数 / 开始次数，非严格漏斗，跨期完成可能超过 100%。
- 未授权、网络失败、未知指标不伪装成 0；动态文本做转义。

### App Store 产品销量

- 数据来自 App Store Connect 官方 `DAILY / SALES / SUMMARY / 1_0` 销售日报。
- 仅统计目标 App 的产品类型 `1/1F/1T`，排除更新、重下载和 IAP；不是首次激活，也不等于自然用户数。
- 报表日为美国太平洋时间 PT（America/Los_Angeles），不能与事件数据的 UTC 日期混算。
- 全量累计不随事件日期、渠道、平台或版本筛选变化；是已取得的官方日报合计，未知缺报表不补 0。
- Supabase 云端每日 UTC 16:30（北京时间次日 00:30）回看最近 7 个日期，幂等更新已提供的日报；无需用户电脑常开。
- Apple 未出报表的日期跳过，其他失败不会部分写入。属于延迟批量报表，不是实时下载量。
- 当前任务默认 90 天有效，截止 `2027-02-27T05:23:01.719Z`，到期后停止请求并在下一触发点自移除，续期需确认。
- 旧 UTC 快照已在受限后端单独备份，不与 PT 日报混合累计。

同步状态由 RPC `summary` 返回：

- `storeProductUnits`、`storeDataThrough`：可用日报累计和覆盖截止日期。
- `storeDataTimezone`：`America/Los_Angeles`。
- `storeLastSyncAt`、`storeLastSyncStatus`：最近尝试的时间和 `ok/dry_run/failed` 状态。
- `storeLastSuccessfulSyncAt`：最近成功入库时间；`dry_run` 不算入库。
- `storeLastMissingDays`：覆盖区间内最近仍无官方日报的日期，前端限量展示，不将其当作 0。

Apple 私钥、服务端凭据和 Vault 触发密钥只保存在受限云端环境，绝不能放入前端配置或本仓库。

## 文件职责与验证

- `index.html` / `styles.css`：页面结构与样式。
- `app.js`：登录、筛选、轮询、渲染和请求竞态控制。
- `supabase.js`：公开配置、会话生命周期与 RPC 请求。
- `dashboard-data.js`：严格字段校验、同步状态、指标口径和转义。
- `game-names.js`：固定小游戏名称映射。

本次前端变更在开发工程中通过 18 项 Node 集成测试；发布前对三份变更文件执行语法检查。云端真实同步、幂等写入及匿名访问拒绝已单独验证；首轮未来定时触发仍需在运行时间之后核验。测试代码、数据库迁移及 Edge Function 不随本静态仓库上传。
