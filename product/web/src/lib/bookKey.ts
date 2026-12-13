/**
 * 「这本书是谁」的唯一键形状：`书源 id \u0000 书籍 URL`。
 *
 * 用 NUL 分隔而不是 `:`/`|`，因为书源 id 与书籍 URL 里都不会出现 NUL，
 * 拼接不会有歧义；换分隔符会让所有按此键做的缓存/去重一起失效。
 *
 * 搜索里去重用的是「书名 \u0000 作者」（见 `searchStore`），不是这个键——
 * 两个语义不同，别混用。
 */
export function bookKey(sourceId: string, bookUrl: string): string {
  return `${sourceId}\u0000${bookUrl}`
}
