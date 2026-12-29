import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregateHomeDashboard, serializeHomeDashboardCsv } from '../src/client/features/home-dashboard.js'

// Local calendar days, including the current day.
const day = n => new Date(2026, 11, 28 - n, 12).getTime()
function fixture(count) {
  return { updatedAt: day(0), projectionValues: {
    tokenUsage: { uncachedInputTokens: 10 * count, cacheReadTokens: 5 * count, outputTokens: 5 * count },
    contextTimeline: { model: 'beta', requests: Array.from({ length: count }, (_, i) => ({
      model: i % 2 ? 'alpha' : 'beta', timestamp: day(i),
      usage: { uncachedInputTokens: 10, cacheReadTokens: 5, outputTokens: 5 },
    })) },
  } }
}

for (const rangeDays of [7, 30]) {
  for (const metric of ['total', 'billed']) {
    test(`home dashboard scopes ${metric} usage to the same ${rangeDays} days across a long session`, () => {
      const session = fixture(rangeDays + 3)
      const data = aggregateHomeDashboard({ session }, null, { nowMs: day(0), metric, rangeDays })
      const perDay = metric === 'total' ? 20 : 15
      const tokens = rangeDays * perDay
      assert.equal(data.activeDays, rangeDays)
      assert.equal(data.displayTokens, tokens)
      assert.equal(data.messageCount, rangeDays)
      assert.equal(data.totalInput, 15 * rangeDays)
      assert.equal(data.totalCacheRead, 5 * rangeDays)
      assert.equal(data.models.length, 2)
      assert.equal(data.models.find(m => m.model === 'beta').tokens, Math.ceil(rangeDays / 2) * perDay)
      assert.equal(data.models.find(m => m.model === 'alpha').sessions, 1)
      assert.equal(data.projects[0].tokens, tokens)
      assert.equal(data.allProjects[0].tokens, tokens)
      assert.equal(data.modelDays.length, rangeDays)
      assert.equal(data.heatmap.reduce((sum, cell) => sum + cell.tokens, 0), tokens)
      assert.equal(serializeHomeDashboardCsv(data).split('\n').filter(row => row.startsWith('"day"')).length, rangeDays)
    })
  }
}

test('home dashboard preserves host totals for a partial timeline, including explicit billing', () => {
  const session = fixture(10)
  session.projectionValues.contextTimeline.requests.length = 1
  session.projectionValues.tokenUsage.billedTokens = 97
  const data = aggregateHomeDashboard({ session }, null, { nowMs: day(0), rangeDays: 7, metric: 'billed' })
  assert.equal(data.displayTokens, 97)
  assert.equal(data.models[0].tokens, 97)
  assert.equal(data.modelDays[0].models.beta, 97)
})

test('home dashboard excludes old requests even when the session metadata changed today', () => {
  const session = fixture(1)
  session.projectionValues.contextTimeline.requests[0].timestamp = day(12)
  assert.equal(aggregateHomeDashboard({ session }, null, { nowMs: day(0), rangeDays: 7 }).sessionCount, 0)
  assert.equal(aggregateHomeDashboard({ session }, null, { nowMs: day(0) }).displayTokens, 20)
})

test('dated requests still supply usage when a host omits the session aggregate', () => {
  const session = fixture(10)
  delete session.projectionValues.tokenUsage
  const data = aggregateHomeDashboard({ session }, null, { nowMs: day(0), rangeDays: 7 })
  assert.equal(data.displayTokens, 140)
  assert.equal(data.activeDays, 7)
})
