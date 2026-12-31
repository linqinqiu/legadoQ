import React from 'react'
import type { AchievementView } from '../../lib/api'
import { achievementMeta, summarizeAchievements } from './achievements'

/**
 * 阅读记录页里的「成就」独立区块：紧凑单行列表（名称 / 档位点 / 进度条 / 数值）。
 * 只读展示，不占新页面、不改已有汇总；数值与档位由服务端 `GET /api/achievements` 给出。
 */
export function AchievementSection({ achievements }: { achievements: readonly AchievementView[] }) {
  const summary = summarizeAchievements(achievements)
  return (
    <section className="reading-achievements" aria-label="阅读成就">
      <div className="reading-achievements-head">
        <h3 className="reading-log-section-title">成就</h3>
        <span className="reading-achievements-count">
          已解锁 {summary.unlockedTiers} / {summary.totalTiers}
        </span>
      </div>
      <ul className="reading-achievements-list">
        {achievements.map(item => (
          <li
            key={item.id}
            className={`achievement-row${item.unlocked ? ' is-unlocked' : ''}`}
            data-achievement={item.id}
            data-tier={item.tierIndex}
          >
            <span className="achievement-title" title={item.description}>{item.title}</span>
            <span className="achievement-chips" aria-hidden="true">
              {item.tiers.map((tier, index) => (
                <i key={tier} className={index <= item.tierIndex ? 'on' : ''} />
              ))}
            </span>
            <span className="achievement-bar" aria-hidden="true">
              <span style={{ width: `${Math.round(item.tierProgress * 100)}%` }} />
            </span>
            <span className="achievement-meta">{achievementMeta(item)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
