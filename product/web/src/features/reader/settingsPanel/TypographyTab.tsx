import { useEffect, useState } from 'react'
import { Icon } from '../../../icons'
import { stepFontSize } from '../content/fontSizeControl'
import { defaultReaderSettings, type ReaderDensity, type ReaderMaterial, type ReaderSettings } from './readerSettings'
import {
  fontNameFromFile,
  fontNameFromUrl,
  listFonts,
  removeFont,
  saveFont,
  uniqueFontName,
  type FontInfo,
} from '../../../lib/fontLibrary'
import { SettingChoices, SettingGroup, SettingRange } from './SettingRow'
import { getScalarSpec, type ReaderScalarKey } from './readerConfigRegistry'

/** 列表里的字节数：超过 1MB 按 MB 显示，否则按 KB。 */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes > 0) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return '未知大小'
}

/**
 * 「排版」标签页：字体 / 字号 / 间距 / 缩进 / 边距 / 版心 / 分栏 / 对齐。
 * 从原 ReaderSettingsControls 单列拆来（P1 三标签页），值口径不变 —— 只换摆放。
 */
const SCALAR_LABELS: Record<string, string> = {
  letterSpacing: '字间距',
  lineHeight: '行间距',
  paragraphSpacing: '段间距',
  textAlign: '正文对齐',
}
const SCALAR_ENUM_LABELS: Record<string, Record<string, string>> = {
  textAlign: { justify: '两端对齐', left: '左对齐' },
}

/**
 * 1b：标量控件从 registry 的 spec 读 min / max / step / values，单一真源，
 * 不再在 TypographyTab 里把这四个数字/枚举控件的边界写死。label 的中文仍由本组件维护
 * （registry 是数据真源，label 是展示关注点）。字号（自定义步进器）、分栏/边距（px 整数格式、
 * 带条件 hint）这些有特殊渲染的保持手写。
 */
function ScalarControl({ specKey, settings, update }: { specKey: ReaderScalarKey; settings: ReaderSettings; update: (p: Partial<ReaderSettings>) => void }) {
  const spec = getScalarSpec(specKey)
  const value = settings[specKey]
  const label = SCALAR_LABELS[specKey] ?? specKey
  if (spec.kind === 'number') {
    const num = value as number
    return <SettingRange label={label} value={num} min={spec.min as number} max={spec.max as number} step={0.05} display={num.toFixed(2)} onChange={v => update({ [specKey]: v } as Partial<ReaderSettings>)} />
  }
  if (spec.kind === 'enum') {
    return <SettingChoices label={label} value={value as string} options={(spec.values ?? []).map(v => ({ value: v, label: SCALAR_ENUM_LABELS[specKey]?.[v] ?? v }))} onChange={v => update({ [specKey]: v } as Partial<ReaderSettings>)} />
  }
  return null
}

export function TypographyTab({ settings, onChange }: { settings: ReaderSettings; onChange: (next: ReaderSettings) => void }) {
  const update = (value: Partial<ReaderSettings>) => onChange({ ...settings, ...value })
  /** 已导入的字体列表（来自 IndexedDB，见 lib/fontLibrary）。 */
  const [fonts, setFonts] = useState<FontInfo[]>([])
  /** 「从地址导入」输入框里的字。 */
  const [fontUrl, setFontUrl] = useState('')
  /** 导入/删除进行中：按钮置灰，避免连点导进两份。 */
  const [fontBusy, setFontBusy] = useState(false)
  /** 导入结果或失败原因：导入是异步的，不能只在控制台里说。 */
  const [fontMessage, setFontMessage] = useState('')

  const refreshFonts = async () => setFonts(await listFonts())
  useEffect(() => { void refreshFonts() }, [])

  /** 选中列表里的一条字体：族名写进 customFont，font 固定为 custom。 */
  const applyFont = (name: string) => {
    update({ font: 'custom', customFont: name })
    setFontMessage('')
  }

  /** 本地字体文件：读二进制 → 存库并注册 → 自动启用。族名默认取文件名，重名加序号。 */
  const importFile = async (file: File) => {
    setFontBusy(true)
    setFontMessage('')
    try {
      const data = await file.arrayBuffer()
      const name = uniqueFontName(fontNameFromFile(file.name), fonts.map(font => font.name))
      await saveFont(name, data)
      await refreshFonts()
      update({ font: 'custom', customFont: name })
      setFontMessage(`已导入「${name}」`)
    } catch (error) {
      setFontMessage(`导入失败：${error instanceof Error ? error.message : '未知原因'}`)
    } finally {
      setFontBusy(false)
    }
  }

  /** 字体直链：经同源代理取回字节后注册，同样存库并自动启用。 */
  const importUrl = async () => {
    const url = fontUrl.trim()
    if (!url) {
      setFontMessage('先填字体地址（.ttf / .otf / .woff / .woff2 直链）')
      return
    }
    setFontBusy(true)
    setFontMessage('')
    try {
      const name = uniqueFontName(fontNameFromUrl(url), fonts.map(font => font.name))
      await saveFont(name, url)
      await refreshFonts()
      update({ font: 'custom', customFont: name })
      setFontUrl('')
      setFontMessage(`已导入「${name}」`)
    } catch (error) {
      setFontMessage(`导入失败：${error instanceof Error ? error.message : '未知原因'}`)
    } finally {
      setFontBusy(false)
    }
  }

  /** 删除一条字体：库里和 document.fonts 一起摘掉；删的是当前字体就把族名清空。 */
  const dropFont = async (name: string) => {
    await removeFont(name)
    await refreshFonts()
    if (settings.customFont.trim() === name) update({ customFont: '' })
    setFontMessage(`已删除「${name}」`)
  }

  return <>
    <SettingGroup title="字体" hint="可直接填本机已装字体的名字（多个用逗号隔开，先找到的先用）；也可以选本地字体文件或填字体地址导入，导入后自动启用并保存在本机。">
      <label className="font-select"><select value={settings.font} onChange={event => update({ font: event.target.value as ReaderSettings['font'] })}><option value="song">思源宋体</option><option value="hei">黑体 / 苹方</option><option value="kai">华文楷体</option><option value="fangsong">华文仿宋</option><option value="yuan">圆体</option><option value="mono">等宽字体</option><option value="system">系统字体</option><option value="custom">自定义字体名…</option></select><Icon name="chevronDown" /></label>
      {settings.font === 'custom' && <>
        <input type="text" className="reader-text-input" value={settings.customFont} placeholder="本机已装字体，如：霞鹜文楷 / LXGW WenKai" onChange={event => update({ customFont: event.target.value })} />
        {/* 导入区：本期不改 styles.css，复用设置页已有的行 / 输入框 / 按钮档，视觉与阅读设置其余控件一致。 */}
        <div className="settings-search-row">
          <label className="subtle-button">
            选择字体文件
            <input type="file" accept=".ttf,.otf,.woff,.woff2" hidden onChange={event => {
              const file = event.target.files?.[0]
              // 同一个文件再选一次也要触发 change：不清空的话第二次不会回调。
              event.target.value = ''
              if (file) void importFile(file)
            }} />
          </label>
          <input className="settings-search" type="text" value={fontUrl} placeholder="字体地址，如 https://…/font.woff2" onChange={event => setFontUrl(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void importUrl() }} />
          <button type="button" className="subtle-button" disabled={fontBusy} onClick={() => void importUrl()}>从地址导入</button>
        </div>
        {fontMessage && <p className="setting-hint" role="status">{fontMessage}</p>}
        {fonts.length > 0 && <div className="settings-rows">
          {fonts.map(font => <div className="settings-row" key={font.name}>
            <div className="settings-row-main">
              <strong>{font.name}</strong>
              <small>{font.url ? `地址：${font.url}` : `本地文件 · ${formatBytes(font.bytes)}`}</small>
            </div>
            <button type="button" className="subtle-button" onClick={() => applyFont(font.name)}>{settings.font === 'custom' && settings.customFont.trim() === font.name ? '使用中' : '使用'}</button>
            <button type="button" className="subtle-button danger-button" onClick={() => void dropFont(font.name)}>删除</button>
          </div>)}
        </div>}
      </>}
    </SettingGroup>
    <SettingGroup title="字号与间距">
      {/* 字号口径走 fontSizeControl.ts：设置步进器 / 快捷键 / Ctrl+滚轮三处共用。 */}
      <div className="font-stepper"><span>字号</span><button aria-label="减小字号" onClick={() => update({ fontSize: stepFontSize(settings.fontSize, -1) })}>−</button><output>{settings.fontSize}</output><button aria-label="增大字号" onClick={() => update({ fontSize: stepFontSize(settings.fontSize, 1) })}>+</button></div>
      <ScalarControl specKey="letterSpacing" settings={settings} update={update} />
      <ScalarControl specKey="lineHeight" settings={settings} update={update} />
      <ScalarControl specKey="paragraphSpacing" settings={settings} update={update} />
    </SettingGroup>
    <SettingGroup title="段落与版心">
      {/* 首行缩进按"字"给三档，不给滑杆：1.3em 这种中间值在中文排版里没有对应惯例，只会显得没对齐。 */}
      <SettingChoices label="首行缩进" value={settings.textIndent} options={[{ value: 0, label: '不缩进' }, { value: 1, label: '1 字' }, { value: 2, label: '2 字' }]} onChange={textIndent => update({ textIndent })} />
      <SettingRange label="左右边距" value={settings.contentPadding} min={20} max={120} step={2} display={`${settings.contentPadding}`} onChange={contentPadding => update({ contentPadding })} />
      <SettingRange label="版心宽度" value={settings.maxWidth} min={560} max={1400} step={20} display={`${settings.maxWidth}px`} onChange={maxWidth => update({ maxWidth })} />
      <ScalarControl specKey="textAlign" settings={settings} update={update} />
      <SettingChoices label="分栏排版" value={settings.columnMode} options={[{ value: 'auto', label: '自适应' }, { value: 'single', label: '单栏' }, { value: 'double', label: '双栏' }]} onChange={columnMode => update({ columnMode })} hint={settings.columnMode === 'auto' ? '宽屏 (≥800px) 自动开启双页分栏' : settings.columnMode === 'double' ? '固定双栏双页排版' : '固定单栏排版'} />
    </SettingGroup>
    {/* 界面密度只改外壳（顶栏/抽屉/设置弹层）的间距与控件高，不动正文字号与行距，
        所以单独成组而不是混进「字号与间距」。 */}
    <SettingGroup title="界面" hint="只影响阅读器外壳（桌面端原型界面）的间距与控件高度，不改正文字号、行距与段距。">
      <SettingChoices
        label="界面密度"
        value={settings.uiDensity}
        options={[{ value: 'comfortable' as ReaderDensity, label: '舒适' }, { value: 'compact' as ReaderDensity, label: '紧凑' }]}
        onChange={uiDensity => update({ uiDensity })}
        hint="「紧凑」把外壳间距与控件高度收一档，正文不动。"
      />
      {/* 材质是叠加层（Q1）：只换外壳的描边/圆角/模糊与阴影，7 套皮肤的色板仍归「界面」的主题。 */}
      <SettingChoices
        label="界面材质"
        value={settings.uiMaterial}
        options={[
          { value: 'paper' as ReaderMaterial, label: '纸面' },
          { value: 'solid' as ReaderMaterial, label: '实色' },
          { value: 'md3' as ReaderMaterial, label: 'MD3' },
          { value: 'glass' as ReaderMaterial, label: '毛玻璃' },
        ]}
        onChange={uiMaterial => update({ uiMaterial })}
        hint="纸面=现状；实色去描边；MD3 收圆角与段选；毛玻璃只透外壳、正文保持纸面。"
      />
    </SettingGroup>
    <button className="reset-settings" onClick={() => onChange({ ...defaultReaderSettings, theme: settings.theme, customSkins: settings.customSkins, builtinSkinOverrides: settings.builtinSkinOverrides, hiddenBuiltinSkins: settings.hiddenBuiltinSkins })}>恢复默认设置</button>
  </>
}
