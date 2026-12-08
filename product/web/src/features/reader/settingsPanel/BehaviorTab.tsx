import { type ReaderSettings } from './readerSettings'
import { SettingGroup } from './SettingRow'

/**
 * 「行为」标签页：翻页方式与翻页动画。
 *
 * PROPOSAL-020 P4 把「工具/其它」那批（简繁、点击区域、工具栏、本地书目录、净化）
 * 拆去了「设置」弹层（见 `reader/OtherSettingsPanel.tsx`）—— 本页只留**翻页**这一件，
 * 它属于"外观"（怎么翻），与排版/颜色同处「界面」。
 */
export function BehaviorTab({ settings, onChange }: { settings: ReaderSettings; onChange: (next: ReaderSettings) => void }) {
  const update = (value: Partial<ReaderSettings>) => onChange({ ...settings, ...value })
  return <>
    <SettingGroup title="翻页方式" hint={settings.pageMode === 'paginate' ? '左右轻扫或点击屏幕两侧平滑翻页' : '垂直滚动阅读，点击上下可快速翻滚'}>
      <div className="page-modes">
        <button className={settings.pageMode === 'scroll' ? 'selected' : ''} onClick={() => update({ pageMode: 'scroll' })}>连续滚动</button>
        <button className={settings.pageMode === 'paginate' ? 'selected' : ''} onClick={() => update({ pageMode: 'paginate' })}>平移分页</button>
      </div>
    </SettingGroup>
    <SettingGroup title="自动翻页" hint="按固定间隔自动往下翻：分页模式翻一页，滚动模式滚一屏。打开菜单、划词、朗读或切到别的标签页时自动暂停。">
      <div className="page-modes">
        {[0, 10, 20, 30, 60].map(seconds => (
          <button key={seconds} className={settings.autoPageTurnSeconds === seconds ? 'selected' : ''} onClick={() => update({ autoPageTurnSeconds: seconds })}>
            {seconds === 0 ? '关' : `${seconds} 秒`}
          </button>
        ))}
      </div>
    </SettingGroup>
    {settings.autoPageTurnSeconds > 0 && (
      <SettingGroup title="自动翻页方式" hint="整页：到点翻一页。连续：按秒速平滑推进——分页沿页宽滑过、滚动按像素连续滚；暂停后从原处接着走。漫画与系统「减少动态效果」时自动用整页。">
        <div className="page-modes">
          <button className={settings.autoTurnMode === 'page' ? 'selected' : ''} onClick={() => update({ autoTurnMode: 'page' })}>整页</button>
          <button className={settings.autoTurnMode === 'continuous' ? 'selected' : ''} onClick={() => update({ autoTurnMode: 'continuous' })}>连续</button>
        </div>
      </SettingGroup>
    )}
    {settings.pageMode === 'paginate' && (
      <SettingGroup title="翻页动画" hint="翻页时怎么过渡。连续滚动模式没有页，用不上这一项。">
        <div className="page-modes">
          <button className={settings.pageAnim === 'slide' ? 'selected' : ''} onClick={() => update({ pageAnim: 'slide' })}>平移过渡</button>
          <button className={settings.pageAnim === 'cover' ? 'selected' : ''} onClick={() => update({ pageAnim: 'cover' })}>覆盖</button>
          <button className={settings.pageAnim === 'fade' ? 'selected' : ''} onClick={() => update({ pageAnim: 'fade' })}>淡化</button>
          <button className={settings.pageAnim === 'none' ? 'selected' : ''} onClick={() => update({ pageAnim: 'none' })}>无动画</button>
        </div>
      </SettingGroup>
    )}
    <SettingGroup title="漫画单图" hint="漫画源（bookSourceType = 2）一屏一张图、按图翻页；关掉则按普通图文混排。">
      <div className="page-modes">
        <button className={settings.mangaSinglePage ? 'selected' : ''} onClick={() => update({ mangaSinglePage: true })}>开</button>
        <button className={!settings.mangaSinglePage ? 'selected' : ''} onClick={() => update({ mangaSinglePage: false })}>关</button>
      </div>
    </SettingGroup>
    {settings.mangaSinglePage && (
      <>
        <SettingGroup title="漫画双页" hint="宽屏（≥720px）一屏并排两张，窄屏自动退回一张；页号按屏对齐（1–2、3–4）。">
          <div className="page-modes">
            <button className={settings.mangaSpread ? 'selected' : ''} onClick={() => update({ mangaSpread: true })}>开</button>
            <button className={!settings.mangaSpread ? 'selected' : ''} onClick={() => update({ mangaSpread: false })}>关</button>
          </div>
        </SettingGroup>
        {settings.mangaSpread && (
          <SettingGroup title="双页顺序" hint="日漫从右往左读：前一张在右边。单页模式看不出区别。">
            <div className="page-modes">
              <button className={settings.mangaDirection === 'ltr' ? 'selected' : ''} onClick={() => update({ mangaDirection: 'ltr' })}>从左到右</button>
              <button className={settings.mangaDirection === 'rtl' ? 'selected' : ''} onClick={() => update({ mangaDirection: 'rtl' })}>从右到左</button>
            </div>
          </SettingGroup>
        )}
      </>
    )}
  </>
}
