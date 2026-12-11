/**
 * G1-02-B 身份编码/解析参考实现（评审用，非产品代码）。
 * 与 ADR-02 的正则、状态机逐条对应；产品化时整体搬入
 * `product/web/src/features/reader/content/contentIdentity.ts`。
 */
import { sha256_128 } from './sha256'

export type IdentityParse =
  | { kind: 'v2'; contentHash: string; transformHash: string }
  | { kind: 'legacy'; checksum: string }
  | { kind: 'unknown'; raw: string }
  | { kind: 'invalid'; raw: string }

const V2_RE = /^v2:sha256-128:([0-9a-f]{32}):([0-9a-f]{32})$/
/** 只认精确的旧格式；解析失败一律不回落成 legacy。 */
const LEGACY_RE = /^[0-9a-f]{8}$/

export function parseIdentity(raw: string | null | undefined): IdentityParse {
  if (typeof raw !== 'string' || raw.length === 0) return { kind: 'invalid', raw: raw ?? '' }
  const v2 = V2_RE.exec(raw)
  if (v2) return { kind: 'v2', contentHash: v2[1], transformHash: v2[2] }
  if (LEGACY_RE.test(raw)) return { kind: 'legacy', checksum: raw }
  // 已知的 v2 前缀但字段不合规：是“坏数据”，不是“未来版本”，必须降级而不是解析。
  if (/^v2:/.test(raw)) return { kind: 'invalid', raw }
  // 其他版本号才可能是未来协议，安全降级为 unknown。
  if (/^v\d+:/.test(raw)) return { kind: 'unknown', raw }
  return { kind: 'invalid', raw }
}

export function encodeIdentity(contentHash: string, transformHash: string): string {
  if (!/^[0-9a-f]{32}$/.test(contentHash) || !/^[0-9a-f]{32}$/.test(transformHash)) {
    throw new Error('contentIdentity: hash 必须是 32 位小写 hex')
  }
  return `v2:sha256-128:${contentHash}:${transformHash}`
}

export type TransformFacts = {
  engineVersion: string
  algorithmVersion: string
  scriptMode: string
  vocabularyRevision: string
}

/** 手写固定字段顺序，拒绝 `JSON.stringify(obj)` 的属性顺序偶然性。 */
export function stableTransformText(f: TransformFacts): string {
  return [
    `engine=${f.engineVersion}`,
    `algorithm=${f.algorithmVersion}`,
    `mode=${f.scriptMode}`,
    `vocab=${f.vocabularyRevision}`,
  ].join('\n')
}

export function contentHashOf(paragraphs: readonly string[]): string {
  return sha256_128(paragraphs.join('\n'))
}

export function transformHashOf(f: TransformFacts): string {
  return sha256_128(stableTransformText(f))
}

export type RestoreDecision =
  | { action: 'exact'; contentHash: string }
  | { action: 'anchor'; reason: 'transform-changed' | 'content-changed' }
  | { action: 'proportion'; reason: 'missing' | 'unknown' | 'invalid' }

/**
 * 读侧决策（ADR-02/§4.3）。默认分支（`stored` 为 undefined 或 legacy）返回 proportion，
 * 调用方仍可走 A-lite 的 `planRestore` 兜底——本函数只回答“两枚指纹相等吗”。
 */
export function decideRestore(
  stored: string | null | undefined,
  current: { contentHash: string; transformHash: string },
): RestoreDecision {
  const parsed = parseIdentity(stored)
  if (parsed.kind === 'v2') {
    const contentEqual = parsed.contentHash === current.contentHash
    const transformEqual = parsed.transformHash === current.transformHash
    if (contentEqual && transformEqual) return { action: 'exact', contentHash: parsed.contentHash }
    if (contentEqual) return { action: 'anchor', reason: 'transform-changed' }
    return { action: 'anchor', reason: 'content-changed' }
  }
  if (parsed.kind === 'legacy') return { action: 'proportion', reason: 'missing' }
  if (parsed.kind === 'unknown') return { action: 'proportion', reason: 'unknown' }
  return { action: 'proportion', reason: 'invalid' }
}
