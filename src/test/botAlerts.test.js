import { describe, expect, it } from 'vitest'
import { deriveBotAlerts } from '../lib/botAlerts'

const NOW = Date.parse('2026-12-20T14:00:00Z')
const job = (overrides = {}) => ({
  id: 'job-1',
  bot_name: 'Boss Bot',
  title: 'Verify deadline scan',
  status: 'completed',
  action_type: 'boss_verify_deadline_scan',
  output_payload: { verified: true },
  created_at: '2026-12-20T13:00:00Z',
  completed_at: '2026-12-20T13:01:00Z',
  ...overrides,
})

describe('deriveBotAlerts', () => {
  it('flags a completed Boss verification that recorded verified=false', () => {
    const alerts = deriveBotAlerts(
      [job({ output_payload: { verified: false, mismatches: ['overdue: evidence 3, recount 4'] } })],
      { now: NOW },
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0].kind).toBe('boss_verification_mismatch')
    expect(alerts[0].detail).toContain('overdue: evidence 3, recount 4')
    expect(alerts[0].nextStep).toMatch(/Do not treat that bot result as verified/)
  })

  it('does not flag a passing Boss verification or a completed bot job', () => {
    const alerts = deriveBotAlerts(
      [
        job(),
        job({ id: 'job-2', bot_name: 'Deadline Bot', action_type: 'deadline_scan', output_payload: { counts: {} } }),
      ],
      { now: NOW },
    )
    expect(alerts).toEqual([])
  })

  it('flags failed and dead-lettered jobs with bot, action, and error', () => {
    const alerts = deriveBotAlerts(
      [
        job({
          id: 'job-3',
          bot_name: 'Brainy',
          action_type: 'brainy_analysis_scan',
          status: 'failed',
          failure_code: 'dead_letter',
          attempt_count: 3,
          max_attempts: 3,
          error: 'worker timeout',
          output_payload: null,
        }),
      ],
      { now: NOW },
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0].kind).toBe('job_failed')
    expect(alerts[0].botName).toBe('Brainy')
    expect(alerts[0].actionType).toBe('brainy_analysis_scan')
    expect(alerts[0].detail).toMatch(/Dead-lettered after 3 of 3 attempts/)
    expect(alerts[0].detail).toContain('worker timeout')
  })

  it('flags a failed Boss verification job separately', () => {
    const alerts = deriveBotAlerts(
      [job({ status: 'failed', failure_code: 'dead_letter', error: 'lease expired', output_payload: null })],
      { now: NOW },
    )
    expect(alerts[0].kind).toBe('boss_verification_failed')
  })

  it('clears an alert when a later run of the same bot and action succeeds', () => {
    const failed = job({
      id: 'old',
      bot_name: 'Brainy',
      action_type: 'brainy_analysis_scan',
      status: 'failed',
      error: 'boom',
      output_payload: null,
      created_at: '2026-12-19T13:00:00Z',
      completed_at: '2026-12-19T13:05:00Z',
    })
    const recovered = job({
      id: 'new',
      bot_name: 'Brainy',
      action_type: 'brainy_analysis_scan',
      output_payload: { counts: {} },
    })
    expect(deriveBotAlerts([recovered, failed], { now: NOW })).toEqual([])
  })

  it('does not clear a mismatch with a later verification that also failed to verify', () => {
    const first = job({
      id: 'old',
      output_payload: { verified: false },
      created_at: '2026-12-19T13:00:00Z',
      completed_at: '2026-12-19T13:01:00Z',
    })
    const second = job({ id: 'new', output_payload: { verified: false } })
    const alerts = deriveBotAlerts([second, first], { now: NOW })
    expect(alerts.map((a) => a.id)).toEqual(['new', 'old'])
  })

  it('flags a job stuck queued past the threshold, but not while Emergency Stop is active', () => {
    const stuck = job({
      id: 'stuck',
      bot_name: 'Deadline Bot',
      action_type: 'deadline_scan',
      status: 'queued',
      output_payload: null,
      created_at: '2026-12-20T07:00:00Z',
      completed_at: null,
      updated_at: '2026-12-20T07:00:00Z',
    })
    expect(deriveBotAlerts([stuck], { now: NOW })[0].kind).toBe('job_stale')
    expect(deriveBotAlerts([stuck], { now: NOW, executionStopped: true })).toEqual([])
  })

  it('still shows failures while Emergency Stop is active, with a resume warning', () => {
    const alerts = deriveBotAlerts(
      [job({ status: 'failed', error: 'boom', output_payload: null })],
      { now: NOW, executionStopped: true },
    )
    expect(alerts).toHaveLength(1)
    expect(alerts[0].nextStep).toMatch(/Emergency Stop is active/)
  })

  it('ignores alerts older than the 14-day window and tolerates bad rows', () => {
    const old = job({
      status: 'failed',
      error: 'ancient',
      output_payload: null,
      created_at: '2026-11-01T13:00:00Z',
      completed_at: '2026-11-01T13:01:00Z',
    })
    expect(deriveBotAlerts([old, null, {}, { status: 'failed' }], { now: NOW })).toEqual([])
    expect(deriveBotAlerts(null, { now: NOW })).toEqual([])
  })
})
