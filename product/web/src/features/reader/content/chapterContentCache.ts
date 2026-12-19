/**
 * 章节正文的「请求身份」与单一口径缓存（R2/H2）。
 *
 * 背景（`docs/refactor/R2-阅读位置恢复与请求身份-研究卡.md`）：正文接口 `POST /api/books/content`
 * 的入参是 `{ sourceId, chapterUrl, bookUrl }`，也就是**同一 chapterUrl 在不同书源/不同书下可以
 * 是不同正文**（换源时 URL 常常一模一样，长书分卷后 BookUrl 也可能撞）。而旧实现里预取缓存与
 * 在飞表只按 `chapterUrl` 作键，换源链路虽然 `clear()` 了缓存，但**在飞请求回包后仍会按 URL
 * 写回**，下一次同 URL 命中就会读到上一本书/上一个源的正文。
 *
 * 这里把「身份 → 请求」收成一处：
 * - 键含 `sourceId` / `bookUrl` / `chapterUrl` 三元组，换源/换书天然不共享；
 * - `clear()` 自增 generation，清空那一刻之前发起的回包一律不许再写缓存
 *   （清除在飞请求的 Promise 不会取消网络，只取消它的**写入资格**）；
 * - 只留最近 `PRELOAD_CAPACITY` 条，和旧实现一致（不随长书无界增长）。
 * - 取消是**真中止**（R3）：调用方传 `AbortSignal`，同一份在飞请求按引用计数，
 *   最后一个等待者退出才中止网络；中止不写缓存，下一次仍会回源。
 *
 * 纯函数 + 类，无 React 依赖，判据在 `web/test/ChapterContentCache.test.ts`。
 */
export interface ChapterContentIdentity {
  sourceId: string
  bookUrl: string
  chapterUrl: string
}

/** 一次正文获取的统一返回：正文 + 可选媒体地址。 */
export interface ReaderFetchedContent {
  content: string
  mediaUrl: string | null
}

/** 预取缓存上限（章）：够覆盖「上一章 + 当前 + 下一章」再留余量。 */
export const PRELOAD_CAPACITY = 12

/**
 * 缓存键。用 `\u0000` 分隔：URL、书源 id 与书名地址里都不会出现 NUL，拼接不会歧义。
 * 不参与渲染、不写日志，纯内部键。
 */
export function chapterContentKey({ sourceId, bookUrl, chapterUrl }: ChapterContentIdentity): string {
  return `${sourceId}\u0000${bookUrl}\u0000${chapterUrl}`
}

/** 一份在飞请求的共享状态：`refs` 是「还愿意等它的调用方个数」。 */
interface InFlightRequest {
  promise: Promise<ReaderFetchedContent | null>
  controller: AbortController
  refs: number
  settled: boolean
}

export class ChapterContentCache {
  private readonly entries = new Map<string, ReaderFetchedContent>()
  private readonly inFlight = new Map<string, InFlightRequest>()
  /** `clear()` 次数：在飞回包只有 generation 未变时才允许写入。 */
  private generation = 0

  constructor(
    /** 真正的取正文；失败请抛错，由 `request` 统一收成 `null` 且不写缓存。 */
    private readonly loadContent: (
      identity: ChapterContentIdentity,
      signal: AbortSignal,
    ) => Promise<ReaderFetchedContent>,
    private readonly capacity = PRELOAD_CAPACITY,
  ) {}

  /**
   * 取正文：命中缓存直接回，同身份在飞复用同一个 Promise，否则发一次请求并写缓存。
   * 失败返回 `null` 且不写缓存（下次仍会重试）。
   *
   * `signal` 取消的是**这一个调用方**：只要还有别人在等，网络请求继续跑；
   * 最后一个等待者退出才 `abort()`，被中止的请求不写缓存。
   */
  request(identity: ChapterContentIdentity, signal?: AbortSignal): Promise<ReaderFetchedContent | null> {
    const key = chapterContentKey(identity)
    if (signal?.aborted) return Promise.resolve(null)
    const cached = this.entries.get(key)
    if (cached !== undefined) return Promise.resolve({ ...cached })
    const flying = this.inFlight.get(key)
    if (flying) return this.join(flying, signal)
    const generation = this.generation
    const controller = new AbortController()
    const entry: InFlightRequest = {
      controller,
      refs: 1,
      settled: false,
      // 先占位再赋值，避免同步回包时 `finally` 里读不到自己。
      promise: Promise.resolve(null),
    }
    entry.promise = this.loadContent(identity, controller.signal)
      .then(result => {
        const mediaUrl = result.mediaUrl?.trim() || null
        // 文本章没有正文就是坏回包。以前空串会作为成功值写入缓存，界面显示空白，
        // 后续重试又直接命中这份“成功”，用户只能换章才恢复。纯媒体章可以没有文本，
        // 但必须有可播放/可打开的 mediaUrl。
        if (!result.content.trim() && !mediaUrl) return null
        const stored = { content: result.content, mediaUrl }
        this.remember(key, stored, generation)
        return { ...stored }
      })
      .catch(() => null)
      .finally(() => {
        entry.settled = true
        // 只清理自己这一代登记的那条，避免 clear() 后新请求被旧 finally 误删。
        if (this.inFlight.get(key) === entry) this.inFlight.delete(key)
      })
    this.inFlight.set(key, entry)
    this.attach(entry, signal)
    return this.view(entry, signal)
  }

  /** 后来的等待者接入同一份在飞请求：只加引用计数，不重复发网络。 */
  private join(entry: InFlightRequest, signal?: AbortSignal): Promise<ReaderFetchedContent | null> {
    if (signal?.aborted) return Promise.resolve(null)
    entry.refs += 1
    this.attach(entry, signal)
    return this.view(entry, signal)
  }

  /**
   * 调用方看到的那份 Promise：自己取消就立刻拿到 `null`，不必等别人那份网络
   * （否则「取消后仍在等」会让调用方的 clean-up 看起来没生效）。
   */
  private view(entry: InFlightRequest, signal?: AbortSignal): Promise<ReaderFetchedContent | null> {
    if (!signal) return entry.promise
    return new Promise<ReaderFetchedContent | null>(resolve => {
      let done = false
      const finish = (value: ReaderFetchedContent | null) => {
        if (done) return
        done = true
        resolve(value)
      }
      signal.addEventListener('abort', () => finish(null), { once: true })
      void entry.promise.then(finish)
    })
  }

  /** 挂上调用方的取消：退出时减引用，减到 0 才真 abort 网络。 */
  private attach(entry: InFlightRequest, signal?: AbortSignal): void {
    if (!signal) return
    const leave = () => {
      if (entry.settled) return
      entry.refs -= 1
      if (entry.refs > 0) return
      entry.controller.abort()
    }
    signal.addEventListener('abort', leave, { once: true })
    void entry.promise.finally(() => signal.removeEventListener('abort', leave))
  }

  has(identity: ChapterContentIdentity): boolean {
    return this.entries.has(chapterContentKey(identity))
  }

  /** 手动重取前忘掉一条：只按当前书籍身份删，不会误删别的书同 URL 的缓存。 */
  forget(identity: ChapterContentIdentity): void {
    this.entries.delete(chapterContentKey(identity))
  }

  /**
   * 换源/刷新目录/重切目录后整档作废：在飞请求会真的被中止（不留无人认领的
   * 僵尸网络），缓存作废并把 generation +1，迟到结果也不再写回。
   */
  clear(): void {
    this.generation += 1
    for (const entry of this.inFlight.values()) entry.controller.abort()
    this.entries.clear()
    this.inFlight.clear()
  }

  private remember(key: string, value: ReaderFetchedContent, generation: number): void {
    if (generation !== this.generation) return
    this.entries.set(key, value)
    if (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
  }
}
