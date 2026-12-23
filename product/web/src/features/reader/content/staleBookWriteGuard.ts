/**
 * 异步维护回包的书籍身份核对（纯函数，无 React / 无 DOM）。
 *
 * 目录/正文类维护请求（重切目录、刷新目录、净化规则重取）发起时闭包里捕获的
 * `currentBook` 是**那一刻**的书；await 之后用户可能已经换书或换源，同一份回包
 * 落到新书上就会把别的书的目录/正文写进界面。`handleRefreshToc` 已有同款兜底
 * （发起时捕获 `sourceId` / `bookUrl`，回包后与 `currentBookIdentityRef` 比对），
 * 其余维护路径按同一判据走这里。
 *
 * 判据见 `product/web/test/StaleWriteGuard.test.ts`。
 */
export interface BookIdentitySnapshot {
  sourceId: string
  bookUrl: string
}

/** 发起请求时捕获的书与回包后实际在屏上的书是否同一本；不同则这份结果不许再写状态。 */
export function isSameBookIdentity(a: BookIdentitySnapshot, b: BookIdentitySnapshot): boolean {
  return a.sourceId === b.sourceId && a.bookUrl === b.bookUrl
}
