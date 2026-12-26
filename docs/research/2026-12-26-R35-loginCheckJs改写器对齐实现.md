# R35：`loginCheckJs` 语义对齐上游（响应改写器）

> 实施方：hermes（接管；codex 两轮未落地）。worktree `codex/login-checkjs-20261226`，基 `17d70ebb`。
> 依据：`product/docs/compatibility.md §6.2`（R27 上游对照取证）与上游 `LegadoTeam/legado@330e606`（`WebBook.kt` 六处同构块、`AnalyzeUrl.kt` 的 `evalJS`、官方源样例 `var strRes = result`）。

## 改动

| 文件 | 改动 |
| --- | --- |
| `product/app/src/main/kotlin/io/legado/rules/JsSandbox.kt` | ① 新增 `evalResponse(script, bindings, execContext)`：与 `eval` 相同，但把脚本返回值的 `statusCode()` 与 `body()` 一并带回（`ResponseEval`）；`evalImpl` 加可选 `rawSink`，`eval` 路径不变。② `toJsValue` 支持把 `RuleRunner.Fetched` 直接转成脚本响应视图（复用既有 `responseView`：`.body()/.statusCode()/.headers()/.cookie()`）。 |
| `product/app/src/main/kotlin/io/legado/rules/RuleLogin.kt` | ① `checkLoginStatus`（方案 B）：对 `loginUrl`（是普通网址时）或 `bookSourceUrl` 取一次探测响应，把 `result` 绑成响应对象；脚本返回 `statusCode()==500` 判登录失效。② 新增 `RuleRunner.applyLoginCheckRewrite`（方案 A）：抓取链路的 `loginCheckJs` 响应改写钩子。 |
| `product/app/src/main/kotlin/io/legado/rules/RuleRunner.kt` | `fetchDetailed` 出口统一调用 `applyLoginCheckRewrite`（所有走 `fetch/fetchUrl/fetchResponse` 的抓取链路共用）。 |
| `product/app/src/test/kotlin/io/legado/LoginCheckRewriteTest.kt` | 新增 6 例回归（见下）。 |

## 语义

- **改写**：仅当源 `loginCheckJs` 非空时生效（未配的源零行为变更、零额外请求）。脚本 `result` = 本次响应对象；返回值是响应对象（有 `body()`/`statusCode()`）→ 用其 body/status 继续后续解析；返回非响应值（如布尔）→ 按原响应继续。
- **登录失效与重试**：改写后 `statusCode()==500` 判登录失效 → 执行一次登录动作（`executeLoginAction(sourceJson, "login()", …)`，失败静默）→ 同参数重发一次；重试后不再判/不再重发（不无限循环）。
- **自递归防护**：`loginCheckJs` 脚本里常写 `java.get/java.connect` 再抓取，用线程本地递归深度旗标（`loginCheckHookDepth`）阻止在改写脚本内部再次触发改写。
- **异常**：脚本抛错由 `evalResponse` 记 `lastError` 并返回空结果，原响应照常使用（不因兼容性钩子打断正常抓取）。
- **`checkLoginStatus`**：探测响应绑定让官方样例首行 `var strRes = result` 可运行；返回值仍按既有布尔/文本口径判（`"true"` 或非空非 `"false"`/`"0"`/不含「未登录」），新增 `statusCode()==500` 直接判未登录；探测失败时退化为不绑 `result`（老行为）。文案仍为「按书源 loginCheckJs 试判为已登录」。
- **与上游的差异**：上游在 `WebBook` 六处各自内联改写并带 `书源登录态缓存` 等逻辑；本仓在统一抓取出口做一次等价改写；上游 `code()`/`StrResponse` 为真对象，本仓沿用「字符串形状响应视图」替身。

## 验证（hermes 实跑）

- `:app:compileKotlin` BUILD SUCCESSFUL。
- `:app:test --tests io.legado.LoginCheckRewriteTest --tests io.legado.RuleLoginGuardTest --tests io.legado.SourceLoginTest` BUILD SUCCESSFUL（2m20s）；XML 计数：LoginCheckRewriteTest **6/6**、RuleLoginGuardTest **3/3**、SourceLoginTest **30/30**，failures=0。
  - LoginCheckRewriteTest 覆盖：`result` 绑定后官方样例式脚本可跑并判已登录；改写后 500 判失效；抓取链路改写生效（body 被替换）；500 → 重试一次并返回第二趟响应（请求数=2）；脚本抛错时原响应不受影响；未配 `loginCheckJs` 零额外请求。
- 兼容回归（`CompatGoldenTest`、`JsResponseCookieTest`、`JsSandboxTest`）见提交前最终结果；`npm run pr` 结果见提交说明。

## 局限

- 无真实登录源真机验证：改写/重试判定只用合成夹具（官方样例脚本形态），真站登录态刷新行为未实测。
- 自动重试依赖源定义 `login()`（`loginUrl` 的 JS）；只配了网址型 `loginUrl` 的源刷新登录只是「打开登录页」动作，重发仍可能 401/500（上游同受此限制，需人工登录）。
- `fetchDetailed` 层统一钩子让所有链路（详情/目录/正文/搜索/发现/RSS/段评/字典）都生效，比上游 6 处更宽；如某链路不希望改写需后续按 source 类型收窄。
- 若源库中查不到该 `sourceId` 的源 JSON（如未入库的临时调试源），钩子跳过（行为同改动前）。
