import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import BotTeam from '../components/BotTeam'

const mocks = vi.hoisted(() => ({ inserts: [], updates: [], jobs: [], invoke: vi.fn() }))

vi.mock('../lib/supabase', () => {
  const makeQuery = () => {
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      order: vi.fn(() => query),
      limit: vi.fn(() => Promise.resolve({ data: mocks.jobs, error: null })),
      insert: vi.fn((row) => { mocks.inserts.push(row); return query }),
      update: vi.fn((row) => { mocks.updates.push(row); return query }),
      single: vi.fn(() => Promise.resolve({ data: { id: 'saved-job-1', bot_name: 'Maily', title: 'Maily — saved email draft', status: 'completed', result: 'draft', created_at: new Date().toISOString() }, error: null })),
      then: (resolve) => resolve({ data: null, error: null }),
    }
    return query
  }
  return {
    supabase: {
      from: vi.fn(() => makeQuery()),
      functions: { invoke: mocks.invoke },
    },
  }
})

vi.mock('../components/BotChat', () => ({ default: () => <div data-testid="bot-chat">Bot chat</div> }))

const sampleTasks = [
  { id: 'task-1', title: 'Finish wellness app testing', category: 'Wellness App', status: 'In Progress', priority: 'high', notes: 'Run tests', due_date: '2099-01-01' },
  { id: 'task-2', title: 'Complete book workbook', category: 'Books', status: 'Done', priority: 'medium', completed_at: '2026-12-01T00:00:00Z' },
  { id: 'task-3', title: 'Research free resources', category: 'Marketing', status: 'Planned', priority: 'low' },
]

function openBot(name) {
  fireEvent.click(screen.getByRole('button', { name: 'Open ' + name + ' workspace' }))
}

async function runWorkspaceTest() {
  const button = screen.getByRole('button', { name: 'Run workspace test' })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
}

describe('BotTeam workspaces', () => {
  beforeEach(() => {
    mocks.inserts.length = 0
    mocks.updates.length = 0
    mocks.jobs = []
    mocks.invoke.mockReset()
    mocks.invoke.mockResolvedValue({ data: { control: { is_stopped: false } }, error: null })
  })

  afterEach(() => cleanup())

  it('renders the full twelve-bot roster and owner emergency control', async () => {
    render(<BotTeam tasks={sampleTasks} logs={[]} userId="owner-1" />)
    expect(screen.getByText('Meet your assistants')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open Security & Policy Monitor workspace' })).toBeInTheDocument()
    expect(screen.getByText('12 testable workspaces · MVP mode')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'STOP ALL BOT EXECUTION' })).toBeEnabled())
  })

  it('fails closed when emergency-stop status cannot be verified', async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: { message: 'control unavailable' } })
    render(<BotTeam tasks={sampleTasks} logs={[]} userId="owner-1" />)
    openBot('Brainy')
    await waitFor(() => expect(screen.getByText(/Emergency Stop status could not be verified/i)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Run workspace test' })).toBeDisabled()
    expect(mocks.inserts).toHaveLength(0)
  })

  it('runs and saves a read-only workspace review as a bot job', async () => {
    render(<BotTeam tasks={sampleTasks} logs={[]} userId="owner-1" />)
    openBot('Brainy')
    await runWorkspaceTest()
    await waitFor(() => expect(screen.getByText(/completed its workspace review and saved the result/i)).toBeInTheDocument())
    expect(mocks.inserts[0]).toMatchObject({
      user_id: 'owner-1',
      bot_name: 'Brainy',
      job_kind: 'workspace_review',
      action_type: null,
      approval_required: false,
    })
    expect(mocks.updates.length).toBeGreaterThanOrEqual(2)
  })

  it('creates and saves an editable Maily draft without sending it', async () => {
    render(<BotTeam tasks={sampleTasks} logs={[]} userId="owner-1" />)
    openBot('Maily')
    fireEvent.change(screen.getByLabelText('Recipient name (optional)'), { target: { value: 'Community Partner' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create email draft' }))
    expect(screen.getByLabelText('Editable draft').value).toContain('Hello Community Partner')
    fireEvent.click(screen.getByRole('button', { name: 'Save draft to Bot Job Center' }))
    await waitFor(() => expect(screen.getByText(/draft saved to Bot Job Center/i)).toBeInTheDocument())
    expect(mocks.inserts.some(row => row.bot_name === 'Maily' && row.action_type === null && row.result?.includes('Hello Community Partner'))).toBe(true)
  })

  it('keeps Boss Bot recommendations behind the supplied owner assignment handler', async () => {
    const onApplyAssignments = vi.fn().mockResolvedValue([{ ok: true }])
    render(<BotTeam tasks={[{ id: 'routine-1', title: 'Organize routine notes', status: 'Planned', priority: 'low' }]} logs={[]} userId="owner-1" onApplyAssignments={onApplyAssignments} />)
    openBot('Boss Bot')
    expect(screen.getByText(/Owner approval stays in control/i)).toBeInTheDocument()
    const assignButton = screen.getByRole('button', { name: 'Assign' })
    await waitFor(() => expect(assignButton).toBeEnabled())
    fireEvent.click(assignButton)
    await waitFor(() => expect(onApplyAssignments).toHaveBeenCalledTimes(1))
  })

  it('blocks new workspace jobs while the emergency stop is active', async () => {
    mocks.invoke.mockResolvedValue({ data: { control: { is_stopped: true } }, error: null })
    render(<BotTeam tasks={sampleTasks} logs={[]} userId="owner-1" />)
    await waitFor(() => expect(screen.getByText(/STOPPED — new bot jobs and task assignments are blocked/i)).toBeInTheDocument())
    openBot('Tasky')
    expect(screen.getByRole('button', { name: 'Run workspace test' })).toBeDisabled()
    expect(mocks.inserts).toHaveLength(0)
  })

  it('shows recorded wins and limits the celebration workspace to completed tasks', () => {
    render(<BotTeam tasks={sampleTasks} logs={[{ id: 'win-1', text: '🏆 Finished a milestone', date: '2026-12-01' }]} userId="owner-1" />)
    expect(screen.getByText('Finished a milestone')).toBeInTheDocument()
    openBot('Cheer Bot')
    expect(screen.getAllByText('Completed').length).toBeGreaterThan(0)
    expect(screen.getByText('Complete book workbook')).toBeInTheDocument()
  })
  it.each([
    ['Tasky', 'TASK BOARD CHECK'],
    ['Deadline Bot', 'DEADLINE SCAN'],
    ['Doc Bot', 'DOCUMENT ORGANIZATION CHECK'],
    ['Scout', 'RESEARCH QUEUE PREPARED'],
    ['Cheer Bot', 'WALL OF WINS'],
    ['Program Manager Bot', 'PROGRAM MANAGER — SOFTWARE DELIVERY COORDINATION'],
    ['Build Secretary', 'BUILD SECRETARY — DAILY ORGANIZATION'],
    ['Secretary Bot', 'SECRETARY BOT · VERIFIED ADMINISTRATIVE REPORT'],
    ['Security & Policy Monitor', 'SECURITY & POLICY MONITOR — READ-ONLY REVIEW'],
  ])('generates a read-only report for %s', async (botName, reportHeading) => {
    const tasks = [
      ...sampleTasks,
      { id: 'security-1', title: 'Review security and privacy policy', category: 'Security', status: 'In Progress', priority: 'high', approval_required: true },
      { id: 'build-1', title: 'Prepare build meeting agenda', category: 'Build', status: 'Planned', priority: 'medium' },
      { id: 'software-1', title: 'Test website release workflow', category: 'Software', status: 'In Progress', priority: 'high' },
    ]
    const { container } = render(<BotTeam tasks={tasks} logs={[{ id: 'win-2', text: '🏆 Completed a milestone', date: '2026-12-02' }]} userId="owner-1" />)
    openBot(botName)
    await runWorkspaceTest()
    await waitFor(() => expect(screen.getByText(botName + ' report')).toBeInTheDocument())
    expect(container.querySelector('.bot-run-report pre').textContent).toContain(reportHeading)
  })


  it('shows Boss verification mismatch alert', async () => {
    mocks.jobs = [{ id:'j1', bot_name:'Boss Bot', title:'Boss verify', status:'completed', job_kind:'action', action_type:'boss_verify_deadline_scan', output_payload:{verified:false,mismatches:['overdue: evidence 3, recount 4']}, created_at:new Date().toISOString(), updated_at:new Date().toISOString(), completed_at:new Date().toISOString() }]
    render(<BotTeam tasks={sampleTasks} logs={[]} userId="owner-1" />)
    await waitFor(() => expect(screen.getByText(/Boss verification did not pass/i)).toBeInTheDocument())
    expect(screen.getByText(/overdue: evidence 3, recount 4/i)).toBeInTheDocument()
  })
})
