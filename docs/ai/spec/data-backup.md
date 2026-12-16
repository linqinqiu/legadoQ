# 数据与备份恢复专项

> 生效: 2026-12-16
> 复核: 2027-03-15

覆盖数据模型与迁移、启动快照、备份导出/导入/恢复、换源与身份重映射（`product/core/data/`、`product/app/src/main/kotlin/io/legado/data/`、`product/app/src/main/kotlin/io/legado/backup/`、`product/app/src/main/kotlin/io/legado/http/Backup*Routes.kt`）。只补全局指令没有的领域约束。

## 红线

- 任何会删除、覆盖或不可逆改写用户数据的路径必须可恢复：先有归档、留档或快照兜底，再执行；没有兜底的删除路径按不可逆缺陷处理。
- 运行中的库不得直接覆盖或裸拷：启动快照用 `VACUUM INTO` 生成自包含文件；恢复只写待恢复标记，下次启动、打开库前经 `DbSnapshot.applyPendingRestore` 校验 SHA-256 后才落库，并把当前库连同 `-wal` 移作 `pre-restore-*` 副本（`product/core/data/src/main/kotlin/io/legado/data/core/DbSnapshot.kt`）。
- 备份导入必须先预览再确认：冲突策略必须带预览凭证，凭证绑定文件哈希与上下文；文件、策略或书架/进度变了要返回冲突并让用户重新预览（`BackupImporter` 的 `previewToken` 校验与 `BackupPreviewChangedException`）。
- 备份包导入全程按条目名在内存读取，不得解包到磁盘（防 zip-slip），并执行 `MAX_ENTRY_BYTES`/`MAX_TOTAL_BYTES` 上限；未承接的条目要如实进 `skippedSections`，不得静默丢弃。
- 不得把密码、Cookie、登录凭据写进日志或导出包；密码只在导入内存里用一次。导出范围不得宣称包含未承接的笔记、书签、封面或本地书。
- schema、迁移脚本、备份格式与恢复流程变动属需人批准的动作，先按 `docs/ai/01-权限与角色.md` 确认；改动必须带迁移与回滚说明，且保持旧库/旧备份可读。
- 书源冲突版本留档失败时整批导入必须回滚（`BackupSourceArchive`/`BackupArchiveException`）；留档文件只在数据库提交成功后落盘。

## 必跑门禁

- 在 `product/` 下跑 `.\gradlew.bat :app:test`；本机临时目录坑与 `LEGADO_TEST_TMP` 解法见 `product/docs/facts/runtime.md`。
- 数据/迁移/备份改动至少覆盖：`SchemaVersionTest`、`MigrationTest`、`DbSnapshotTest`、`OldDbStartupTest`、`BackupImportTest`、`BackupImportAtomicTest`、`BackupPreviewTest`、`BackupPreviewHttpTest`、`BackupExportRoundTripTest`、`BackupConflictTest`、`ImportConflictPolicyTest`、`BackupMigrationTest`、`BackupWebDavTest`、`BackupStoreTest`、`BackupSourceArchiveTest`。
- 改用户可见行为同步 `product/CHANGELOG.md`；在 `product/` 下跑 `npm run pr`（含 changelog/版本/契约检查）。
- 「绿」指上述用例 0 失败/0 错误，且导出→空库导入的往返字段、预览冲突拒绝、导入失败全回滚三类断言都实际执行。

## 已知坑

- WAL 模式未 checkpoint 的写入不在主 `.db` 文件里；裸拷或只搬主文件会丢最后一截写入。恢复时 `-wal` 必须随旧库一起搬走（`DbSnapshot.kt` 的 `applyPendingRestore`）。
- 书源标识会按 `SourceCodec.normalizeSourceId` 归一化；同标识多版本合并时仅胜出版本导入，冲突版本留档；书架 `origin` 可能指向归一化后的源，预览里要暴露合并数量。
- `shelf` 域导出固定带 `bookGroup.json`；只导 `bookshelf.json` 会让导入侧按名字映射分组失效，书全掉进未分组（见 `docs/research/研究-备份导出设计-2026-11-16.md` §8.5）。
- 可选字段为空时整个键不写，不写空串；否则导出导入往返比对会挂（同上 §8.2）。
- 一域为空时导出 `[]` 仍是合法备份，导入不得判「不是可识别的 Legado 备份」（同上 §8.4）。
- 导入按设计把 `scroll_position` 归零、清掉 `paragraph_anchor`/`position_checksum`，往返比对不要拿它当回归（同上 §8.5）。
- 备份 AES 口径与上游手机端一致（密钥取密码 MD5 十六进制前十六个字符，AES/ECB/PKCS5）；不要单独「修正」算法，否则手机备份解不开（`BackupImporter.kt` 的 `BackupAes`）。
- 测试夹具是合成包，不是真机导出包；不得把「合成样本通过」写成真实设备样本已验证（`docs/refactor/B-数据层与规则引擎-施工清单.md` §3.1 B1-3）。
- `KNOWN_BUT_UNSUPPORTED` 与 `BackupStore` 的留档名单必须同源；改一处不改另一处会出现「收下了还报不支持」或反向（同上 §4 B2-4）。
- 桶默认参数、空库启动路径与 `schema` 版本迁移会在 `Database.initialize()` 前被 `LogService.initialize()` 先建库/建表；动初始化顺序先看 `LogService` 与 `DbSnapshot.applyPendingRestore` 的先后。

## 影响面

- 牵动 `product/core/data`（`DatabaseEngine`、`ConnectionPool`、`Schema`、`DbSnapshot`）与 `product/app` 的 DAO（源、书架与进度、替换规则、分组、RSS、订阅、Cookie、归档）；改字段或语义要连读写两侧、旧库样本一起看。
- 入口横跨 `BackupRoutes.kt`、`BackupWebDavRoutes.kt`、`BackupSourceVersionRoutes.kt`、`BackupWebDav.kt` 与前端 `product/web/src/plugins/backup/BackupPage.tsx`；改响应形状要同步 API 契约与前端预览/汇总。
- 恢复流程在每次启动、打开库之前执行；改动会影响所有启动路径、测试夹具与从旧版本升级的用户库。
- 备份兼容面覆盖兄弟项目与上游多种文件名/裸 JSON/旧扁平格式；改导入白名单、留档策略或冲突策略要同时验证老格式与未知条目上报。
