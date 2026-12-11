/**
 * 简繁转换的身份四要素（G1-02-B）。`vocabularyRevision` 在 P5 前是占位符，
 * 由 `tools/gen-script-dict.mjs` 生成产物后改为真实指纹；在那之前不能拿它当“词表已版本化”。
 *
 * 口径（ADR-03）：
 * - `engineVersion`：数据来源（opencc-js 包版本）。
 * - `algorithmVersion`：转换算法（词组优先 + 台港字形）的语义版本。
 * - `vocabularyRevision`：字表/词组表构建期指纹；改表必须换值。
 */
export const ENGINE_VERSION = 'opencc-js@1.4.2'
export const ALGORITHM_VERSION = 'phrase-first+tw-chars-v1'
export const VOCABULARY_REVISION = 'sha256-128:1e6dbca645d699338de7af53e8a32b95'
