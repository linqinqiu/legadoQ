import React, { useEffect, useRef, useState } from 'react'
import { zh } from '../i18n/zh'
import { type BrandInfo, brand as brandApi } from '../lib/api'
import { reportBrand } from '../lib/brandStore'
import { BRAND_PRESETS, fetchPresetFile, presetUrl, type BrandPreset } from '../lib/brandPresets'
import { Icon } from '../icons'
import { useEscapeClose } from '../lib/useEscapeClose'
import { useFocusTrap } from '../lib/useFocusTrap'
import './brand.css'

/**
 * 「应用名称与图标」（用户 2026-10-23：「允许自定义图标和名称」）。
 *
 * 外壳走统一那一套（`.overlay-backdrop` + `.dialog-shell` + `useEscapeClose`），
 * 与 `ServerPortModal` 同形 —— 它改的也是本机安装根（`brand.json` + `brand/` 里的图标字节），
 * 与端口是同一族，所以不塞进「皮肤」或「壁纸」浮层（那两扇各有自己的职责），
 * 也不与皮肤混放：皮肤只存这台浏览器的 localStorage，而品牌对本机所有浏览器都生效。
 *
 * 生效范围要如实说清（这里最容易被误解）：
 * - 名称与主题色：manifest 那条路由带 no-cache，**刷新即生效**；
 * - 已装到桌面/主屏幕的 PWA：名称与图标由浏览器自己存一份清单，要等浏览器同步
 *   （通常重启浏览器；有的平台要卸载重装）才会变 —— 这不是这里能控制的；
 * - 桌面的 `legadoQ.exe` 文件名与快捷方式名：打包期（jpackage）就定死了，运行时改不动。
 */
/**
 * 服务端那份品牌写进前端的单一来源（`lib/brandStore`）。
 * 界面标题与顶栏品牌字都读那里 —— 此前「legadoQ」硬编码在三处（顶栏、阅读器的
 * `document.title` 两处、index.html），改名后那三处照旧，等于"改了个寂寞"。
 */
function publishBrand(info: BrandInfo): void {
  reportBrand({
    displayName: info.displayName,
    builtinName: info.builtinName,
    iconUrl: info.hasIcon ? info.iconUrl ?? null : null,
    themeColor: info.themeColor,
  })
}

export function BrandModal({ onClose }: { onClose: () => void }) {
  useEscapeClose(onClose)
  const shellRef = useRef<HTMLDivElement>(null)
  useFocusTrap(shellRef)
  const [brand, setBrand] = useState<BrandInfo | null>(null)
  const [name, setName] = useState('')
  const [shortName, setShortName] = useState('')
  const [themeColor, setThemeColor] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  /** 当前选中的预设（点预设才有；上传自定义图或换回默认都清空）。 */
  const [activePresetId, setActivePresetId] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    void brandApi.get()
      .then(info => {
        setBrand(info)
        setName(info.name)
        setShortName(info.shortName)
        setThemeColor(info.themeColor)
        // 打开这一屏就把当前品牌灌进单一来源：之前它还是默认的「legadoQ」，
        // 而顶栏与标签页要读的是同一个值。
        publishBrand(info)
      })
      .catch(() => setError('没取到当前的名称与图标'))
  }, [])

  const apply = (next: BrandInfo, note: string) => {
    setBrand(next)
    publishBrand(next)
    setMessage(note)
  }

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      const next = await brandApi.set({ name, shortName, themeColor })
      apply(next, next.name ? `已改名为「${next.displayName}」，刷新页面即生效。` : '已用回默认名称。')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '没保存成功')
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    setBusy(true)
    setError('')
    try {
      const next = await brandApi.reset()
      setBrand(next); setName(''); setShortName(''); setThemeColor('')
      setActivePresetId(null)
      apply(next, '已恢复默认的名称与图标。')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '没恢复成')
    } finally {
      setBusy(false)
    }
  }

  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError('')
    try {
      const next = await brandApi.uploadIcon(file)
      setActivePresetId(null)
      apply(next, '图标已换。已装到桌面的应用要等浏览器同步清单（或重装）才更新。')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '图标没存上')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  /**
   * 换成本机内置的一张预设图标。
   *
   * 走的是**上传**那条路：预设 PNG 随包发在 `/brand-presets/`，取到字节后当成用户上传的
   * 文件交给同一个 `POST /brand/icon`。这样服务端完全不需要知道「预设」这个概念 ——
   * 图标字节一样落盘到安装根 `brand/`，随目录搬盘/改名/重启仍在（BrandStore 的设计意图），
   * 魔数校验、5MB 上限、同源写闸门、ETag 缓存这些既有纪律也一条不落。
   */
  const applyPreset = async (preset: BrandPreset) => {
    setBusy(true)
    setError('')
    try {
      const file = await fetchPresetFile(preset)
      const next = await brandApi.uploadIcon(file)
      setActivePresetId(preset.id)
      apply(next, `图标已换成「${preset.label}」。已装到桌面的应用要等浏览器同步清单（或重装）才更新。`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '没换成这张预设图标')
    } finally {
      setBusy(false)
    }
  }

  const dropIcon = async () => {
    setBusy(true)
    setError('')
    try {
      const next = await brandApi.clearIcon()
      setActivePresetId(null)
      apply(next, '已换回默认图标。')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '没换回去')
    } finally {
      setBusy(false)
    }
  }

  const customised = !!brand && (brand.name !== '' || brand.hasIcon)

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div ref={shellRef} className="dialog-shell size-s" onClick={event => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="应用名称与图标">
        <header className="dialog-head">
          <h2><Icon name="sliders" /> 应用名称与图标</h2>
          <button type="button" className="overlay-close" onClick={onClose} aria-label={zh.common.close}><Icon name="close" /></button>
        </header>

        <div className="server-port-body">
          <p className="customize-hint">
            这台服务显示什么名字、用什么图标。改动存在这台电脑上，所以本机所有浏览器与
            装到桌面的应用都会跟着变：标题与主题色刷新即生效，已经装到桌面的那个应用要等
            浏览器同步清单（必要时卸载重装）。
          </p>

          <label className="customize-field">
            <span>应用名称（留空 = 用默认的「{brand?.builtinName ?? 'legadoQ'}」）</span>
            <input type="text" value={name} maxLength={40} placeholder={brand?.builtinName ?? 'legadoQ'}
              onChange={event => setName(event.target.value)} />
          </label>
          <label className="customize-field">
            <span>短名（桌面那一格空间不够时用；留空跟着名称走）</span>
            <input type="text" value={shortName} maxLength={20} placeholder={name}
              onChange={event => setShortName(event.target.value)} />
          </label>
          <label className="customize-field">
            <span>主题色（<code>#rrggbb</code>；留空用默认配色）</span>
            <div className="brand-color-row">
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(themeColor) ? themeColor : '#247a58'}
                onChange={event => setThemeColor(event.target.value)} aria-label="主题色" />
              <input type="text" value={themeColor} maxLength={7} placeholder="#247a58"
                onChange={event => setThemeColor(event.target.value.trim())} />
              {themeColor && <button type="button" className="subtle-button" onClick={() => setThemeColor('')}>清除</button>}
            </div>
          </label>

          <div className="brand-icon-row">
            <span>图标</span>
            {brand?.hasIcon
              ? <img className="brand-icon-preview" src={brand.iconUrl} alt="当前自定义图标" />
              : <span className="brand-icon-preview is-empty" aria-label="当前用默认图标"><Icon name="book" /></span>}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={event => void upload(event.target.files?.[0])}
            />
            {brand?.hasIcon && <button type="button" className="subtle-button" onClick={() => void dropIcon()}>换回默认</button>}
          </div>

          {/* 预设图标：上游 legado 自己那 9 套（猫头/卷轴/书签…）。
              点一下就换，走的是和「上传」完全相同的那条路（取字节 → POST /brand/icon），
              所以服务端不需要认识「预设」这个东西。 */}
          <div className="customize-section">
            <h3>预设图标</h3>
            <div className="brand-preset-grid">
              {BRAND_PRESETS.map(preset => (
                <button
                  key={preset.id}
                  type="button"
                  className={`brand-preset${activePresetId === preset.id ? ' selected' : ''}`}
                  aria-pressed={activePresetId === preset.id}
                  disabled={busy}
                  onClick={() => void applyPreset(preset)}
                  title={preset.label}
                >
                  <img src={presetUrl(preset)} alt={preset.label} />
                  <span>{preset.label}</span>
                </button>
              ))}
            </div>
          </div>

          <p className="customize-note">
            只收 PNG / JPEG / WebP，单个不超过 5 MB。图标会被本机所有页面当成本站资源取用，
            所以<b>不收 SVG</b>（那种格式里能带脚本）。
          </p>

          {!!error && <p className="customize-error" role="alert">{error}</p>}
          {!!message && <p className="customize-saved">{message}</p>}
          <div className="customize-actions">
            <button type="button" className="primary-button" onClick={() => void save()} disabled={busy}>保存</button>
            {customised && <button type="button" className="subtle-button" onClick={() => void reset()} disabled={busy}>恢复默认</button>}
          </div>
        </div>
      </div>
    </div>
  )
}
