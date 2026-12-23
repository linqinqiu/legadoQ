# 审计：saveProgress 旧路径调用面清点（缺口 D）

> 日期：2026-12-23 ｜ 仓库：`E:\legado` ｜ 性质：只读取证，**不动代码**。
> 承接：`docs/research/legadoQ-深研缺漏核查-2026-12-23.md` §4.2 缺口 D。

## 1. 清点结果（事实，2026-12-23 执行）

检索式（PowerShell，已排除 `saveProgressChecked`）：

```
rg -n "saveProgress\(" E:\legado\product\app\src\main --glob '*.kt'
```

主代码（`src/main`）命中仅 2 处，且是同一条链：

| 位置 | 角色 |
|------|------|
| `data/ReadingDao.kt:22` | `Database.saveProgress(progress)` 扩展函数本体，实现为 `(saveProgressChecked(progress, null, "off") as ProgressSaveResult.Saved).progress` |
| `reading/ReadingRepository.kt:43-44` | 唯一生产转发：`fun saveProgress(p) = database.saveProgress(p)` |

HTTP 路由 `http/ReadersRoutes.kt:46` **已全部走** `repo.saveProgressChecked(progress, expectedEpoch, AppConfig.progressWriteMode)`，没有任何路由再调无条件 `saveProgress`。

测试侧命中约 30 个文件（`BackupImportTest`、`DatabaseTest`、`E2EScenariosTest`、`ReadingProgressEpochTest` 等），全部是 `db.saveProgress(...)` 数据铺设，语义等价于 `mode=off`。

## 2. 结论（推断）

- "旧路径"实际很干净：**唯一生产调用面是 Repository 的 `saveProgress` 转发，而目前没有生产消费者**。
- 收敛选项（立项时二选一，属小改动、一次一事）：
  1. **保留** `ReadingDao.kt:22` + Repository 转发，作为 `mode=off` 的显式 API，补注释"off 模式=无 epoch 门禁，迟到写不拦截"。
  2. **收敛**：删 Repository 转发，把 `mode=off` 语义完全归 `saveProgressChecked`（它本来就接受 `expectedEpoch=null`），DAO 扩展函数留给测试铺数据。
- 倾向选项 2：`ReadingDao.kt:22` 本体就是用 checked 路径实现的（事实），删转发不损失任何语义；且消除"看起来还有门禁失效风险面"的歧义。
- 若选项 2 落地，验证判据：`ReadingProgressEpochTest`、`ReadersRoutes` 相关测试、`BackupExportRoundTripTest` 全绿。
