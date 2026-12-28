/** API 客户端统一出口。按域拆分，每个 domain 对应一组后端端点。
 *
 * 导出形状是**扁平按域**（不是嵌套对象）：
 *   sources / cookies / sourceLogin / sourceBrowser / externalLogin / explore / subscriptions
 *   search / book / bookSearch / rss
 *   bookshelf / bookshelfGroups / progress / readingLog / notes / cache / tocRules /
 *   localBooks / cover / bookImage / bookMedia / replaceRules / tts
 *   backup
 *   connections / models / agentSources / comprehend / chat / chatStream / skills / prompts / taskModels / mcp
 *   brand / system / feedback
 *
 * 所有类型定义见 ./types.ts；基础 fetch 客户端见 ./client.ts。旧的扁平 `api` 对象已退役，
 * 一律用上面的按域导出（sources.list / search.run / bookshelf.add / ...）。
 */

import { request } from './client'
import { sources } from './domains/sources'
import { cookies } from './domains/sources'
import { sourceLogin } from './domains/sources'
import { sourceBrowser } from './domains/sources'
import { externalLogin } from './domains/sources'
import { explore as sourcesExplore } from './domains/sources'
import { subscriptions } from './domains/sources'

import { search } from './domains/search'
import { book } from './domains/search'
import { bookSearch } from './domains/search'
import { rss } from './domains/search'

import { bookshelf } from './domains/reader'
import { bookshelfGroups } from './domains/reader'
import { progress } from './domains/reader'
import { readingLog } from './domains/reader'
import { achievements } from './domains/reader'
import { notes } from './domains/reader'
import { cache } from './domains/reader'
import { tocRules } from './domains/reader'
import { localBooks } from './domains/reader'
import { cover } from './domains/reader'
import { bookImage } from './domains/reader'
import { bookMedia } from './domains/reader'
import { replaceRules } from './domains/reader'
import { tts } from './domains/reader'

import { backup } from './domains/backup'


import { brand } from './domains/brand'
import { system } from './domains/system'
import { feedback } from './domains/feedback'

export { request }
export * from './types'
export type { BookshelfUrlImportResult } from './domains/reader'
export type { FeedbackCategory, FeedbackInput, FeedbackItem } from './domains/feedback'

export {
  sources,
  cookies,
  sourceLogin,
  sourceBrowser,
  externalLogin,
  sourcesExplore as explore,
  subscriptions,
  search,
  book,
  bookSearch,
  rss,
  bookshelf,
  bookshelfGroups,
  progress,
  readingLog,
  achievements,
  notes,
  cache,
  tocRules,
  localBooks,
  cover,
  bookImage,
  bookMedia,
  replaceRules,
  tts,
  backup,
  brand,
  system,
  feedback,
}

/** 流式搜索：WebSocket 推事件。保持旧签名（keyword, sourceIds, onEvent, onError, onClose）。
 *
 * socket 生命周期只此一份，住在 search 域的 `search.stream` 里；这里保留具名导出，
 * 让搜索页、书源详情、AI 检索三个入口继续按旧签名调用，不再各写一份会忘记 close 的实现。
 */
export const streamSearch = search.stream
