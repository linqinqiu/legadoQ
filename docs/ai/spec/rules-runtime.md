# 规则运行时专项

> 生效: 2026-12-16
> 复核: 2027-03-15

覆盖书源规则求值、JS 沙箱、规则请求通道与书源脚本抓取（`product/app/src/main/kotlin/io/legado/rules/`、`product/app/src/main/kotlin/io/legado/source/`）。只补全局指令没有的领域约束。

## 红线

- 规则求值语义改动（`RuleRunner`、`RuleValue`、正文清洗、兜底等）必须按 `product/docs/rule-regression-guide.md` 走三层验证：单测 → 真实抓取重放 → 新旧 A/B；缺一层不算验证完。
- 不得为过安全测试放宽 JS 沙箱：它是 deny-all 类拦截 + 手写替身白名单 + 墙钟守卫。新增宿主白名单入口必须同时记账、更新 `product/app/src/test/kotlin/io/legado/rules/JavaPackagesEntryBaselineTest.kt` 与 `product/docs/rules-sandbox-audit.md`。
- golden 的 `expected.json` 是人工确认的期望，不是自动录制的当前输出；不得改规则实现去让新 case 通过，也不得顺手更新已有基线（见 `product/app/src/test/kotlin/io/legado/compat/CompatGoldenTest.kt`）。
- 规则请求只能走现有安全通道：SSRF 校验（回环、私网、元数据地址拒绝）、响应上限、逐跳超时与重定向上限；不得在规则侧新开直连或绕过 `validateTarget`。
- `enabledCookieJar=false` 的源不得自动读/写库内 Cookie；显式脚本 `cookie.*` API 与 `loginHeader` 例外（口径见 `docs/sessions/2026-12-15-M2试点-书源Cookie隔离.md`）。
- 触及规则运行时语义、跨领域改动或门禁强度变更时，先按 `docs/ai/01-权限与角色.md` 确认是否需要人批准，未批准不动手。

## 必跑门禁

- 在 `product/` 下跑 `npm run pr`；本机临时目录与 Gradle 入口坑见 `product/docs/facts/runtime.md` 与 `product/docs/facts/gates.md`。
- 规则求值/兼容改动至少加跑：`.\gradlew.bat :app:test --tests "io.legado.compat.CompatGoldenTest" --tests "io.legado.RuleRunnerTest" --tests "io.legado.RuleHttpRedirectTest" --tests "io.legado.RuleHttpGuardTest" --tests "io.legado.RuleUrlScriptsTest" --tests "io.legado.RuleCookieJarToggleTest" --tests "io.legado.SourceRuleContentCompatibilityTest" --tests "io.legado.ContentRefreshHttpTest" --tests "io.legado.TocRefreshHttpTest"`。
- 改沙箱或 JS 桥接加跑：`.\gradlew.bat :app:test --tests "io.legado.JsGuardLimitsTest" --tests "io.legado.JsSandbox*Test" --tests "io.legado.JsCachePackagesBridgeTest" --tests "io.legado.JsEnvironmentBridgeTest" --tests "io.legado.JsSandboxRequestShapeTest" --tests "io.legado.rules.JavaPackagesEntryBaselineTest"`。
- 改模块边界或 `source/` 时手跑 `node tools/verify/feature-boundary-check.mjs` 与 `node tools/verify/architecture-check.mjs`。
- 「绿」指上述用例 0 失败/0 错误，且 A/B 记录写明样本、相同/差异/劣化结果；只有单测绿不算规则语义验证完成。

## 已知坑

- 离线重放夹具必须带 `--rerun-tasks`，否则 Gradle 判 up-to-date 直接跳过；抓取样本不入库（`product/docs/rule-regression-guide.md` §2）。
- A/B 读 `engine.tsv` 的长度是兜底后的长度，不是规则自己取到的长度；「从有内容变成异常」也要当成一种差异比（同上 §5）。
- 沙箱里不要喂十几 MB 的 payload 进 Rhino，会打爆测试 JVM；大输入用例走顶层纯函数（`GzipLimits` 等），见 `product/docs/rules-sandbox-audit.md` §4。
- `JsSandbox.eval` 取最后一个表达式的值；多行或带 `importPackage` 的写法可能回 `null`，先核对判据形状（同上 §4）。
- 所有 `fetchUrl` 调用点必须透传 `cookieJarEnabled()`，`RuleCookieJarToggleTest` 会逐调用点核对；新增调用点要同步这条断言（`product/app/src/main/kotlin/io/legado/rules/RuleHttp.kt`）。
- 已知缺口：`WebViewProxy` 的登录代抓仍无条件收割 `Set-Cookie`（`harvestCookies`），未看 `enabledCookieJar`；`RuleRunner` 内 `JsSourceRunner` 的 `ajax` 未带 `sourceId`。改这两处前先补判据。
- 请求跳转与超时检查不能挪到限速之后；`RuleHttp` 里 `validateTarget` 必须留在发请求前。

## 影响面

- 书源六条链路都会受影响：搜索、详情、目录、正文、RSS/发现、登录与登录 UI；还牵动书源订阅与导入后的规则兼容。
- 同包扩展文件彼此耦合：`RuleRunner` 与 `RuleHttp`、`RuleValue`、`RuleLogin`、`RuleNodeSelection`、`RuleUrlSupport`、`RuleSplit` 等；改动常跨引擎与 infra（`NetworkSecurity`）边界。
- 沙箱改动同时影响脚本抓取、JS 课程/列表规则、`okhttp3` 替身与 Cookie/请求形状；还要看 `WebViewProxy` 的登录回写路径。
- 前端书源编辑器、调试/登录界面、导入预览依赖规则运行结果的字段与错误语义；改语义要同步 API 契约与前端用例。
