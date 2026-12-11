import type { LogicalPosition } from './logicalPosition'
import { parseIdentity, restoreDecision, type PositionIdentity } from './contentIdentity'
import { resolveAnchorFromFingerprint } from './reanchor'

/**
 * 首屏恢复：**逻辑位置优先，滚动比例只作退路**。
 *
 * 审计 §3.2 的 P1 是「三套位置表示并存」：`charOffset`（随 `paragraphStarts` 派生）、
 * `paragraphAnchor`、`scrollPosition`（随窗口/字号漂移）。这一段原来直接写在
 * `ReaderScreen.handleChapterLoaded` 里，两条路径和四个条件缠在一个三元表达式里：
 * 谁也不愿意碰，于是"到底以哪个为准"只能靠读代码猜。
 *
 * 抽成纯函数后，优先级是**可执行的一条判据**：
 *
 * 1. `advancing`（续接推进跨章）→ 不定位（null），这是「章节之间是一体的」的前提；
 * 2. 已经恢复过 / 不是起始章 → 不定位；
 * 3. 起始章且存了 `charOffset`+`positionChecksum` → **逻辑位置**（换字号/分栏后按字符二分，
 *    见 `content/logicalPosition.ts` 的口径）；
 * 4. 否则退回 `scrollPosition`（旧数据没有逻辑位置时才走到这里，随排版漂移是可接受的）。
 *
 * 以后再往"段落锚点单主键"收敛时，改这里一处 + 本文件的判据，不用再读 2300 行的组件。
 */

/** 服务端 `reading_progress` 里与定位有关的那几列（其余列与恢复无关）。 */
export type SavedProgress = {
  scrollPosition?: number | null
  charOffset?: number | null
  paragraphAnchor?: string | null
  positionChecksum?: string | null
}

export type RestorePlanInput = {
  /** 这一章是续接窗口顶格推进来的：跨章不该伴随任何定位滚动。 */
  advancing: boolean
  /** 本次打开这本书是否已经恢复过首屏。 */
  alreadyRestored: boolean
  /** 落地的是不是这本书打开时的起始章（进度指向哪一章）。 */
  isStartChapter: boolean
  saved: SavedProgress | undefined
  /**
   * 当前正文的口径 checksum（换算后正文 + 脚本模式）。缺省 = 不知道，
   * 沿用旧判据（有 checksum 就给逻辑位置）；给了才可能触发"口径变了→段落锚点降级"。
   */
  currentChecksum?: string | null
  /** 当前章正文段数，用来判锚点是否越界；缺省 = 不校验段数。 */
  paragraphCount?: number | null
  /**
   * 当前正文的双指纹（P2）。给了才按 v2 协议判：双等 → 精确偏移；
   * 仅 transform 变 → 段首（偏移在新口径下不成立，段首仍成立）；
   * content 变 / 未知 / 坏数据 → 比例，不用锚点。缺省 = 完全走旧判据。
   */
  currentIdentity?: PositionIdentity | null
  /**
   * content-changed（换源/正文重写）时是否也落到段落锚点。
   *
   * 缺省 `false` = 保持 G1-02-B 的既有契约（content 变 → 只退比例，`IdentityRestore.test.ts`
   * 钉住的正是这条）。产品路径（`ReaderScreen.handleChapterLoaded`）从 S3 起显式开为 `true`：
   * 段号在新正文里仍指向同一段起点，比按百分比猜近得多。等 B 侧把那条单测同步改判据后，
   * 本开关应删除、直接并入 `anchor` 分支。
   */
  anchorOnContentChange?: boolean
  /**
   * 协议 v2 的段落指纹（`sha256_128`）与它所属段号。给了 `paragraphTexts` 才消费：
   * 段号漂移时用指纹把「第几段」纠正回来（`content/reanchor.ts`）。
   * 缺省 = 不消费，行为与今天逐字节一致。
   */
  savedFingerprint?: string | null
  fingerprintIndex?: number | null
  /** 当前章段落文本（交给指纹对位用）。缺省 = 不做对位。 */
  paragraphTexts?: readonly string[] | null
  /** 指纹滑动半径，缺省交给 `reanchorByFingerprint`（3）。 */
  fingerprintWindow?: number
}

export type RestorePlan = {
  /** 恢复用滚动比例；`null` 表示这一轮不做定位（续接推进）。 */
  scrollPosition: number | null
  /** 恢复用逻辑位置；`null` 表示没有可用（或不该用）的逻辑位置。 */
  logical: LogicalPosition | null
  /**
   * 存进度时的正文口径与当前不一致（简繁切换、换源、正文被改写）时，
   * 用第几段作为起读段；`null`/缺省 = 不用段号降级（逻辑位置或比例照旧）。
   *
   * 只有调用方给了 `currentChecksum` 且**锚点能解析、未越界**时才会出现。
   */
  anchorIndex?: number
}

/** 旧数据可能存了 charOffset 但没有 checksum：那种偏移量已经不可信，不能拿来定位。 */
function usableLogical(saved: SavedProgress | undefined): LogicalPosition | null {
  if (!saved || saved.charOffset == null || typeof saved.charOffset !== 'number') return null
  if (!saved.positionChecksum) return null
  return {
    charOffset: saved.charOffset,
    paragraphAnchor: saved.paragraphAnchor ?? '',
    positionChecksum: saved.positionChecksum,
  }
}

/** `p12` → 12；不是段号或越界（给了段数时）→ null。 */
function anchorIndexFrom(anchor: string | null | undefined, paragraphCount: number | null): number | null {
  if (!anchor) return null
  const matched = /^p(\d+)$/.exec(anchor.trim())
  if (!matched) return null
  const index = Number(matched[1])
  if (!Number.isSafeInteger(index) || index < 0) return null
  if (paragraphCount != null && index >= paragraphCount) return null
  return index
}

export function planRestore({
  advancing, alreadyRestored, isStartChapter, saved, currentChecksum, paragraphCount = null,
  currentIdentity = null, anchorOnContentChange = false,
  savedFingerprint = null, fingerprintIndex = null, paragraphTexts = null, fingerprintWindow,
}: RestorePlanInput): RestorePlan {
  const applies = !advancing && !alreadyRestored && isStartChapter
  // 注意：**预置滚动比例与是否拿到逻辑位置无关**。原文就是「先按存下的比例放首屏，
  // 正文落地后若逻辑位置可用再按字符位置校正」；只在有逻辑位置时就把比例置 0，
  // 会让首帧先停在章首再跳过去（多一次可见的位移），所以这里保持原语义。
  const scrollPosition = applies ? saved?.scrollPosition ?? 0 : 0
  let logical = applies ? usableLogical(saved) : null
  let anchorIndex: number | null = null
  const storedKind = parseIdentity(saved?.positionChecksum).kind
  if (logical && currentIdentity) {
    if (storedKind === 'v2') {
      const decision = restoreDecision(saved?.positionChecksum, currentIdentity)
      if (decision.action === 'exact') {
        // 双指纹相等：字符偏移可跨排版直接复用；把当前身份挂到位置上，
        // 消费方据此跳过旧的 FNV 校验值比较（校验值含脚本模式，已不适用）。
        logical = { ...logical, ...currentIdentity }
      } else if (decision.action === 'anchor'
        && (decision.reason === 'transform-changed' || anchorOnContentChange)) {
        // 两种降级都只保留「第几段」：transform-changed（字形换算，S2T 字典里 843 条
        // UTF-16 长度会变）与 content-changed（换源/正文重写）都会让旧字符偏移失效；
        // 只要段号还在新正文的段数内，它就指向同一段的起点——比按百分比猜近得多，
        // 也正是任务书 §B 要求「各级回退真正可达」的那一级（此前 content-changed 直接跳比例）。
        logical = null
        anchorIndex = anchorIndexFrom(saved?.paragraphAnchor, paragraphCount)
      } else {
        // 身份不可用（无锚点 / 锚点越界 / 协议不认识）：只退比例。
        logical = null
      }
    } else if (storedKind === 'legacy') {
      // 旧 8 位校验值：保持 A-lite 判据（相等用偏移，不等且锚点可用落段首）。
      if (currentChecksum != null && logical.positionChecksum !== currentChecksum) {
        logical = null
        anchorIndex = anchorIndexFrom(saved?.paragraphAnchor, paragraphCount)
      }
    } else {
      // unknown / invalid：不许按偏移用，最多按段号降级。
      logical = null
      anchorIndex = anchorIndexFrom(saved?.paragraphAnchor, paragraphCount)
    }
  } else if (logical && currentChecksum != null && logical.positionChecksum !== currentChecksum) {
    // 没给身份（旧调用方）：口径变了就作废旧偏移；锚点可用降级到段首。
    logical = null
    anchorIndex = anchorIndexFrom(saved?.paragraphAnchor, paragraphCount)
  }
  // v2 段落指纹：段号漂移时按内容对位纠正（只在既有降级分支已有 anchorIndex 时消费）。
  anchorIndex = resolveAnchorFromFingerprint(anchorIndex, {
    savedFingerprint, fingerprintIndex, paragraphTexts, window: fingerprintWindow,
  })
  const plan: RestorePlan = { scrollPosition, logical }
  // 不传新参数时不加键：老调用方的深比较/快照保持逐字节不变。
  if (anchorIndex !== null) plan.anchorIndex = anchorIndex
  return plan
}

/**
 * 续接推进与"不该定位"的区别：`advancing` 时定位 effect 见到 `null` 直接返回。
 * 单独给一个名字，免得调用点再写一次 `advancing ? null : plan.scrollPosition`。
 */
export function effectiveScrollPosition(plan: RestorePlan, advancing: boolean): number | null {
  return advancing ? null : plan.scrollPosition
}

/**
 * 这一章算不算「正文已经落版」。
 *
 * 正文为空且没有媒体地址（离线失败、源失效、204、章节被清空）时，这一章只是空壳：
 * 此刻算出来的比例/锚点都指向前一章或 0 号位。把它当成恢复成功会白白烧掉
 * `restoredRef` 唯一的一次机会 —— 用户随后重试成功，位置却已经停在章首。
 */
export function hasRestorableBody(content: string, mediaUrl: string | null | undefined): boolean {
  if (content.trim().length > 0) return true
  return typeof mediaUrl === 'string' && mediaUrl.length > 0
}
