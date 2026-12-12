# legadoQ API 参考

> 版本：0.5.0 · 端点数：187 · 生成时间：2026-12-12
> 本文由 `node scripts/gen-api-reference.mjs` 从 `app/src/main/resources/agent-api.json` 生成；
> 那份 JSON 就是 `GET /api/catalog` 吐出去的契约，以此为准，不要在手写正文里改端点。

## 连接

- Base URL：`http://127.0.0.1:1234`
- 认证：默认不设身份；显式设置 LEGADO_ACCESS_TOKEN 后，非回环来源必须带 Authorization: Bearer <token> 或 ?token=<token>。写操作（write=true）从浏览器发起必须带与 Host 同源的 Origin 头；本机脚本或 AI 客户端不带 Origin 时放行。唯一反向例外是 WebSocket：那条把「没有 Origin」当作跨站拒掉。把 LEGADO_HOST 改成 0.0.0.0 等于把整个库的写权限交给局域网。
- Content-Type：`application/json; charset=utf-8`
- 错误：失败一律是非 2xx + {"code":..., "message":...}；message 是给人看的一句中文，可以直接显示或据此改动作

## 端点分组

| 分组 | 条数 |
|---|---:|
| 目录 | 1 |
| 系统 | 11 |
| 书源 | 13 |
| 登录与凭据 | 15 |
| 发现页 | 3 |
| 内置浏览器 | 17 |
| 搜索 | 2 |
| 书源订阅 | 5 |
| 备份 | 12 |
| RSS | 7 |
| 阅读 | 7 |
| 净化规则 | 10 |
| 书架 | 14 |
| 分章规则 | 7 |
| 离线缓存 | 5 |
| 图片与媒体 | 6 |
| 进度与笔记 | 11 |
| 朗读 | 9 |
| 反馈 | 2 |
| 研发 | 30 |
| **合计** | **187** |

## 目录（1）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/catalog` | 否 | 就是这份机器可读契约；version 字段回的是当前运行的构建号 |

## 系统（11）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/server` | 否 | 服务现在绑在哪个主机与端口（界面上那个「服务端口」就是它） |
| PUT | `/api/server/port` | 是 | 改监听端口：写进包目录下的 port.txt，下次启动生效；请求体：port=1–65535 |
| GET | `/api/logs` | 否 | 读运行日志（界面「运行日志」那一档同源；书源规则失败、图片取不到都记在这里）；query：category=可选，按类别筛，level=可选，按级别筛，limit=默认 200 |
| DELETE | `/api/logs` | 是 | 清空运行日志（界面「运行日志」那一档上的清空按钮走的也是这条） |
| GET | `/api/diagnostics` | 否 | 进程内运行指标快照。两层：①按书源聚合的调用/失败/超时/命中与平均耗时（前 50 源），回答"哪个源慢"；②按阶段聚合的 calls/failures/avg/max，回答"慢在站点还是慢在脚本"——阶段为 search / explore / details / toc / content / js / http / rate（rate 是每源并发率的排队等待）。纯内存累计，重启清零 |
| GET | `/api/about` | 否 | 「关于」那三样：名字、版本、发布仓库（版本只有一个来源，界面不写死） |
| POST | `/api/about/update-check` | 是 | 去发布页看有没有新版本（这一步要出网，所以它过同源写门） |
| GET | `/api/changelog` | 否 | 随包那份更新日志的 Markdown 原文（Content-Type 是 text/markdown，不是 JSON） |
| GET | `/api/ui-prefs` | 否 | 读回服务端保存的全部界面偏好（壁纸、阅读设置、首启免责声明确认等）。偏好按数据目录存、不按浏览器 origin 存，所以界面里改端口不会丢。 |
| PUT | `/api/ui-prefs/{key}` | 是 | 保存一个界面偏好（覆盖同名 key）。请求体就是该 key 的 JSON 值本身，不是 { value: … } 包装对象：对象、数组、字符串、数字、布尔都原样保存。；请求体：该 key 的 JSON 值本身，序列化后 ≤ 32KB；key 仅小写字母/数字/连字符/下划线/点，1~64 位 |
| DELETE | `/api/ui-prefs/{key}` | 是 | 删掉一个界面偏好（界面「恢复默认」用）。幂等：key 本来不存在也回 204。 |

## 书源（13）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/sources` | 否 | 书源列表（投影，不载完整规则 JSON）；query：q=可选，按名称或地址子串筛，忽略大小写 |
| POST | `/api/sources/batch` | 是 | 一批源一起做整理动作（启用 / 停用 / 删除 / 改分组 / 贴分组标签），一次事务；请求体：action=enable \| disable \| delete \| set_group \| tag_group \| untag_group，ids=["书源地址"]，group=分组名（set_group / tag_group 必填） |
| POST | `/api/sources/health-check` | 是 | 健康体检：阻塞式长任务（并发 16、单个默认 5 秒超时），跑完才回，没有进度流。不给 ids 就只体检启用中的源；请求体：ids=可选，timeoutMs=默认 5000，夹在 1000–10000，keyword=可选，用什么词去搜 |
| GET | `/api/sources/export` | 否 | 导出书源（不给 id 就是全部）；query：id=可选，可重复；只导点名的这几条 |
| POST | `/api/sources/import` | 是 | 一批导入（手机备份里那种字符串数组）；请求体：sources=["每份是书源 JSON 字符串"]，overwrite=服务端不看这个字段：导入永远是按 id 覆盖式 upsert（已在库的保留本机启用/停用选择），别指望 false 能跳过同名 |
| PUT | `/api/sources/order` | 是 | 存一份自定义排序（整串 id 的次序）；请求体：ids=["按你想要的顺序排好的书源地址"] |
| DELETE | `/api/sources/order` | 是 | 清掉自定义排序，回到按名称排（无请求体） |
| GET | `/api/sources/{id}` | 否 | 取一份书源（id 是剥掉 # 注解的书源地址） |
| PUT | `/api/sources/{id}` | 是 | 新建或覆盖一份书源；路径里的 id 不作数，以体里 json 的 bookSourceUrl 为准；请求体：json=整份书源 JSON 字符串，version=可选；给了就防并发改写，版本不符回 409 version_conflict |
| DELETE | `/api/sources/{id}` | 是 | 删一份书源（登录凭据按域共享，不连带清掉别的源的 Cookie） |
| POST | `/api/sources/{id}/validate` | 是 | 结构校验，不落库：可带草稿 json 校验编辑器里未保存的内容；请求体：json=可选；不给就校验库里那一份 |
| GET | `/api/sources/{id}/debug` | 否 | SSE 逐阶段调试（结构 / 搜索 / 详情 / 目录 / 正文），每步给取到什么、为什么失败；query：keyword=默认「测试」，bookUrl=可指定从哪本书往下走，chapterIndex=从第几章取正文 |
| POST | `/api/sources/{id}/dict` | 否 | 字典规则查询（上游 dictRule）：选中文字 → urlRule 的 {{key}} → showRule，返回展开后的结果；该书源没配 dictRule 时返回 no_dict_rule 错误。只读、不落库，出站 fetch 仍过 SSRF 闸门；请求体：text=要查字典的选中文字 |

## 登录与凭据（15）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/cookies` | 否 | 全部登录凭据的域名清单（只回域名与键名，不回值）。分两层：库里的持久凭据 + 本次会话的内存凭据（重启即失效、不进备份包）；整条 Cookie 头超过 4096 字符时，最久没更新的键不会被发出，列在 droppedKeys 里。 |
| GET | `/api/cookies/detail` | 否 | 读某一个域的凭据原文（编辑前回填用；列表接口故意不回值）；query：u=要读的那个地址或域 |
| DELETE | `/api/cookies` | 是 | 撤掉某个域的全部凭据；query：url=要清的那个地址或域 |
| POST | `/api/cookies` | 是 | 写入某个域的凭据（按注册域归桶，同名键覆盖、其余保留，与书源登录弹层同一条落库路径）；请求体：url=站点地址或裸域名，cookie=k=v; k2=v2（也接受 Cookie-Editor 的 JSON 导出） |
| GET | `/api/sources/{id}/login-ui` | 否 | 这本书源要求的登录表单：v1 是静态行，v2 是脚本首屏渲染结果（失败时 loginUiError 说明原因） |
| POST | `/api/sources/{id}/login-ui/render` | 是 | 按 loginUi(state) 渲染 v2 登录界面的一屏（动作返回新 state 后用它换屏）；请求体：state=脚本给的界面状态 JSON，默认 {} |
| POST | `/api/sources/{id}/login-ui/action` | 是 | 分发 v2 登录界面里的按钮动作（loginAction(action,state,form)），返回命令对象；请求体：action=动作名，state=当前界面状态，form={"字段key":"填好的值"}，browserCompleted=可选，本地页面是否已展示并回传，browserBody=可选，回传的整页 HTML |
| POST | `/api/sources/{id}/login-info` | 是 | 存登录填写项 / 请求头 / 书源变量；请求体：loginInfo={"键":"值"}，loginHeader=可选整串，sourceVariable=可选 |
| DELETE | `/api/sources/{id}/login-info` | 是 | 清掉这本书源存的登录填写项 |
| POST | `/api/sources/{id}/login-header` | 是 | 存一份登录请求头；请求体：loginHeader=整串头，给 null 即清除 |
| POST | `/api/sources/{id}/login-cookie` | 是 | 直接灌 Cookie（按注册域入库，会先归一化成 k1=v1; k2=v2 并剥掉 Path/HttpOnly 这类指令属性）；请求体：cookie=整串，url=可指定挂到哪个域 |
| DELETE | `/api/sources/{id}/login-header` | 是 | 清掉这本书源存的登录请求头 |
| POST | `/api/sources/{id}/login-action` | 是 | 执行书源自定义的登录动作（v1 loginUi 里的按钮规则，或整段 login() 脚本）；请求体：action=规则原文，loginData={"表单字段":"填好的值"}，isLongClick=是否长按，browserCompleted=本地页面是否已展示并回传，browserBody=回传的整页 HTML |
| GET | `/api/sources/{id}/login-check` | 否 | 登录态检查：配了 loginCheckJs 才可能 verified=true，否则只回答「有/无凭据」，不假装能判定登录有效 |
| GET | `/api/sources/{id}/credential` | 否 | 某个地址所在注册域上到底有没有凭据（界面用它把「要登录」和「站点确实没内容」分开）；query：u=必填，要查哪个地址所在域 |

## 发现页（3）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/sources/{id}/explore` | 否 | 这一家书源的发现页分栏；supportsPaging 说这一栏吃不吃页码（服务端按规则写法静态判，不执行书源代码） |
| GET | `/api/explore/sources` | 否 | 配了发现页（exploreUrl）的书源清单 |
| POST | `/api/explore` | 是 | 取某一栏某一页的书（它过同源写门，所以本机脚本要**不带 Origin**才放行）；请求体：sourceId=书源地址，url=栏目地址（可含 {{page}} 或 <a,b> 翻页段），page=默认 1 |

## 内置浏览器（17）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| POST | `/api/sources/{id}/browser/session` | 是 | 开一个内置浏览器会话（服务端反代目标站），回一次性令牌；界面那侧 iframe 走 opaque origin，不开 allow-same-origin |
| DELETE | `/api/sources/{id}/browser/session` | 是 | 关掉内置浏览器会话 |
| GET | `/api/sources/{id}/browser/cookies` | 否 | 内置浏览器会话里已抓到的 Cookie |
| DELETE | `/api/sources/{id}/browser/cookies` | 是 | 清掉内置浏览器会话里某个域的 Cookie；query：u=要清哪个域 |
| POST | `/api/sources/{id}/browser/external-login` | 是 | 拉起这台机器上的真浏览器登录（Chrome/Edge，独立临时 profile） |
| GET | `/api/sources/{id}/browser/external-login` | 否 | 查真浏览器登录的状态（进程还在不在、看到几个域） |
| POST | `/api/sources/{id}/browser/external-login/capture` | 是 | 从真浏览器的临时 profile 里把 Cookie 收进库 |
| DELETE | `/api/sources/{id}/browser/external-login` | 是 | 结束真浏览器登录并清临时 profile |
| GET | `/api/sources/{id}/browser/page` | 否 | 经服务端代理取目标站的一页（带上这一会话已落地的 Cookie 与 Referer）；query：t=必填，session 发的那枚令牌，u=必填，要打开的地址，charset=回包字符集按上游 Content-Type |
| POST | `/api/sources/{id}/browser/inline` | 是 | 在内置浏览器里以脚本方式提交（登录表单常见），回一个可接着读的资源键；请求体：字段=见 SourceLoginActionRequest |
| GET | `/api/sources/{id}/browser/res` | 否 | 取这一页的子资源（图片 / CSS / XHR），方法、请求体与 Content-Type 原样透传；query：t=令牌，u=资源地址 |
| POST | `/api/sources/{id}/browser/res` | 否 | 同上：以 POST 取/提交子资源；query：t=令牌，u=资源地址 |
| PUT | `/api/sources/{id}/browser/res` | 否 | 同上：以 PUT 提交子资源；query：t=令牌，u=资源地址 |
| PATCH | `/api/sources/{id}/browser/res` | 否 | 同上：以 PATCH 提交子资源；query：t=令牌，u=资源地址 |
| DELETE | `/api/sources/{id}/browser/res` | 否 | 同上：以 DELETE 提交子资源；query：t=令牌，u=资源地址 |
| GET | `/api/sources/{id}/browser/submit` | 否 | 以 GET 方式提交登录表单：除 t 与 u 之外的 query 参数都当作表单字段值，拼到 u 后面发给目标站。门是 session 令牌 t，不是 Origin；query：t=令牌，u=表单动作地址，字段名=当作表单值 |
| POST | `/api/sources/{id}/browser/submit` | 否 | 以 POST 提交登录表单：请求体与 Content-Type 原样转给目标站。门同样是令牌 t（外加 u），这条不看 Origin；query：t=令牌，u=表单动作地址 |

## 搜索（2）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| POST | `/api/search` | 是 | 同步搜索：全部完成或达到整批预算时返回，截断以 X-Search-Truncated/Completed/Total 响应头标明（流式版本是 WS /api/search/stream）；请求体：keyword=书名或作者，sourceIds=不给就是全库启用源 |
| WS | `/api/search/stream` | 否 | 流式搜索：连上后逐源推结果，慢源不必等全库。它与其余 HTTP 条目的反差在于**没带 Origin 会被拒**（本机脚本得自己发一个 Origin: http://127.0.0.1:1234） |

## 书源订阅（5）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/subscriptions` | 否 | 书源订阅地址清单（订阅的是「一批书源的下载地址」，跟 RSS 订阅不是一回事） |
| POST | `/api/subscriptions` | 是 | 加一个书源订阅地址；请求体：url=订阅地址，enabled=默认 true |
| DELETE | `/api/subscriptions/{id}` | 是 | 删掉一个订阅（id 是数字主键，不是地址） |
| POST | `/api/subscriptions/{id}/update` | 是 | 立刻更新这一个订阅（去抓那个地址，把拿到的书源入库） |
| POST | `/api/subscriptions/update` | 是 | 更新所有启用的订阅 |

## 备份（12）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/backup/export` | 否 | 导出备份包（zip）。默认 all 为六个原生域（含阅读进度与书源订阅）；单域为 source·replaceRule·group·rss·shelf·subscription。显式 recovery 另含个性化留档、源版本证据及校验清单，恢复须按模块确认，不激活历史源。不含封面、本地书或完整数据库；留档可能含私密配置 |
| POST | `/api/backup/webdav/list` | 是 | 手动列出公网 HTTPS WebDAV 目录中本产品生成的迁移包；凭据仅当次使用，不持久化，不跟随重定向，暂不支持 NAS 私网。须同源；请求体：url=HTTPS 目录地址，不含凭据、查询或片段，username=可选，password=可选 |
| POST | `/api/backup/webdav/upload` | 是 | 导出含留档的迁移包到临时文件并 PUT 到公网 HTTPS WebDAV，以唯一文件名和 If-None-Match:* 请求不覆盖；随后 GET 回读核对大小与 SHA-256，才报告成功。最多64MiB；失败可能留有远端文件，不自动删除。须同源；请求体：url=HTTPS 目录地址，username=可选，password=可选 |
| POST | `/api/backup/webdav/pull` | 是 | 从公网 HTTPS WebDAV 拉取本产品迁移包，按文件名 SHA-256 校验后返回 ZIP 字节。仅传输，不自动恢复；客户端仍须调用现有预览与按模块确认。哈希只检测损坏，不认证来源。须同源；请求体：url=HTTPS 目录地址，username=可选，password=可选，name=list 返回的完整文件名 |
| POST | `/api/backup/source-versions/list` | 是 | 显式读取完整哈希校验的书源冲突留档，以每页20组返回版本名称、原始ID和默认版本索引；支持按ID或名称筛选，不返回规则正文，不写数据库，须同源；请求体：archive=source-variants-<sha256>.json，offset=可选，非负组偏移，query=可选，最长200字符 |
| POST | `/api/backup/source-versions/preview` | 是 | 只读预览某冲突版本对同规范ID全部书籍的影响、保留的缓存数量及原始别名书籍的可选重新关联。仅认可留档中原始书源和精确书籍引用；不自动关联、合并或清缓存，须同源；请求体：archive=完整留档名，index=list返回的原始版本索引，relink=可选，[{sourceId:原始别名,bookUrl}]，最多200项 |
| POST | `/api/backup/source-versions/activate` | 是 | 确认同规范ID全局切换规则及显式勾选的别名书籍关联，保留启停、排序、进度、笔记、日志及缓存；清旧体检。事务前强制完整数据库快照，失败拒绝写入；变化或目标冲突409，后台缓存活跃409。快照恢复为重启后整库回滚。须同源；请求体：archive=与预览相同，index=与预览相同，relink=与预览相同，previewToken=绑定留档、版本、关联选择和相关本机行的预览凭证 |
| GET | `/api/backup/kept` | 否 | 服务器上留存的备份条目清单（手机导出的 .zip 里那几段，段级存下来了） |
| GET | `/api/backup/kept/{name}` | 否 | 取其中一个条目的 JSON 原文（name 用清单里给的那个，别自己拼） |
| POST | `/api/backup/import` | 是 | 上传 zip 或裸 JSON 备份；?preview=true 只解析预览，不写数据库或留档；确认时重新上传同一文件并用 sections 选择模块。容器按内容判别；请求体：file=multipart 文件字段，zip 或 .json（≤64 MiB），password=可选，只用于解开 zip 里的 cookies.json，sections=可选，multipart 文本字段，JSON 字符串数组：sources/rules/groups/shelf/rss/subscriptions/cookies/kept；缺省兼容旧客户端导入全部，空数组或未知模块返回 400，libraryPolicy=可选，multipart JSON 对象：metadata=keep_local/overwrite，progress=newer/overwrite/keep_local。预览缺省使用 keep_local+newer；确认传入时必须同时带 previewToken。确认省略策略与凭证时保留旧导入语义，previewToken=确认时与 libraryPolicy 一同提交预览返回的凭证，绑定文件、策略和相关本机书架/进度/删除记录；所选书架发生变化返回 409，任一模块均不写入。未选择书架时仍检查文件与策略 |
| GET | `/api/backup/snapshots` | 否 | 启动库快照清单（只读）：每次启动 VACUUM INTO 到 <库同目录>/backups 的历史副本，逐份重算 SHA-256 与 sidecar 比对给出 verified。只列不恢复——恢复是停服期操作 |
| POST | `/api/backup/snapshots/restore` | 是 | 排定从某快照恢复：只写一个待恢复标记，**不在运行时覆盖已打开的库**；真正落库发生在下次启动、打开数据库之前（当前库会先移作 pre-restore 安全副本，可回退）。需重启才生效；请求体：name=快照文件名（须来自 /api/backup/snapshots 且当前 verified） |

## RSS（7）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/rss/sources` | 否 | RSS 订阅源列表（投影，不含规则 JSON）；query：q=可选，按名称或地址筛 |
| POST | `/api/rss/sources` | 是 | 一批导入 RSS 源；请求体：sources=["每份是 RSS 源 JSON 字符串"] |
| POST | `/api/rss/sources/enabled` | 是 | 启用或停用某家 RSS 源；请求体：sourceUrl=哪家，enabled=开或关 |
| DELETE | `/api/rss/sources` | 是 | 删一家 RSS 源；query：sourceUrl=要删哪家（必填） |
| GET | `/api/rss/tabs` | 否 | 某家 RSS 源的分栏；supportsPaging 说这一栏吃不吃页码；query：sourceUrl=哪家（必填） |
| POST | `/api/rss/articles` | 是 | 取某一栏某一页的文章列表；请求体：sourceUrl=哪家，url=栏目地址，page=默认 1 |
| POST | `/api/rss/content` | 是 | 取一篇文章的正文；请求体：sourceUrl=哪家，link=文章地址 |

## 阅读（7）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| POST | `/api/books/details` | 是 | 取一本书的详情（顺带把封面异步抓进缓存）；请求体：sourceId=书源地址，bookUrl=书页地址 |
| POST | `/api/books/chapters` | 是 | 取这本书的目录（有缓存先给缓存；在线书挂了可能回落到按正文切章）；force=true 时手动刷新目录：重取详情拿最新目录地址，成功后清旧缓存、保存新地址并回传结果，失败不回落旧缓存；请求体：sourceId=书源地址，bookUrl=书页地址，force=可选，默认 false；true=强制回源重取目录并覆盖缓存（用户点「刷新目录」时用） |
| POST | `/api/books/reviews` | 是 | 取某章/某段的段评详情列表（只读；书源须配 ruleReview.detailListRule，统计徽章/子评论/发帖不在此端点）；请求体：sourceId=书源地址，url=段评详情地址（reviewDetailUrl 解析后的地址），page=可选，页码，默认 1 |
| POST | `/api/books/content` | 是 | 取一章正文（净化规则已套上；离线缓存命中就直接给缓存；有 AI 覆盖就回覆盖版）；请求体：sourceId=书源地址，chapterUrl=章节地址，bookUrl=可选，用于查缓存与套书级净化规则，force=可选，true = 跳过缓存强制回源重取并覆盖（失败不回旧正文） |
| POST | `/api/books/content-refresh` | 是 | 批量刷新正文：只回源列出的这些章并覆盖缓存（单次最多 60 章，并发 3）；请求体：sourceId=书源地址，bookUrl=书页地址，chapterUrls=["章节地址数组"] |
| POST | `/api/books/content-process` | 是 | AI 闭环：落一份「AI 净化/润色覆盖正文」，下一次读这一章就回覆盖版（正文实时重载）；请求体：sourceId=哪本书，bookUrl=哪本书，chapterUrl=哪一章，kind=ai_clean（净化）/ ai_rewrite（润色），original=原始正文，processed=AI 处理后的正文 |
| DELETE | `/api/books/content-process` | 是 | 撤掉某一章的 AI 覆盖（恢复原始正文）；query：sourceId=哪本书（必填），bookUrl=哪本书（必填），chapterUrl=哪一章（必填），kind=ai_clean/ai_rewrite，缺省 ai_clean |

## 净化规则（10）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/replace-rules` | 否 | 净化规则列表（正文里那些广告、乱码行就是它们删的）；query：q=可选，按名字筛，group=可选，按分组筛，scope=可选，作用范围，bookName=可选，只看作用到某本书的那些 |
| GET | `/api/replace-rules/{id}` | 否 | 取一条规则的完整字段 |
| POST | `/api/replace-rules` | 是 | 新建一条净化规则；请求体：name=名字，pattern=正则或字面子串，isRegex=布尔，replacement=替换成什么，scope=作用范围，group=可选，timeoutMillisecond=可选 |
| PUT | `/api/replace-rules/{id}` | 是 | 改一条净化规则：整条覆盖，字段与新建那条一样，id 以路径里的为准；请求体：字段=与 POST /api/replace-rules 同一套，整条覆盖 |
| DELETE | `/api/replace-rules/{id}` | 是 | 删掉一条净化规则 |
| POST | `/api/replace-rules/delete-batch` | 是 | 一次删掉多条净化规则；请求体：ids=["规则 id"] |
| POST | `/api/replace-rules/toggle` | 是 | 一次启用或停用多条净化规则；请求体：ids=["规则 id"]，enabled=布尔 |
| GET | `/api/replace-rules/export` | 否 | 导出规则（不给 id 就是全部）；query：id=可选，可重复 |
| POST | `/api/replace-rules/import` | 是 | 一批导入净化规则（吃 GET /api/replace-rules/export 吐出来的那种字符串数组）；请求体：sources=["每条是规则的 JSON 字符串"] |
| POST | `/api/replace-rules/preview` | 否 | 拿一段文本试规则（不落库、不发消息；它是只算一次的本地判定，所以不过写门）；请求体：text=要试的正文，rule=可选，整条规则对象（字段同 POST /api/replace-rules），不是规则字符串 —— 给它字符串会 400 invalid_request，bookName=可选，按书筛规则，sourceUrl=可选，按源筛 |

## 书架（14）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/bookshelf` | 否 | 书架清单（按最后阅读时间倒序） |
| POST | `/api/bookshelf` | 是 | 把一本书加进书架（同一 sourceId+bookUrl 再来一次是更新，不会重复）；请求体：sourceId=书源地址，bookUrl=书页地址，name=书名，author=可选，tocUrl=目录地址，coverUrl=可选 |
| POST | `/api/bookshelf/import-local` | 是 | 导入本机文件（txt/epub 等，multipart 一次一批）；query：tocRule=可选，用哪条分章规则；不给就走自动判定；请求体：file=multipart 文件字段，可多个 |
| GET | `/api/bookshelf/groups` | 否 | 书架上的分组清单（那个虚拟的「未分组」不在这份里，它是 groupId=0） |
| POST | `/api/bookshelf/groups` | 是 | 新建一个书架分组；请求体：name=分组名 |
| DELETE | `/api/bookshelf/groups/{id}` | 是 | 删一个分组（组里的书回到未分组，不删书） |
| PUT | `/api/bookshelf/group` | 是 | 把一本书挪到某个分组；请求体：sourceId=哪本书，bookUrl=哪本书，groupId=目标分组，null 或 0 即未分组 |
| DELETE | `/api/bookshelf` | 是 | 从书架删一本书（顺带清它的封面与离线缓存）；query：sourceId=哪本书（必填），bookUrl=哪本书（必填） |
| PUT | `/api/bookshelf/status` | 是 | 标已读 / 取消已读；请求体：sourceId=哪本书，bookUrl=哪本书，completed=布尔 |
| PUT | `/api/bookshelf/info` | 是 | 改书架上这本书自己的书名/作者/封面（不动书源）；请求体：sourceId=哪本书，bookUrl=哪本书，name=新书名，不许空，author=可选，coverUrl=可选 |
| POST | `/api/bookshelf/switch-source` | 是 | 换源：把书架上这本书从旧源切到另一家源，保留阅读进度；请求体：oldSourceId=旧书源，oldBookUrl=旧书地址，book=新的那一份（同加书架那几个字段），alternateSources=候选源列表 |
| POST | `/api/bookshelf/batch-delete` | 是 | 一次从书架删掉多本书；请求体：books=[{sourceId,bookUrl}] |
| POST | `/api/bookshelf/batch-move-group` | 是 | 一次挪多本书到某分组；请求体：books=[{sourceId,bookUrl}]，groupId=目标分组 |
| POST | `/api/bookshelf/batch-mark-read` | 是 | 一次标多本已读/未读；请求体：books=[{sourceId,bookUrl}]，isRead=布尔 |

## 分章规则（7）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/books/toc-rules` | 否 | TXT 分章规则表：可选项、当前启用哪条、哪些是用户改过的 |
| POST | `/api/books/toc-rules/toggle` | 是 | 开关某条具体规则（auto 与内置规则不许开关）；请求体：key=规则 id，enable=布尔 |
| POST | `/api/books/toc-rules/save` | 是 | 新建或改一条分章规则；请求体：key=不填=新建，填规则 id=改这条，name=名字，rule=正则原文，example=样例文本，enable=布尔 |
| POST | `/api/books/toc-rules/delete` | 是 | 删一条用户建的规则；请求体：key=规则 id |
| POST | `/api/books/toc-rules/reset` | 是 | 把规则表还原成随包那份（清掉所有本机覆盖） |
| POST | `/api/books/toc-rules/apply-backup` | 是 | 把手机备份包里的 TXT 分章规则搬进本机规则表 |
| POST | `/api/books/reparse-local` | 是 | 本机的书换一条分章规则重切目录；请求体：sourceId=哪本书，bookUrl=哪本书，ruleKey=用哪条规则（auto 表示自动判定） |

## 离线缓存（5）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| POST | `/api/bookshelf/cache` | 是 | 排队把一段章节缓存到本机（任务在服务端后台跑，这条立刻回）；请求体：sourceId=哪本书，bookUrl=哪本书，startIndex=从第几章，endIndex=到第几章，count=或直接给章数 |
| GET | `/api/bookshelf/cached-chapters` | 是 | 这本书已经缓存了哪些章（代码里这条也调了同源写门，但 GET 属安全方法，那道门自己就放行）；query：sourceId=哪本书，bookUrl=哪本书 |
| GET | `/api/bookshelf/cached-chapters/export` | 是 | 把目录之外的旧缓存章正文取出来（清理缓存前先存档用；只读，不删缓存也不改目录）；query：sourceId=哪本书（必填），bookUrl=哪本书（必填），limit=最多导出几章，默认 50，范围 1–200 |
| GET | `/api/bookshelf/export` | 是 | 把整本书按目录顺序导出成 EPUB 或 TXT（只用已缓存正文，没有缓存的章跳过，不联网抓）；query：sourceId=哪本书（必填），bookUrl=哪本书（必填），format=epub（默认）或 txt |
| DELETE | `/api/bookshelf/cache` | 是 | 停掉这本书正在跑的离线缓存任务，可选连已经下载好的正文一起清掉；query：sourceId=哪本书，bookUrl=哪本书，clearData=给了才连已缓存的正文一起删 |

## 图片与媒体（6）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/covers/{key}` | 否 | 按缓存键取本机已有的一张封面（回的是图片字节，不是 JSON） |
| GET | `/api/covers/proxy` | 否 | 代取外部封面：浏览器发不出 Referer，站点的防盗链就 403，这一条由服务端带着 Referer 去取并落缓存；query：url=封面地址（必填），referer=可选，防盗链要的那一跳 |
| GET | `/api/books/local/asset` | 否 | 取本机书（EPUB 那类）里内嵌的一张图/一个资源；query：bookId=本机的书标识，path=包内相对路径 |
| GET | `/api/book/image` | 否 | 正文配图代理（阅读器和朗读页都走这一条，缓存上限 5 MiB）；query：url=图片地址（必填），page=这一张所在的那一页 —— 拿来当 Referer，图站按防盗链判来源 |
| POST | `/api/book/image/refresh` | 是 | 把一张已经失败的正文图重取一遍：先取到再原子覆盖缓存，取不到就留着原来那份，不会把图挖空；query：url=图片地址（必填），page=所在页，当 Referer |
| GET | `/api/book/media` | 否 | 音视频流式代理（音频/视频/EPUB 直链）：浏览器原生 audio/video 带不上 Referer 与 Cookie，这条由服务端代取并原样转发 Range，所以能拖进度；query：url=媒体地址（必填），referer=可选 |

## 进度与笔记（11）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/reading-progress` | 否 | 读一本书上次读到哪；query：sourceId=哪本书（必填），bookUrl=哪本书（必填） |
| PUT | `/api/reading-progress` | 是 | 存阅读进度（scrollPosition 是章内 0–1 的比例）；请求体：sourceId=哪本书，bookUrl=哪本书，chapterUrl=哪一章，chapterIndex=第几章，不能为负，scrollPosition=0.0–1.0，必须是有限数 |
| GET | `/api/reading-log` | 否 | 最近几天的阅读时长（界面「今日已读」那一栏就是它）；query：days=回几天 |
| POST | `/api/reading-log` | 是 | 累加一段阅读时长到「今天」这一行（同一天同一本书只有一行，秒数相加）；请求体：sourceId=哪本书，bookUrl=哪本书，bookName=书名，chapterIndex=读到第几章，seconds=这一段读了多少秒，负数按 0 |
| DELETE | `/api/reading-log` | 是 | 清空全部阅读记录（设置 › 其它 › 阅读统计里的「清除统计」）；只删统计，不碰进度与书架 |
| GET | `/api/notes` | 否 | 一本书的笔记清单；query：sourceId=哪本书（必填），bookUrl=哪本书（必填） |
| GET | `/api/notes/export` | 是 | 把一本书的划线、想法与书签按章序导出成 Markdown 或纯文本（只读导出，不改数据）；query：sourceId=哪本书（必填），bookUrl=哪本书（必填），format=md（默认）或 txt |
| POST | `/api/notes` | 是 | 划一条笔记（选段本身在 excerpt 里，正文不动）；请求体：sourceId=哪本书，bookUrl=哪本书，bookName=书名，chapterUrl=哪一章，chapterIndex=第几章，startOffset=章内起点，endOffset=章内终点，excerpt=选中的那段原文 |
| PUT | `/api/notes/{id}` | 是 | 给一条笔记补写想法；请求体：note=笔记文字 |
| DELETE | `/api/notes/{id}` | 是 | 删掉一条笔记（阅读器划词那条弹层里的删除） |
| GET | `/api/book-search` | 否 | 本书正文检索：在已离线缓存的章节正文里按关键词子串找命中（没缓存的章节搜不到）；query：sourceId=哪本书（必填），bookUrl=哪本书（必填），q=关键词（必填，非空） |

## 朗读（9）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/tts/voices` | 否 | 可选的朗读音色清单 |
| POST | `/api/tts/session` | 是 | 开一个朗读会话（边合边播，比整章一次性 /tts/speak 起播快） |
| POST | `/api/tts/session/{id}/chunks` | 是 | 往会话里塞一片要念的文本（按章/段带序号，服务端按序排队合成）；请求体：chunkId=这片自己的标识，text=要念的文本，chapterIndex=第几章，paragraphIndex=第几段，engine=引擎，voice=音色，rate=语速，pitch=音高，customUrl=自建引擎才填，customHeader=可选，customMethod=可选 |
| POST | `/api/tts/session/{id}/control` | 是 | 控制这个会话：暂停 / 继续 / 跳到某片 / 停；请求体：action=动作名 |
| DELETE | `/api/tts/session/{id}` | 是 | 关掉会话并丢掉它排队的分片 |
| GET | `/api/tts/session/{id}/audio` | 否 | 从会话里取已经合好的那一段音频（播完一片再取下一片） |
| GET | `/api/tts/session/{id}/events` | 否 | 这个会话的事件流：哪一片好了、能播了、出错了吗 |
| POST | `/api/tts/speak` | 是 | 一次性把一段文本合成完整音频（整章文本走会话那条更好）；请求体：text=要念的文本，不许空，voice=音色，rate=语速，pitch=音高，engine=引擎，customUrl=自建引擎才填，customHeader=可选，customMethod=可选 |
| GET | `/api/tts/speak` | 否 | 同样的一次性合成，参数走查询串（给 audio 标签这种没法发 POST 的地方用）；query：text=文本（必填），voice=音色，rate=语速，pitch=音高 |

## 反馈（2）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| POST | `/api/feedback` | 是 | 匿名提交一条建议；Ktor 中转到 Supabase，不落本地库。未配置中转时回 409，界面回退 GitHub Issue；请求体：category=bug / feature / general / question，content=1–2000 字，contact=可选，最多 200 字，仅用于回复此条建议，tokenHash=前端本地随机 token 的 SHA-256，64 位小写十六进制 |
| GET | `/api/feedback/mine` | 否 | 按请求头 x-feedback-token（64 位小写十六进制）查回自己提交的建议；Supabase RLS 只放行 token 匹配的行 |

## 研发（30）

| 方法 | 路径 | 写门 | 说明 |
|---|---|---|---|
| GET | `/api/devhub/health` | 否 | DevHub 健康探针：库版本、DevHub 数据形状版本、库文件路径与未删除任务数。界面首屏用它区分「表没建成」与「还没有任务」 |
| GET | `/api/devhub/tasks` | 否 | 研发任务列表：按 phaseId / workstreamId / execState 过滤、按更新时间倒序，limit 默认 200 上限 500；只回未软删的任务 |
| POST | `/api/devhub/tasks` | 是 | 新建一条研发任务：校验标题/优先级/归属方后，在同一个写事务里落 task + created 事件；项目行不存在时自动补默认项目；请求体：title=必填，非空、不超过 200 字，detail=可选，任务说明，priority=P0 / P1 / P2 / P3，默认 P2，phaseId=可选，所属阶段，workstreamId=可选，所属工作流，ownerKind=HUMAN / AGENT，默认 HUMAN，ownerRef=可选，认领人标识 |
| GET | `/api/devhub/search` | 否 | 全库搜索：一个 q 覆盖任务（标题/说明）、交付物（描述/路径）、证据（摘要/路径），各回最多 50 条并带 entityType 便于前端分组 |
| POST | `/api/devhub/tasks/{id}/state` | 是 | 就地改任务三轴（执行/交付/质量）：只更新传了值的轴，三轴分列存储不合并；返回更新后的任务，任务不存在 → 404 |
| GET | `/api/devhub/tasks/{id}/dependencies` | 否 | 任务依赖列表：该任务依赖谁、依赖类型（默认 BLOCKS） |
| POST | `/api/devhub/tasks/{id}/dependencies` | 是 | 登记任务依赖：两端任务都必须未删、不能依赖自己；同一对重复登记即覆盖 kind |
| GET | `/api/devhub/phases` | 否 | 阶段列表：按 seq 排序，服务于看板「阶段」分区 |
| POST | `/api/devhub/phases` | 是 | 新建阶段：名非空、seq 缺省 0，写 phase + created 事件 |
| GET | `/api/devhub/workstreams` | 否 | 流水线列表：可按 phaseId 过滤，服务于看板「流水线」分区 |
| POST | `/api/devhub/workstreams` | 是 | 新建流水线：名非空、可挂阶段，写 workstream + created 事件 |
| GET | `/api/devhub/deliverables` | 否 | 交付物列表：可按 taskId 过滤，含类型、路径、状态 |
| POST | `/api/devhub/deliverables` | 是 | 登记交付物：任务必须存在，kind 限 DOC/CODE/BUILD/DATA/REPORT/OTHER；写 deliverable + created 事件 |
| POST | `/api/devhub/deliverables/{id}/status` | 是 | 交付物状态收口：PLANNED/IN_PROGRESS/DONE/CANCELLED（这些表没有 deleted_at 列，取消用状态表达） |
| GET | `/api/devhub/evidence` | 否 | 证据列表：可按 taskId 过滤，每条带 kind/strength/摘要/来源路径与命令 |
| POST | `/api/devhub/evidence` | 是 | 挂证据：任务必须存在，strength 限 A/B/C/D、kind 限 COMMAND/FILE/URL/SCREENSHOT/REPORT；写 evidence + captured 事件 |
| GET | `/api/devhub/risks` | 否 | 风险列表：可按 status 过滤，服务于看板「风险」分区 |
| POST | `/api/devhub/risks` | 是 | 记风险：标题非空、severity 限 LOW/MEDIUM/HIGH/CRITICAL；写 risk + raised 事件 |
| POST | `/api/devhub/risks/{id}/status` | 是 | 风险状态收口：OPEN/MITIGATED/CLOSED/ACCEPTED；写 status 事件 |
| GET | `/api/devhub/decisions` | 否 | 决策列表：可按 status 过滤，服务于看板「决策」分区 |
| POST | `/api/devhub/decisions` | 是 | 记决策：标题非空、理由与备选可空；写 decision + proposed 事件 |
| POST | `/api/devhub/decisions/{id}/status` | 是 | 决策状态收口：PROPOSED/ACCEPTED/REJECTED/SUPERSEDED；ACCEPTED 时记 decidedAt |
| GET | `/api/devhub/events` | 否 | 事件流：append-only，按 created_at 升序，after 传游标（上次最大 created_at）增量拉取，limit 默认 100 上限 500 |
| GET | `/api/devhub/automation` | 否 | 自动化面板一次拉齐：Git 状态（只读探测，60s 缓存）、JUnit 报告汇总（含最近一次时间/失败样例）、最近 20 条 Agent 执行记录、各源同步状态 |
| GET | `/api/devhub/sync-status` | 否 | 各数据源同步状态：GIT/TESTS/AGENT_RUN 三源，state 取 ok\|stale\|unavailable，失败只标该源不整页报错；前端 15–30s 轮询 |
| GET | `/api/devhub/agent-runs` | 否 | Agent 执行记录（只追加、可信度 B），按 endedAt 倒序，limit 默认 50 上限 200 |
| POST | `/api/devhub/agent-runs` | 是 | Agent 自报一条执行记录：写 devhub_agent_run + 事件，任务仅从 TODO/PAUSED/BLOCKED 推进到 DOING，绝不自动 DONE；commit 缺省时回执「已执行，未验收」 |
| GET | `/api/devhub/export` | 否 | 导出全部 devhub_* 表为单个 JSON（schemaVersion=库当前版本，导出行按列名键存放，Long/字符串/null 原样往返） |
| POST | `/api/devhub/import` | 是 | 整批替换导入导出的 JSON；schemaVersion 与当前库不一致时 400，禁止跨版本猜 |
| POST | `/api/devhub/import-manifest` | 是 | 导入人工确认过的历史成果 manifest（只写「待核验」，同路径跳过；不写「已验证」） |

