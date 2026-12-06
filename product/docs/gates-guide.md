# 门禁（tools/verify）怎么跑、怎么接 CI

> `tools/verify/` 顶层 **79 个** `.mjs` 脚本（`retired/` 另有 2 个已退役），其中 47 个是 `*-check.mjs` 判据（数量会漂移，以 `node scripts/run-all-gates.mjs --list` 为准）。
> 它们都是"现量"判据：开真 Chrome 打开真界面量，不打桩、不看快照。这份文档说清它们的分类、怎么在本地跑、CI 里跑哪些。
>
> 数字会随脚本增删漂移。**权威清单永远是 `node scripts/run-all-gates.mjs --list` 的输出**，
> 本文的数字是 2026-10-21 的实测值，对不上时以命令输出为准。
>
> 改的是**规则引擎**（`RuleRunner` / `RuleValue` / 正文清洗 / 兜底）时，先看
> [rule-regression-guide.md](rule-regression-guide.md)：那类改动靠「真实抓取重放 + 新旧 A/B」，
> 这里的浏览器门禁测不到。

## 0. 一条命令跑完全部（**先跑这个**）

```bash
node scripts/run-all-gates.mjs            # 串行跑全部 *-check.mjs（当前 47 个）
node scripts/run-all-gates.mjs --list     # 只列清单
node scripts/run-all-gates.mjs --filter=ui  # 只跑名字含 ui 的
```

串行、失败继续、最后汇总，产物落在 `tools/verify/out/gates-<时间戳>.json`。

**为什么必须有这条命令**：CI 里用通配符 `*-check.mjs` 扫，但本地从来没人跑过全部。
2026-10-21 第一次跑，**47 个里 12 个红** —— 其中大部分红了很久，没人知道。
门禁一直红着的代价比没有门禁更大：它会训练所有人忽略 CI 的红。

**跑一次约 22 分钟**（最慢的 `subscription-check` 275 秒、`reading-log-check` 142 秒）。

## 1. 分类（别一股脑全跑）

| 类别 | 数量 | 特征 | 何时跑 |
|---|---|---|---|
| **冒烟三件套** | 3 | 快、覆盖面大、不依赖具体书源 | 每次 push / PR |
| **离线治理** | 3 | `action-pins-check` / `distribution-license-check` / `doc-hygiene-check`：只读仓库文件，不碰服务/浏览器 | 每次 push / PR |
| **真浏览器门禁** | 34 | 需 Chrome + 服务在跑，单个 10~275 秒 | main 推送 / 发版前 |
| **普查类** | 若干 | 只产出数据（`*-census.mjs` / `snapshot*`），不是判据 | 需要数据时手动跑 |
| **诊断类** | 若干 | 排查问题用，无断言 | 出问题时手动跑 |
| **退役** | 2 | 被测对象已删除，放在 `tools/verify/retired/` | 永不跑（留作历史） |

顶层 `80` 个脚本里 **57 个需要服务在跑**（引用 `BASE`）、**45 个会拉起真浏览器**
（`puppeteer.launch`）；只看 45 个 `*-check.mjs` 判据则是 **42 个要服务**、**34 个要浏览器**。
所以不能全塞进 CI。

## 2. 冒烟三件套（发布红线）

```bash
# 前置：服务在跑
npm start

# 1) 版本号单一来源 + 前端产物一致 + 顶栏版本可读
node tools/verify/version-check.mjs          # 17 项

# 2) 端到端：搜索→详情→目录→正文→净化（会真的联网打书源）
node tools/verify/selfcheck.mjs              # 34 项

# 3) 开源卫生：无个人路径 / 无说谎文档 / 端点不悬空
node tools/verify/opensource-hygiene-check.mjs   # 11 项

# 4) 供应链：Actions 全部钉 40 位 SHA + dependabot 在位（离线，不需要服务）
node tools/verify/action-pins-check.mjs         # 6 项

# 5) 分发合规：jar / 镜像 / 桌面包随附 GPL-3.0 正文与源码出处（离线；构建过才有产物层判据）
node tools/verify/distribution-license-check.mjs   # 11 项

# 6) 文档卫生：文档进索引 / 目录进 STRUCTURE / 根目录白名单 / 非快照区相对链接可达（离线）
node tools/verify/doc-hygiene-check.mjs            # 5 项（根目录散 log、product/tmp 膨胀只报不计红）
```

前三条都绿 = 可以发版；第 4、5、6 条是**结构判据**（防 `uses:` 被改回可移动标签、防发行产物丢许可证、
防文档不再被索引），离线即跑，CI 在 `smoke` job 里排在开源卫生之后；`doc-hygiene-check` 另挂在
`contract.yml` 的 structure-gate（与目录深度同一 job，PR 就拦）。

### 2.1 前端体积预算（`bundle-budget-check.mjs`）

唯一的"读构建产物、不联网、不需要服务在跑"的判据，所以单列。前置：先 `npm --prefix web run build`。

```bash
npm --prefix web run budget         # = node tools/verify/bundle-budget-check.mjs
```

量三类 gzip 字节（Node `zlib.gzipSync`，与 vite 构建日志同源），超上限即 FAIL：

- **入口 JS**：`index.html` 直接引用的 JS —— 首屏必下。路由拆包（2026-11-24）就盯它：单包 2.05 MB → 拆后 ~600 KB。
- **全部 JS**：`dist/assets` 下所有 JS 之和（含惰性 chunk）。
- **全部 CSS**：`dist/assets` 下所有 CSS 之和。

上限在 `tools/verify/baselines/bundle-budget.json`（和别的参照物一样进版本库，别放 gitignore 的 `out/`），是**棘轮**：优化后只许调低；要调高必须在提交说明里写清多的字节值在哪。脚本末尾带反向对照（`SELF TEST` 三条）——用假数据把判据逐一打红，确认不是永远 PASS 的空壳。

CI 接线：`ci.yml` 的 `web-check`（build 之后）与 `build-jar.yml` 的 `build`（build 之后）各跑一次；`gates.yml` 的 `full` job 用通配符自动收。`run-all-gates.mjs` 也会自动收，但**它不负责构建**，跑全量前先自己 build，否则这条会因缺 `dist` 报前置不满足。

## 3. CI 里跑哪些（`.github/workflows/gates.yml`）

| Job | 触发 | 跑什么 |
|---|---|---|
| `smoke` | push to main / 手动 | 上面五条（含两条离线门禁） |
| `full` | 手动（`full=true`）/ release | 全部 `*-check.mjs`，串行，跑完汇总 |

**CI 红了先看注解，别先猜**：`build-jar` 的「Run Web & Server Verification Tests」与 `smoke` 的
「构建前端与 jar」两个高风险 step 后面各挂了一个 `if: failure()` 的 `tools/verify/ci-failure-report.mjs`。
它把失败用例（扫 `app/build/test-results/**/*.xml` 的 `<failure>`/`<error>`）与 tee 下来的日志尾巴
逐条打成 `::error::` 注解。注解在 `GET /repos/{owner}/{repo}/check-runs/{id}/annotations` 里**不用 token
就能读**——这是「jobs API 只有一句 exit code 1、日志接口未登录 403」时唯一能看到失败原因的通道。
脚本只在 `GITHUB_ACTIONS=true` 时工作，本地是 SKIP，且永远以 0 退出（它自己红会盖住真原因）。

**为什么 `selfcheck` 设 `continue-on-error`**：它真的联网打书源站，
CI 出口 IP 常被限流或墙掉。红了不代表产品坏 —— 但**必须看日志**，
因为也可能是产品真坏了。这一条不阻塞合并，但也不该被忽略。

## 4. 本地全量跑

```bash
# 服务必须在跑
for f in tools/verify/*-check.mjs tools/verify/selfcheck.mjs; do
  case "$f" in
    *census*|*snapshot*|*report*) continue ;;
  esac
  echo "──── $f ────"
  node "$f" || echo "FAILED: $f"
done
```

**一律串行**：多个门禁会抢同一个 Chrome profile 与同一个实例的探针数据。

## 5. 环境变量

| 变量 | 用途 |
|---|---|
| `LEGADO_CHROME` | 指定 Chrome 路径（`env.mjs` 会自动探测 Windows/macOS/Linux） |
| `LEGADO_BASE_URL` | 对着隔离实例跑（默认 `http://127.0.0.1:1234`） |
| `LEGADO_VERIFY_OUT` | 截图与产物目录（默认 `tools/verify/out`） |
| `LEGADO_VERIFY_TMP` | 临时目录 |

## 6. 修过的判据 bug

门禁本身也会错。以下是**已修的真误报**。

### 6.1 `selfcheck` 把"没有本地书"判成产品坏了

原判据：`shelf.some(b => b.source_id === 'loc_book')` —— 要求书架上**必须有本地书**。

问题：那取决于用户导没导入过，是**环境状态**不是产品事实。在没有本地书的库上必然红。

改成：只验"自检全程没有增删书架条目"（比较前后条数）。这才是"不碰用户数据"的正确表达。

### 6.2 `opensource-hygiene-check` 看不懂嵌套路由

原逻辑：在 Kotlin 源码里找 `"<路径>"` 字符串字面量。

问题：嵌套路由是**分段**写的 —— `route("agent") { get("/manifest") }`，
源码里根本没有字符串 `"/agent/manifest"`。于是 `/api/agent/manifest` 被误判成"悬空"，
等于**逼着文档不敢写嵌套端点**。

改成：先收集每层 `route(...)` 的段与每条 `get/post/...` 的路径，组合出真实端点再比对。

### 6.3 全量跑一遍才暴露的 12 个红（2026-10-21）

第一次把 47 个门禁在本地串行跑完：**35/47 通过，12 个红**。按性质分四类：

| 类别 | 门禁 | 真相 | 处理 |
|---|---|---|---|
| **前置没做** | `desktop-check`、`package-check` | 产物没构建 | 跑 `package.mjs` / `package-desktop.mjs` 后全过 |
| **过期门禁** | `next-mount-check`、`next-ui-check` | `/next/` 架构已删（404，`.grid-cards`/`.md-list` 等 class 一个都不存在） | 移到 `tools/verify/retired/` |
| **判据写错** | `cache-range-check`、`source-health-check`、`explore-empty-check`、`source-editor-check`、`webview-*-check` | 见下 | 改判据 |
| **外部漂移** | `media-reader-check` | 外部音频站搜不出书 | 改判 NOTE（跳过） |
| **已修** | `stalled-client-check` | 停读客户端能让 `/healthz` 卡住（任务 #36） | 2026-11-17 换 Netty 引擎（非阻塞写）后 24 档与 60 档全绿，见 §6.3.3 |

### 6.3.1 `stalled-client-check` 的实测台阶（2026-10-28，0.1.7 复测）

这条门禁要求"24 个停读对端下，/healthz 仍能在 2 秒内答完"。复测结论有三条：

- **不是 0.1.7 的回归。** 同一个门禁对着 0.1.6 的 fat jar（独立数据目录、全新进程）跑，也是
  15 秒超时，甚至连"造出 24 个停读连接"这步都只造出 10 个 —— 后面的连接连响应头都收不到。
- **台阶在 10 个上下，不在 24。** 逐级加压（0/8/12/16/24/40/48）测下来：8 个停读对端时
  /healthz 仍是 10ms 级；到 12 个开始出现 3 秒以上，24 个时直接 15 秒超时。两个版本、
  两套数据目录都是这个形状。
- **调大 `Dispatchers.IO` 并行度不解决。** 用 `-Dkotlinx.coroutines.io.parallelism=512`
  起同版本 jar，24 个停读对端下 /healthz 仍是 15 秒超时；`jstack` 里同时只有 9~24 条线程卡在
  `SocketDispatcher.write0`，其余 30 多条工作线程是空闲的。说明瓶颈不在"线程不够"，
  而是 CIO 的阻塞写把连接处理/接纳这条路拖住了 —— 这正是任务 #36 要根治的地方。

门禁本身保持原判据（它描述的是**目标**，不是现状），红着如实记录；修的时候要么给响应写加超时，
要么换非阻塞写的引擎（Netty），都属于改运行时的活儿，单独排期。

> **上面第三条已被 2026-11-16 的实测推翻一半**：同一天在 24 个停读对端下把
> `Dispatchers.IO` 并行度抬到 200，`/healthz` 从 15 秒回到 0.6 秒。0.1.7 那次
> `-Dkotlinx.coroutines.io.parallelism=512` 为什么没见效，没有再追（两次的门禁版本与
> 服务状态不同），以最新实测为准。见 §6.3.2。

### 6.3.2 `stalled-client-check` 的现状（2026-11-16 实跑）

口径：`legado-0.2.42-all.jar` 独立进程、临时数据目录、`LEGADO_BASE_URL=http://127.0.0.1:1235`，
`LEGADO_IO_PARALLELISM` 默认 200。

| 阶段 | `/healthz` | `/api/sources` | 卡在写上的线程 |
| --- | ---: | ---: | ---: |
| 基线（无停读） | 12 ms | 472 ms | — |
| 24 个停读对端 | **824 ms** | 2202 ms | 24 / 38 |
| 再叠 36 个（共 60） | 4549 ms | 2743 ms | 60 / 107 |
| 对端全部撤掉 | 8 ms | — | — |

**结论：24 档（门禁判据）已绿；60 档仍明显降级**，因为 CIO 的写是**每条连接一条线程的阻塞写**，
并行度只是把天花板抬高，抬不到无限。

**「给响应写加超时」这条在应用层走不通（已实测，别再重试）**：
在 `BundledAssets.respond` 里把 `respondBytes` 放进子协程、`withTimeoutOrNull(1000)` 之后
`cancel` 这个 call 的 `Job`，24 个停读对端下 1.5 秒后 `jstack` 里**仍有 24 条线程卡在
`SocketDispatcher.write0`**；单连接实验里对端停读 3.5 秒再恢复读取，**仍完整收到 1,000,320 字节**、
连接没被关掉。原因是阻塞写发生在 CIO 的**每连接 writer loop** 上，它不属于 call 的协程树 ——
取消 call 既不会中断 `write0`，也不会关掉 socket。真要在应用层做，只能拿到 `SocketChannel`
直接 `close()`，而 Ktor 3.4.3 没有把这个对象暴露给 `ApplicationCall`（`CIOApplicationCall`
只有 request/response 两个字段，response 里只有 `ByteWriteChannel`）。

**剩下的根治路径只有两条**：① 换 Netty 等非阻塞写引擎 —— **已于 2026-11-17 落地，见 §6.3.3**；
② 等上游给 CIO 的 writer loop 加写超时（不再需要，CIO 依赖已留作对照实验，见 `build.gradle` 注释）。

### 6.3.3 换 Netty 引擎之后（2026-11-17 实跑，已修）

口径与 §6.3.2 相同（`legado-0.2.42-all.jar` 独立进程、临时数据目录），
唯一差别是引擎：`Application.kt` 的 `embeddedServer(CIO, …)` 换成 `embeddedServer(Netty, …)`，
`build.gradle` 加 `io.ktor:ktor-server-netty:3.4.3`。

```
PASS 基线：轻请求本身是快的              — /healthz 5ms · /api/sources 35ms
PASS 停读客户端不许把轻请求拖慢到不可用     — 4ms（基线 5ms）
PASS 停读客户端不许让数据库读接口饿死       — 9ms（基线 35ms）
PASS 客户端全部撤掉之后服务立刻恢复正常     — 5ms
NOTE 归因：0 / 3 条工作线程此刻卡在 socket 写上（24 个对端停读）
NOTE 60 个停读对端：/healthz 4ms · /api/sources 3ms · 卡在写上的线程 0 / 3
stalled-client-check: PASS 6 / FAIL 0
```

**两个关键差别**：① 卡在 `SocketDispatcher.write0` 上的线程从 24 条变成 **0** —— Netty 的写是非阻塞的，
对端不读只让那一路停在"可写未就绪"；② 停读对端这次**都读到了 65495 字节**才停手
（CIO 时最多 8192B，甚至 0B），说明响应真的发出去了，只是对端不再收。

**同时纠正 §6.3.2 的一条**：那份表里"24 个停读对端 → 824ms"今天复现不出来 ——
同一版本、同一条门禁，2026-11-16 与 11-17 两次实跑都是 **15045ms / 15036ms**（正好撞满门禁自己的 15 秒超时）。
抬并行度只是把天花板抬高，挡不住"一条停读连接钉死一条线程"这件事本身；以 §6.3.3 的 Netty 结果为准。

### 6.4 五个"判据写错"的具体错法（值得记，都是同类）

**① `cache-range-check`：以为打开抽屉就能看到档位区**

档位网格在目录抽屉的**页脚**里，而页脚默认**折叠**（只露一行「离线缓存 · 这本书」）。
"打开抽屉"不等于"看到档位区"，还得再展开页脚。产品没坏，是判据少了一步。

**② `source-health-check`：把"抓到 running 那一瞬"当成必要条件**

```js
ran.sawRunning && (ran.sawStop || header.includes('本轮检测'))   // 错
```
两条 `.test` 源 0.1 秒就扫完，轮询根本来不及捕捉 `正在并发探测` 那一帧，
于是 `sawRunning=false` ⇒ 必然红。**这与它自己上一行的注释是矛盾的**
（注释写着"轮询必须比它更快，否则会把一个正常的功能判成缺失"）。
改成三者有其一即可：`sawRunning || sawStop || header.includes('本轮检测')`。

**③ `explore-empty-check`：点错了选择器**

发现页有**两个** Select：左边「按分组筛选」、右边「搜索并选择发现页书源」。
判据点 `.explore-source-picker .ui-select-trigger` —— 那是**第一个**命中，分组选择器。
搜索词填进分组框，源选项列表自然为空（实测候选 `[]`）。
改成按 `ariaLabel` / `:not(.explore-group-select)` 精确定位。

**④ `source-editor-check`：用旧 DOM 句柄点按钮**

```js
for (const btn of await p.$$('...')) { if (...) { await btn.click(); break } }   // 错
```
选中行之后 React 会重渲染页头，`p.$$()` 拿到的句柄指向**已被卸载的旧节点**，
`btn.click()` 静默无效（实测：`dialog` 一个都没弹，删除请求根本没发）。
必须在页面里**现查现点**：`page.evaluate(() => { ...querySelector... .click() })`。

**⑤ `webview-*-check`：写死绝对路径**

```js
const require = createRequire('E:/legado/product/web/package.json')   // 错
```
旧目录名 + 某台机器的盘符。换机器 / 改目录名就 `MODULE_NOT_FOUND`，门禁直接崩。
改成从 `import.meta.url` 推仓库根。

### 6.5 一条通用教训

这五个错法有个共同点：**判据在描述"实现细节"，而不是"用户能看到的行为"**。

- 盯 `.cache-range-btn-grid` 在不在 → 应该盯"档位区可见"
- 盯 `sawRunning` 这一帧 → 应该盯"体检真的跑起来了"
- 盯"第几个 `.ui-select-trigger`" → 应该盯"选源控件选得出番茄源"
- 盯 `p.$$` 句柄 → 应该盯"删除按钮点得动"
- 盯某个盘符路径 → 应该盯"仓库里那个文件"

写新门禁时先问：**这条判据在说什么坏了？用户能感觉到吗？** 感觉不到就是在测实现。

### 6.6 环境敏感门禁：该 NOTE 就 NOTE

`media-reader-check` 靠 `https://m.lrts.me/` 能不能搜出书。站点改版 / 反爬 / 下线
都会让它失败 —— 那不是本产品坏了。这种情况**记 NOTE（跳过）而不是 FAIL**，
让"没测到"与"测了但坏了"分开。

真坏了的部分（能搜到书、但界面没渲染成播放器）仍然会红 —— 那才是产品问题。

## 7. 加一个新门禁时

1. 放 `tools/verify/<name>-check.mjs`，命名带 `-check` 后缀才会被 CI 的 full job 收进去；
2. 用 `env.mjs` 的 `ROOT` / `BASE` / `launchOptions()`，**不要硬编码路径或 Chrome 位置**；
3. 输出格式对齐现有的：`PASS/FAIL/NOTE` + 末尾一行汇总 `xxx-check: PASS n / FAIL m`；
4. 退出码：有 FAIL 就 `process.exit(1)`；
5. 需要联网的标 `continue-on-error`，并在注释里写明"红了可能是网络不是产品"；
6. **写完先跑 `node scripts/run-all-gates.mjs --filter=<你的名字>`**，
   再跑一次全量确认没把别人搞红。

### 7.1 三个"别这么写"

| 别写 | 改写成 |
|---|---|
| `p.$$(...)` 拿句柄再 `btn.click()` | `page.evaluate(() => document.querySelector(...).click())`（现查现点，避开 React 重渲染后的失效句柄） |
| 用固定 `sleep(1500)` 等异步结果 | `page.waitForFunction(...)` / `waitForSelector(...)`（等条件，不猜时间） |
| 点"第一个匹配的选择器" | 用 `aria-label` / `:not(...)` 精确定位（页面上常有多个同类控件） |

### 7.2 判据该盯什么

**盯用户能感觉到的行为，不盯实现细节。**

| 盯实现（会误报） | 盯行为（可靠） |
|---|---|
| `.cache-range-btn-grid` 在不在 | 档位区可见、只剩两档 |
| `sawRunning` 这一帧 | 体检真的跑起来了（running / 停止键 / 跑完结论，有其一） |
| "第几个 `.ui-select-trigger`" | 选源控件选得出番茄源 |
| `p.$$` 句柄点得动 | 删除按钮点得动、行真的消失 |
| 某个盘符路径 | 仓库里那个文件 |

写之前先问：**这条判据在说什么坏了？用户能感觉到吗？** 感觉不到就是在测实现。

## 8. 判据的设计原则（从现有脚本读出来的）

- **现量，不打桩**：真开浏览器、真打接口。
- **反向对照**：不只验"对的能过"，还要验"错的会红"（如 `ApiCatalog.test.ts` 里
  "假端点、漏端点、write 说谎都必须被逮住"）。
- **不写死会变的数字**：书源条数、规则条数这类"读库与接口一致"即可，
  写死历史数字等于替用户数据下结论。
- **区分"规则写坏了"与"站点没内容"**：前者报错，后者正常返回空。
- **环境敏感就 NOTE**：外部站点改版不该让 CI 红（见 §6.6）。
- **过期就退役**：被测对象已删除的门禁移到 `tools/verify/retired/`，
  别留在 `*-check.mjs` 里一直红（见 §6.3）。
