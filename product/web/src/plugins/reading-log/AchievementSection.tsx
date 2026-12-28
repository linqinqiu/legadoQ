import React from 'react'
import type { BookshelfItem, ReadingLogEntry } from '../../lib/api'
import { evaluateAchievements, formatAchievementValue, summarizeAchievements } from './achievements'

/**
 * 阅读记录页里的「成就」独立区块：紧凑单行列表（名称 / 档位点 / 进度条 / 数值）。
 * 只读展示，不占新页面、不改已有汇总；数据由页面取好的近一年记录与书架传入。
 */
export function AchievementSection({
  entries,
  books,
}: {
  entries: readonly ReadingLogEntry[]
  books: readonly BookshelfItem[]
}) {
  const list = evaluateAchievements({ entries, books })
  const summary = summarizeAchievements(list)
  return (
    <section className="reading-achievements" aria-label="阅读成就">
      <div className="reading-achievements-head">
        <h3 className="reading-log-section-title">成就</h3>
        <span className="reading-achievements-count">
          已解锁 {summary.unlockedTiers} / {summary.totalTiers}
        </span>
      </div>
      <ul className="reading-achievements-list">
        {list.map(item => (
          <li
            key={item.def.id}
            className={`achievement-row${item.unlocked ? ' is-unlocked' : ''}`}
            data-achievement={item.def.id}
            data-tier={item.tierIndex}
          >
            <span className="achievement-title" title={item.def.description}>{item.def.title}</span>
            <span className="achievement-chips" aria-hidden="true">
              {item.def.tiers.map((tier, index) => (
                <i key={tier} className={index <= item.tierIndex ? 'on' : ''} />
              ))}
            </span>
            <span className="achievement-bar" aria-hidden="true">
              <span style={{ width: `${Math.round(item.tierProgress * 100)}%` }} />
            </span>
            <span className="achievement-meta">
              {item.nextTarget === null
                ? `全部达成 · ${formatAchievementValue(item.value, item.def.unit)}`
                : `${formatAchievementValue(item.value, item.def.unit)} / ${formatAchievementValue(item.nextTarget, item.def.unit)}`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
