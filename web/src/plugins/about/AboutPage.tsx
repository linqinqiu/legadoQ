import React, { useEffect, useState } from 'react'
import { feedback, type AboutInfo, type FeedbackCategory, type FeedbackItem, type UpdateCheckResult, system } from '../../lib/api'
import { ApiRequestError } from '../../lib/api/client'
import { DISCLAIMER_TEXT, PRODUCT_INTRO, TERMS_TEXT } from '../../lib/agreement'
import { FEEDBACK_BODY_MAX, FEEDBACK_TITLE_MAX, buildFeedbackUrl, clampText } from '../../lib/feedbackUrl'
import { feedbackCooldownRemaining, getFeedbackTokenHash, markFeedbackCooldown } from '../../lib/feedbackToken'
import './AboutPage.css'

/**
 * 「关于」（用户 2026-10-02：「加入关于（名称，开发者，更新日志，检查更新，用户协议，开源许可，免责声明）」）。
 *
 * 这一页也是"这条产品是谁做的、改到哪一版、怎么按键"的落点：顶栏「我的」里原来的
 * 「快捷键」「更新日志」两条都收到这里来了（用户 2026-10-03：「顶栏『我的』菜单堆太多」）。
 * 版本号本身在顶栏还是个芯片，点它同样进更新日志 —— 那是同一个目标的第二条路，不算重复入口。
 *
 * 2026-10-28：功能说明拆成独立浮层（原来展开后把用户协议推到看不见的地方），
 * 产品介绍 / 用户协议 / 免责声明 / 开源许可改成按段渲染；协议文案仍只有 `agreement.ts` 一份。
 *
 * 版本与仓库地址都从服务端 `/api/about` 拿：界面里写死一个版本号，就有了第二个事实来源，
 * 而那两个来源一定会漂（这条在本项目里翻过车，见 `tools/verify/version-check.mjs`）。
 */

/** 第三方运行时依赖：名字、用途、协议。只列"跑起来离不开"的那些，构建工具不算。 */
const THIRD_PARTY: Array<[string, string, string]> = [
  ['Kotlin / kotlinx.serialization', '服务端语言与 JSON 编解码', 'Apache-2.0'],
  ['Ktor', 'HTTP 服务与路由', 'Apache-2.0'],
  ['SQLite JDBC (xerial)', '本机单文件数据库', 'Apache-2.0'],
  ['Jsoup', 'HTML 解析', 'MIT'],
  ['JsoupXpath', 'XPath 取值（书源规则里的 `@xpath:`）', 'Apache-2.0'],
  ['JsonPath (jayway)', 'JSON 取值（书源规则里的 `@json:`）', 'Apache-2.0'],
  ['Rhino (Mozilla)', '书源里 `@js:` 那段的沙箱执行', 'MPL-2.0'],
  ['React / ReactDOM', '前端界面', 'MIT'],
  ['Vite + Workbox', '前端构建与离线缓存', 'MIT'],
]

/**
 * 参照过语义的上游项目。**不许写"未拷代码"这种一概而论的话**：
 * 随包的 TXT 分章规则表 `assets/txtTocRule.json`（26 条）与上游那份 `cmp` 逐字节相同（2026-10-05 实测），
 * 那是人家的 GPL-3.0 数据，跟着我们的 GPL-3.0 一起分发是兼容的，但"没拷代码"就是假话。
 * 口径与 README 同一份。
 */
const REFERENCED: Array<[string, string, string]> = [
  ['LegadoTeam/legado', '书源规则 DSL 的求值语义、体检口径、书架版式与书源编辑字段分组', 'GPL-3.0'],
  ['LegadoTeam/legado（随包数据）', 'TXT 分章规则表 26 条：原样副本，不是重抄', 'GPL-3.0'],
  ['gedoor/legado_web_source_editor', '书源编辑器的字段分栏形式', 'MIT'],
  ['HapeLee/legado-with-MD3', '设置分组、关于页与协议文的组织方式（界面层面参照）', 'GPL-3.0'],
]

const LICENSE_TEXT = 'legadoQ 以 GNU GPL-3.0 发布：你可以自由运行、研究、修改和分发本程序，' +
  '但修改后的版本必须以同一协议公开源码。完整条款见仓库根目录的 LICENSE 文件。'
const FEEDBACK_CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  bug: '问题',
  feature: '功能建议',
  general: '其他建议',
  question: '使用疑问',
}
// 用户协议 / 免责声明 / 产品介绍的文案在 `agreement.ts`（与首启弹层共用一份，抄两份迟早漂移）。

/** 把 ISO 时间（`published_at`）念成本地时间；解析不了就原样返回，不编一个假时间。 */
function formatWhen(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

/** 协议文案是纯文本：空行分段，每段一个 `<p>`（一长段挤在一起没人读得下去）。 */
function paragraphs(text: string) {
  return text.split(/\n{2,}/).map((line, index) => <p key={index}>{line}</p>)
}

/**
 * 一节正文。`wide` 的节在 ≥1200 的两栏里横跨整行：
 * 产品介绍是引导段、开源许可是两张宽表，挤进半栏都会读得别扭；
 * 中间的用户协议与免责声明正好并排，一段权利一段边界，放在一起看也合理。
 */
function Section({ title, children, wide = false }: {
  title: string
  children: React.ReactNode
  wide?: boolean
}) {
  return (
    <section className={`about-section${wide ? ' is-wide' : ''}`}>
      <h2>{title}</h2>
      <div className="about-section-body">{children}</div>
    </section>
  )
}

export function AboutPage({
  onOpenChangelog,
  onOpenShortcuts,
  onOpenGuide,
}: {
  onOpenChangelog: () => void
  onOpenShortcuts: () => void
  onOpenGuide: () => void
}) {
  const [info, setInfo] = useState<AboutInfo | null>(null)
  const [check, setCheck] = useState<UpdateCheckResult | null>(null)
  const [checking, setChecking] = useState(false)
  const [notice, setNotice] = useState('')
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackCategory, setFeedbackCategory] = useState<FeedbackCategory>('general')
  const [feedbackBody, setFeedbackBody] = useState('')
  const [feedbackContact, setFeedbackContact] = useState('')
  const [feedbackMode, setFeedbackMode] = useState<'relay' | 'github' | null>(null)
  const [feedbackBusy, setFeedbackBusy] = useState(false)
  const [feedbackMineBusy, setFeedbackMineBusy] = useState(false)
  const [feedbackMessage, setFeedbackMessage] = useState('')
  const [feedbackItems, setFeedbackItems] = useState<FeedbackItem[] | null>(null)
  const [feedbackCooldownMs, setFeedbackCooldownMs] = useState(() => feedbackCooldownRemaining())

  useEffect(() => {
    void system.about().then(setInfo).catch(() => setNotice('关于信息没能从服务端读到'))
  }, [])

  useEffect(() => {
    if (feedbackCooldownMs <= 0) return
    const timer = window.setTimeout(() => setFeedbackCooldownMs(0), feedbackCooldownMs)
    return () => window.clearTimeout(timer)
  }, [feedbackCooldownMs])

  const runCheck = () => {
    setChecking(true)
    setCheck(null)
    void system.checkUpdate().then(setCheck).catch(() => {
      // 这句原来写的是「检查请求没有发出去」—— 而真相往往是**发出去了、服务端 500 了**
      // （User-Agent 里塞中文应用名把 JDK 惹炸那次就是），话说明错了方向，排查的人就去查网络了。
      setCheck({ current: info?.version ?? '', repository: info?.repository ?? '', status: 'unreachable', message: '检查接口没回话：服务端报错或本机连不上 GitHub（看运行日志里那条异常）' })
    }).finally(() => setChecking(false))
  }

  const repository = info?.repository ?? ''
  const homepage = repository ? `https://github.com/${repository}` : ''

  const feedbackUrl = (() => {
    if (feedbackMode !== 'github' || !feedbackBody.trim()) return ''
    const firstLine = feedbackBody.trim().split('\n')[0]
    try {
      return buildFeedbackUrl({
        repository,
        title: clampText(`[${FEEDBACK_CATEGORY_LABELS[feedbackCategory]}] ${firstLine}`, FEEDBACK_TITLE_MAX),
        description: feedbackBody,
        version: info?.version,
      })
    } catch {
      return ''
    }
  })()

  const submitFeedback = async () => {
    const content = feedbackBody.trim()
    if (!content || feedbackBusy || feedbackCooldownMs > 0) return
    setFeedbackBusy(true)
    setFeedbackMessage('')
    setFeedbackItems(null)
    try {
      const tokenHash = await getFeedbackTokenHash()
      await feedback.submit({
        category: feedbackCategory,
        content,
        contact: feedbackContact.trim() || undefined,
        tokenHash,
      })
      setFeedbackMode('relay')
      setFeedbackMessage('已提交，感谢你的建议。')
      setFeedbackBody('')
      setFeedbackContact('')
      setFeedbackCooldownMs(markFeedbackCooldown() - Date.now())
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 409 && error.code === 'feedback_not_configured') {
        setFeedbackMode('github')
        setFeedbackMessage('这台服务未配置匿名反馈通道，将改用 GitHub 提交；内容会公开，联系方式不会带入。')
      } else if (error instanceof ApiRequestError && error.status === 429) {
        // 服务端按 token 做了频率闸：明确告诉用户等一会儿，并同步冷却，别让他连点撞墙。
        setFeedbackCooldownMs(markFeedbackCooldown() - Date.now())
        setFeedbackMessage('提交太频繁，请稍后再试（约 30 秒）。')
      } else {
        setFeedbackMessage('提交失败，请稍后重试。')
      }
    } finally {
      setFeedbackBusy(false)
    }
  }

  const viewFeedback = async () => {
    if (feedbackMineBusy) return
    setFeedbackMineBusy(true)
    setFeedbackMessage('')
    try {
      const tokenHash = await getFeedbackTokenHash()
      const items = await feedback.mine(tokenHash)
      setFeedbackItems(items)
      if (items.length === 0) setFeedbackMessage('暂未找到建议，可能尚未提交成功，或本地身份已经更换。')
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 409 && error.code === 'feedback_not_configured') {
        setFeedbackMode('github')
        setFeedbackMessage('这台服务未配置匿名反馈通道，暂时无法查看建议。')
      } else {
        setFeedbackMessage('查看失败，请稍后重试。')
      }
    } finally {
      setFeedbackMineBusy(false)
    }
  }

  return (
    <section className="about-page">
      <header className="about-hero">
        <h1>{info?.title ?? 'legadoQ'}</h1>
        <p>把 Legado 书源规则跑在自己电脑上的阅读库：书架、发现、订阅、朗读与离线缓存都在这台机器上。</p>
        <dl className="about-facts">
          {/* 取失败时不能一直挂着「载入中…」：那行字会永远停在屏幕上（notice 在旁边，但版本这一格在说谎） */}
          <div><dt>版本</dt><dd>{info?.version ?? (notice ? '没取到' : '载入中…')}</dd></div>
          <div><dt>运行位置</dt><dd>{window.location.host}</dd></div>
          {/* 「开发者」这一格原来印的是仓库 slug，而 slug 的兜底值硬写着别人家的仓库
              （`lukelzlz/legado`，这份代码 clone 来的地方，不是本项目的归属）。
              现在服务端默认回本项目自己的仓库（`linqinqiu/legadoQ`），没取到才说没取到。 */}
          <div>
            <dt>开发者</dt>
            <dd>{repository
              ? (homepage ? <a href={homepage} target="_blank" rel="noreferrer">{repository}</a> : repository)
              : '未配置'}</dd>
          </div>
        </dl>
        <div className="about-actions">
          {/* 没配仓库时按钮照旧可点：点了服务端会回一句"没配置"，比一颗点不动的按钮说得清 */}
          <button type="button" className="primary-button" onClick={runCheck} disabled={checking}>
            {checking ? '正在检查…' : '检查更新'}
          </button>
          <button type="button" className="ghost-button" onClick={onOpenChangelog}>更新日志</button>
          {/* 「更新日志」「快捷键」从「我的」下拉里收进来：那一栏原来堆了 9 项，
              用户 2026-10-03 拍板「顶栏『我的』菜单堆太多」。版本芯片本身也能进日志。 */}
          <button type="button" className="ghost-button" onClick={onOpenShortcuts}>快捷键</button>
          <button type="button" className="ghost-button" onClick={onOpenGuide}>功能说明</button>
          {homepage && <a className="ghost-button" href={homepage} target="_blank" rel="noreferrer" title={homepage}>项目主页</a>}
          <button type="button" className="ghost-button" onClick={() => setFeedbackOpen(open => !open)}>
            {feedbackOpen ? '收起建议' : '提交建议'}
          </button>
        </div>
        {feedbackOpen && (
          <div className="about-feedback">
            <p className="about-feedback-note">
              {feedbackMode === 'github'
                ? '这台服务未配置匿名反馈通道，将打开 GitHub 新建 Issue；内容会公开，联系方式不会带入。'
                : '建议匿名提交，不采集 IP、设备或邮箱；联系方式仅用于回复此条建议。'}
              {feedbackMode === 'github' && !repository && ' 服务端没有返回仓库地址，暂时无法提交。'}
            </p>
            <label className="customize-field">
              <span>分类</span>
              <select
                value={feedbackCategory}
                onChange={event => setFeedbackCategory(event.target.value as FeedbackCategory)}
              >
                {Object.entries(FEEDBACK_CATEGORY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </label>
            <label className="customize-field">
              <span>内容</span>
              <textarea
                value={feedbackBody}
                maxLength={2000}
                rows={5}
                onChange={event => setFeedbackBody(event.target.value)}
                placeholder="在什么场景下、期望怎样、现在怎样"
              />
            </label>
            <label className="customize-field">
              <span>联系方式（可选）</span>
              <input
                type="text"
                autoComplete="off"
                value={feedbackContact}
                maxLength={200}
                onChange={event => setFeedbackContact(event.target.value)}
                placeholder="仅用于回复此条建议"
              />
            </label>
            <div className="customize-actions">
              {feedbackMode === 'github' ? (
                feedbackUrl
                  ? <a className="primary-button" href={feedbackUrl} target="_blank" rel="noreferrer">打开 GitHub 提交</a>
                  : <button type="button" className="primary-button" disabled>打开 GitHub 提交</button>
              ) : (
                <>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => void submitFeedback()}
                    disabled={!feedbackBody.trim() || feedbackBusy || feedbackCooldownMs > 0}
                  >
                    {feedbackBusy ? '提交中…' : feedbackCooldownMs > 0 ? `${Math.ceil(feedbackCooldownMs / 1000)} 秒后可再提交` : '提交建议'}
                  </button>
                  <button type="button" className="ghost-button" onClick={() => void viewFeedback()} disabled={feedbackMineBusy}>
                    {feedbackMineBusy ? '读取中…' : '查看我的建议'}
                  </button>
                </>
              )}
              <span className="customize-saved">
                {feedbackMode === 'github' ? `GitHub 描述最多 ${FEEDBACK_BODY_MAX} 字` : `内容 ${feedbackBody.length}/2000，联系方式 ${feedbackContact.length}/200`}
              </span>
            </div>
            {feedbackMessage && <p className="about-feedback-note" role="status">{feedbackMessage}</p>}
            {feedbackItems && feedbackItems.length > 0 && (
              <div className="about-feedback-list" aria-live="polite">
                {feedbackItems.map(item => (
                  <article key={item.id}>
                    <header>
                      <span>{FEEDBACK_CATEGORY_LABELS[item.category] ?? item.category}</span>
                      <time dateTime={item.created_at}>{formatWhen(item.created_at)}</time>
                    </header>
                    <p>{item.content}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}
        {notice && <p className="about-check is-unreachable">{notice}</p>}
        {check && (
          <div className="about-check-group" aria-live="polite">
            <p className={`about-check is-${check.status}`}>
              {check.status === 'available' && <>有新版本 <strong>{check.latest}</strong>（当前 {check.current}）
                {check.url && <> · <a href={check.url} target="_blank" rel="noreferrer">查看这一版</a></>}</>}
              {check.status === 'latest' && (check.latest
                ? <>已是最新版本（当前 {check.current}{check.latest !== check.current ? `，发布页最新 ${check.latest}` : ''}）</>
                : <>还没有发布过带版本号的版本（当前 {check.current}）</>)}
              {(check.status === 'not_found' || check.status === 'unreachable' || check.status === 'not_configured') && <>{check.message}</>}
            </p>
            {/* 版本号发布之外，CI 每推一次 main 就刷新一个滚动构建（标签不是版本号，如 `latest`）。
                它没有版本号可比，只报发布时间和链接 —— 硬判新旧就会说谎（本机不知道自己的构建时间）。 */}
            {check.rollingTag && (
              <p className="about-check is-rolling">
                另有一个持续构建 <code>{check.rollingTag}</code>
                {check.rollingPublishedAt && <>（{formatWhen(check.rollingPublishedAt)} 发布）</>}
                {check.rollingUrl && <> · <a href={check.rollingUrl} target="_blank" rel="noreferrer">查看 / 下载</a></>}
                {!check.latest && <>；它没有版本号，不能和本机比新旧</>}
              </p>
            )}
          </div>
        )}
      </header>

      <Section title="产品介绍" wide>
        {paragraphs(PRODUCT_INTRO)}
      </Section>

      <Section title="用户协议">
        {paragraphs(TERMS_TEXT)}
      </Section>

      <Section title="免责声明">
        {paragraphs(DISCLAIMER_TEXT)}
      </Section>

      <Section title="开源许可" wide>
        <p>{LICENSE_TEXT}</p>
        <p className="about-license-note">
          完整许可正文：<a href="https://www.gnu.org/licenses/gpl-3.0.html" target="_blank" rel="noreferrer">GNU GPL-3.0</a>。
          下面两份表说明运行时依赖与借鉴过的上游项目，各自协议以对应项目为准。
        </p>
        <table className="about-table">
          <thead><tr><th>依赖</th><th>用途</th><th>协议</th></tr></thead>
          <tbody>{THIRD_PARTY.map(([name, purpose, license]) => <tr key={name}><td>{name}</td><td>{purpose}</td><td>{license}</td></tr>)}</tbody>
        </table>
        <h3>语义参照与随包的上游数据</h3>
        <table className="about-table">
          <thead><tr><th>项目</th><th>借鉴了什么</th><th>协议</th></tr></thead>
          <tbody>{REFERENCED.map(([name, purpose, license]) => <tr key={name}><td>{name}</td><td>{purpose}</td><td>{license}</td></tr>)}</tbody>
        </table>
      </Section>
    </section>
  )
}
