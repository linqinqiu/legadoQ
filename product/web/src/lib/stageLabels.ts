/**
 * 后端 `Metrics` 的阶段 id → 中文名。
 *
 * 这张表放在 `lib/` 而不是组件里，是为了让「运行诊断」和任何将来要念阶段名的
 * 地方用同一份词表：后端新增阶段（例如 2026-12-01 的 `rate` 限速等待）时，
 * 界面不该冒出一个裸英文 id。没登记的阶段原样返回，宁可露出 id 也不吞掉。
 */
const STAGE_LABELS: Record<string, string> = {
  search: '搜索',
  explore: '发现',
  details: '详情',
  toc: '目录',
  content: '正文',
  js: '脚本',
  http: '网络',
  /** 每源 `concurrentRate` 的排队等待：等得越久，说明这个源被限得越狠。 */
  rate: '限速',
  parse: '解析',
  db: '数据库',
}

export function stageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage
}
