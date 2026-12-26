import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';

// In-memory Supabase stand-in: auth returns a signed-in owner, table
// queries resolve from the fixture below, and writes are recorded.
const harness = vi.hoisted(() => {
  const db = {
    tasks: [],
    stepsSummary: [],
    editSteps: [],
    deleteError: null,
    imported: [],
    calls: [],
    confirmResult: true,
  };
  function builder(table) {
    const state = { op: 'select', columns: '' };
    const result = () => {
      if (state.op === 'delete') return { data: null, error: db.deleteError };
      if (state.op === 'insert-select' && table === 'tasks') {
        return { data: db.imported, error: null };
      }
      if (state.op === 'insert' || state.op === 'upsert' || state.op === 'insert-select') {
        return { data: null, error: null };
      }
      if (table === 'tasks') return { data: db.tasks, error: null };
      if (table === 'task_steps') {
        return {
          data: state.columns.includes('task_id') ? db.stepsSummary : db.editSteps,
          error: null,
        };
      }
      return { data: [], error: null };
    };
    const query = {
      select(columns) {
        if (state.op === 'insert') state.op = 'insert-select';
        else {
          state.op = 'select';
          state.columns = columns || '';
        }
        return query;
      },
      eq() {
        return query;
      },
      order() {
        return query;
      },
      insert(rows) {
        state.op = 'insert';
        db.calls.push({ table, op: 'insert', rows });
        return query;
      },
      delete() {
        state.op = 'delete';
        db.calls.push({ table, op: 'delete' });
        return query;
      },
      upsert(rows) {
        state.op = 'upsert';
        db.calls.push({ table, op: 'upsert', rows });
        return query;
      },
      single() {
        return Promise.resolve({ data: { id: 'log-1' }, error: null });
      },
      then(resolve, reject) {
        return Promise.resolve(result()).then(resolve, reject);
      },
    };
    return query;
  }
  const supabase = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: 'user-1', email: 'owner@example.com' } } },
      }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signOut: async () => ({ error: null }),
    },
    from: vi.fn((table) => builder(table)),
    rpc: async () => ({ data: { approval_status: 'approved' }, error: null }),
    functions: { invoke: async () => ({ data: {}, error: null }) },
    storage: {
      from: () => ({
        list: async () => ({ data: [], error: null }),
        upload: async () => ({ error: null }),
      }),
    },
  };
  return { db, supabase, builder };
});

vi.mock('../lib/supabase', () => ({
  supabase: harness.supabase,
  isSupabaseConfigured: true,
}));
vi.mock('../components/BotTeam', () => ({ default: () => null }));
vi.mock('../components/BossBriefing', () => ({ default: () => null }));
vi.mock('../components/MasterPlan', () => ({ default: () => null }));
vi.mock('../components/OwnerOffice', () => ({ default: () => null }));
vi.mock('../components/DocumentCenter', () => ({ default: () => null }));
vi.mock('../components/SocialMediaCalculator', () => ({ default: () => null }));
vi.mock('../components/SocialMediaAnalytics', () => ({ default: () => null }));
vi.mock('../components/SocialAccountRegistry', () => ({ default: () => null }));

import App from '../App.jsx';
import TaskImportModal from '../components/TaskImportModal.jsx';

const { db } = harness;

function taskFixtures() {
  return [
    {
      id: 't1',
      title: 'Alpha task',
      category: 'Operations',
      status: 'Planned',
      priority: 'high',
      assigned_to: '',
      approval_required: false,
      due_date: '2000-01-01',
    },
    {
      id: 't2',
      title: 'Beta task',
      category: 'Books',
      status: 'In Progress',
      priority: 'medium',
      assigned_to: 'Tasky',
      approval_required: true,
      approval_status: 'pending',
      due_date: '2999-01-01',
    },
    {
      id: 't3',
      title: 'Gamma task',
      category: 'Operations',
      status: 'Done',
      priority: 'low',
      assigned_to: 'Christina (Owner)',
      approval_required: true,
      approval_status: 'approved',
    },
    {
      id: 't4',
      title: 'Delta task',
      category: 'Marketing',
      status: 'Blocked',
      priority: 'medium',
      assigned_to: 'Doc Bot',
      approval_required: false,
    },
  ];
}

beforeEach(() => {
  db.tasks = taskFixtures();
  db.stepsSummary = [
    { task_id: 't1', status: 'Done' },
    { task_id: 't1', status: 'Planned' },
  ];
  db.editSteps = [
    {
      id: 's1',
      task_id: 't1',
      title: 'First step',
      status: 'Done',
      sort_order: 0,
      due_date: '2026-12-20',
      assigned_to: 'Tasky',
      depends_on_step_id: null,
    },
    {
      id: 's2',
      task_id: 't1',
      title: 'Second step',
      status: 'Planned',
      sort_order: 1,
      due_date: '',
      assigned_to: '',
      depends_on_step_id: 's1',
    },
  ];
  db.deleteError = null;
  db.imported = [];
  db.calls = [];
  db.confirmResult = true;
  harness.supabase.from.mockReset();
  harness.supabase.from.mockImplementation((table) => harness.builder(table));
  vi.spyOn(window, 'confirm').mockImplementation(() => db.confirmResult);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function renderApp() {
  const view = render(<App />);
  await screen.findByText('Meet the Bot Squad');
  return view;
}

async function openTaskBoard() {
  fireEvent.click(screen.getByRole('button', { name: 'Tasks' }));
  await screen.findByText('Task Board');
}

function taskCard(title) {
  return screen.getByText(title).closest('article');
}

describe('App task board', () => {
  it('shows tasks with owner, approval, due, and step details', async () => {
    await renderApp();
    await openTaskBoard();
    expect(screen.getByText('Alpha task')).toBeInTheDocument();
    expect(screen.getByText('Beta task')).toBeInTheDocument();
    expect(screen.getByText('Gamma task')).toBeInTheDocument();
    expect(screen.getByText('Delta task')).toBeInTheDocument();
    expect(await screen.findByText(/Steps: 1\/2 complete/)).toBeInTheDocument();
    expect(within(taskCard('Alpha task')).getByText(/Unassigned/)).toBeInTheDocument();
    expect(within(taskCard('Alpha task')).getByText(/Overdue · 2000-01-01/)).toBeInTheDocument();
    expect(within(taskCard('Beta task')).getByText(/Assigned: Tasky/)).toBeInTheDocument();
    expect(
      within(taskCard('Beta task')).getByText(/Pending Christina’s approval/),
    ).toBeInTheDocument();
    expect(within(taskCard('Gamma task')).getByText(/Approved by owner/)).toBeInTheDocument();
    expect(screen.getByText(/open task need an owner/)).toBeInTheDocument();
  });

  it('filters the board and approves and restatuses tasks', async () => {
    const { container } = await renderApp();
    await openTaskBoard();

    fireEvent.click(screen.getByRole('button', { name: 'Review unassigned tasks' }));
    expect(screen.getByText('Alpha task')).toBeInTheDocument();
    expect(screen.queryByText('Beta task')).not.toBeInTheDocument();
    fireEvent.change(container.querySelector('.filters select'), { target: { value: 'All' } });
    expect(screen.getByText('Beta task')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Search task title'), {
      target: { value: 'alpha' },
    });
    expect(screen.queryByText('Beta task')).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Search task title'), {
      target: { value: '' },
    });

    fireEvent.change(screen.getByLabelText('Filter by owner'), { target: { value: 'Tasky' } });
    expect(screen.queryByText('Alpha task')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by owner'), { target: { value: 'All' } });

    fireEvent.change(screen.getByLabelText('Filter by priority'), {
      target: { value: 'high' },
    });
    expect(screen.queryByText('Beta task')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by priority'), { target: { value: 'All' } });

    fireEvent.change(screen.getByLabelText('Filter by deadline'), {
      target: { value: 'Overdue' },
    });
    expect(screen.getByText('Alpha task')).toBeInTheDocument();
    expect(screen.queryByText('Beta task')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filter by deadline'), { target: { value: 'All' } });

    for (const sort of ['title', 'due', 'newest', 'priority']) {
      fireEvent.change(screen.getByLabelText('Sort tasks'), { target: { value: sort } });
    }
    expect(screen.getByText('Beta task')).toBeInTheDocument();

    fireEvent.click(within(taskCard('Beta task')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/Owner approval recorded for: Beta task/)).toBeInTheDocument();

    const statusSelect = taskCard('Alpha task').querySelector('.taskbottom select');
    fireEvent.change(statusSelect, { target: { value: 'In Progress' } });
    expect(await screen.findByText('Task update saved.')).toBeInTheDocument();
    expect(db.calls.some((call) => call.op === 'upsert')).toBe(true);
  });
});

describe('App CSV task import wiring', () => {
  it('opens the import modal from the Task Board and adds imported tasks', async () => {
    db.imported = [
      {
        id: 'new-1',
        title: 'Imported task',
        category: 'Operations',
        status: 'Planned',
        priority: 'medium',
      },
    ];
    const { container } = await renderApp();
    await openTaskBoard();

    fireEvent.click(screen.getByRole('button', { name: /Import tasks/ }));
    expect(screen.getByRole('dialog', { name: /Import tasks/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Import tasks/ }));
    const input = container.querySelector('input[type="file"]');
    const csv = 'title,category\nImported task,Operations\n';
    const file = new File([csv], 'tasks.csv', { type: 'text/csv' });
    file.text = async () => csv;
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(await screen.findByRole('button', { name: /Import 1 tasks/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Imported task')).toBeInTheDocument();
    expect(screen.getByText('1 tasks imported successfully.')).toBeInTheDocument();
  });
});

describe('App task editor', () => {
  it('edits steps in the task modal and cancels without saving', async () => {
    await renderApp();
    await openTaskBoard();
    fireEvent.click(within(taskCard('Alpha task')).getByRole('button', { name: 'Edit' }));
    expect(await screen.findByText('Edit task')).toBeInTheDocument();
    expect(await screen.findByDisplayValue('First step')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Second step')).toBeInTheDocument();
    expect(screen.getByText('2 steps')).toBeInTheDocument();

    const stepInput = screen.getByLabelText('New task step');
    fireEvent.change(stepInput, { target: { value: 'Third step' } });
    fireEvent.click(screen.getByRole('button', { name: /Add step/ }));
    expect(screen.getByDisplayValue('Third step')).toBeInTheDocument();

    fireEvent.change(stepInput, { target: { value: 'Fourth step' } });
    fireEvent.keyDown(stepInput, { key: 'a' });
    fireEvent.keyDown(stepInput, { key: 'Enter' });
    expect(screen.getByDisplayValue('Fourth step')).toBeInTheDocument();
    expect(screen.getByText('4 steps')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Move step 2 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move step 1 down' }));
    fireEvent.change(screen.getByLabelText('Step 1 title'), {
      target: { value: 'First step renamed' },
    });
    expect(screen.getByDisplayValue('First step renamed')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Step 1 status'), { target: { value: 'Done' } });
    fireEvent.change(screen.getByLabelText('Step 1 due date'), {
      target: { value: '2026-12-24' },
    });
    fireEvent.change(screen.getByLabelText('Step 2 prerequisite'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Step 1 assignee'), { target: { value: 'Doc Bot' } });

    fireEvent.click(screen.getByRole('button', { name: 'Remove step 4' }));
    expect(screen.getByText('3 steps')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Fourth step')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Edit task')).not.toBeInTheDocument();
  });

  it('opens a blank new-task modal with no delete button', async () => {
    await renderApp();
    await openTaskBoard();
    fireEvent.click(screen.getByRole('button', { name: '+ Add' }));
    expect(await screen.findByText('New task')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('New task')).not.toBeInTheDocument();
  });
});

describe('App task delete confirmation', () => {
  it('keeps the task when deletion is not confirmed', async () => {
    db.confirmResult = false;
    await renderApp();
    await openTaskBoard();
    fireEvent.click(within(taskCard('Alpha task')).getByRole('button', { name: 'Edit' }));
    expect(await screen.findByText('Edit task')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(window.confirm).toHaveBeenCalledWith(
      'Delete this task permanently? This cannot be undone.',
    );
    await waitFor(() => expect(screen.getByText('Edit task')).toBeInTheDocument());
    expect(db.calls.some((call) => call.op === 'delete')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Alpha task')).toBeInTheDocument();
  });

  it('keeps the task when the delete fails, then deletes after confirmation', async () => {
    db.deleteError = new Error('delete denied');
    await renderApp();
    await openTaskBoard();
    fireEvent.click(within(taskCard('Alpha task')).getByRole('button', { name: 'Edit' }));
    expect(await screen.findByText('Edit task')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(
      await screen.findByText('Task was not deleted: delete denied'),
    ).toBeInTheDocument();
    expect(screen.getByText('Edit task')).toBeInTheDocument();

    db.deleteError = null;
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByText('Edit task')).not.toBeInTheDocument());
    expect(screen.queryByText('Alpha task')).not.toBeInTheDocument();
    expect(screen.getByText('Task deleted.')).toBeInTheDocument();
    expect(db.calls.filter((call) => call.op === 'delete')).toHaveLength(2);
  });
});

// --- TaskImportModal tests (merged here so the Sonar workflow, which
// lists this file, also runs the App delete/import tests above) ---
// Records inserts per table and returns the queued results in order.
function mockInserts({ taskResult, stepResult = { error: null } } = {}) {
  const calls = { tasks: [], task_steps: [] };
  harness.supabase.from.mockImplementation((table) => ({
    insert: (rows) => {
      calls[table].push(rows);
      if (table === 'tasks') {
        return { select: async () => taskResult };
      }
      return Promise.resolve(stepResult);
    },
  }));
  return calls;
}

function renderModal(overrides = {}) {
  const props = {
    tasks: [{ title: 'Existing task', category: 'Operations' }],
    userId: 'user-1',
    onClose: vi.fn(),
    onImported: vi.fn(),
    ...overrides,
  };
  const view = render(<TaskImportModal {...props} />);
  return { props, ...view };
}

async function uploadCsv(container, content, name = 'tasks.csv') {
  const input = container.querySelector('input[type="file"]');
  const file = new File([content], name, { type: 'text/csv' });
  file.text = async () => content;
  fireEvent.change(input, { target: { files: [file] } });
  return file;
}

const HEADER =
  'title,category,status,priority,start_date,due_date,expected_outcome,assigned_to,approval_required,notes,steps';

describe('TaskImportModal rendering', () => {
  it('renders the dialog with import disabled until a file is chosen', () => {
    const { props } = renderModal();
    expect(screen.getByRole('dialog', { name: /Import tasks/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import 0 tasks/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Close/ }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it('downloads the CSV template', () => {
    const createObjectURL = vi.fn(() => 'blob:template');
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: /Download task import template/ }));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(createObjectURL.mock.calls[0][0]).toBeInstanceOf(Blob);
    expect(click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:template');
    click.mockRestore();
  });

  it('ignores a file change with no file selected', () => {
    const { container } = renderModal();
    const input = container.querySelector('input[type="file"]');
    fireEvent.change(input, { target: { files: [] } });
    expect(screen.queryByText(/Selected file:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('TaskImportModal file validation', () => {
  it('rejects non-CSV files', async () => {
    const { container } = renderModal();
    await uploadCsv(container, 'not a csv', 'tasks.xlsx');
    expect(await screen.findByRole('alert')).toHaveTextContent(/save your Excel or Google Sheets file as CSV/);
    expect(screen.getByText(/Selected file: tasks\.xlsx/)).toBeInTheDocument();
  });

  it('rejects a file with only a header row', async () => {
    const { container } = renderModal();
    await uploadCsv(container, HEADER + '\n');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /needs a header row and at least one task row/,
    );
  });

  it('rejects a file without the required title column', async () => {
    const { container } = renderModal();
    await uploadCsv(container, 'name,category\nSomething,Operations\n');
    expect(await screen.findByRole('alert')).toHaveTextContent(/required “title” column is missing/);
  });

  it('reports files that cannot be read', async () => {
    const { container } = renderModal();
    const input = container.querySelector('input[type="file"]');
    const file = new File(['x'], 'tasks.csv', { type: 'text/csv' });
    file.text = async () => {
      throw new Error('read failed');
    };
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The CSV could not be read: read failed',
    );
  });
});

describe('TaskImportModal preview', () => {
  it('previews valid, duplicate, and missing-title rows with normalized statuses', async () => {
    const { container } = renderModal();
    const csv = [
      HEADER,
      '"Plan, then launch",Books,doing,high,2026-12-01,2026-12-20,Launched,Tasky,yes,Note,"Outline|Draft"',
      'Existing task,operations,completed,low,,,,,false,,',
      ',Operations,waiting,medium,,,,,false,,',
      'Mystery status task,,something-else,urgent,,,,,false,,',
      '',
    ].join('\r\n');
    await uploadCsv(container, csv);
    expect(await screen.findByText('Plan, then launch')).toBeInTheDocument();
    expect(screen.getByText('Rows found')).toBeInTheDocument();
    expect(screen.getByText('Ready to import')).toBeInTheDocument();
    expect(screen.getByText('Already exists on Task Board')).toBeInTheDocument();
    expect(screen.getByText('Missing task title')).toBeInTheDocument();
    expect(screen.getByText('In Progress')).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('Blocked')).toBeInTheDocument();
    // Unknown status falls back to Planned; blank category to Operations.
    expect(screen.getByText('Mystery status task')).toBeInTheDocument();
    expect(screen.getAllByText('Planned').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Operations').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /Import 2 tasks/ })).not.toBeDisabled();
  });

  it('handles quoted quotes, BOM, spaced headers, and short rows', async () => {
    const { container } = renderModal({ tasks: [] });
    const csv = '\ufeff Title , Category \n"Say ""hello""",Marketing\nShort row\n';
    await uploadCsv(container, csv);
    expect(await screen.findByText('Say "hello"')).toBeInTheDocument();
    expect(screen.getByText('Short row')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import 2 tasks/ })).not.toBeDisabled();
  });

  it('shows only the first 50 rows in the preview', async () => {
    const { container } = renderModal({ tasks: [] });
    const rows = Array.from({ length: 51 }, (_, i) => `Task ${i + 1},Operations`);
    await uploadCsv(container, ['title,category', ...rows].join('\n'));
    expect(
      await screen.findByText(/Showing first 50 rows\. All valid rows will be imported\./),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import 51 tasks/ })).not.toBeDisabled();
  });
});

describe('TaskImportModal importing', () => {
  it('inserts valid tasks and their steps, then reports the import', async () => {
    const imported = [
      { id: 'new-1', title: 'Plan, then launch' },
      { id: 'new-2', title: 'Finished task' },
    ];
    const calls = mockInserts({ taskResult: { data: imported, error: null } });
    const { container, props } = renderModal();
    const csv = [
      HEADER,
      '"Plan, then launch",Books,doing,high,2026-12-01,2026-12-20,Launched,Tasky,yes,Note,"Outline| Draft |"',
      'Finished task,,completed,urgent,,,,,required,,',
      'Existing task,Operations,Planned,medium,,,,,false,,',
    ].join('\n');
    await uploadCsv(container, csv);
    fireEvent.click(await screen.findByRole('button', { name: /Import 2 tasks/ }));
    await waitFor(() => expect(props.onImported).toHaveBeenCalledWith(imported));

    expect(harness.supabase.from).toHaveBeenCalledWith('tasks');
    expect(calls.tasks).toHaveLength(1);
    const [first, second] = calls.tasks[0];
    expect(first).toMatchObject({
      user_id: 'user-1',
      title: 'Plan, then launch',
      category: 'Books',
      status: 'In Progress',
      priority: 'high',
      start_date: '2026-12-01',
      due_date: '2026-12-20',
      expected_outcome: 'Launched',
      assigned_to: 'Tasky',
      approval_required: true,
      approval_status: 'pending',
      notes: 'Note',
      completed_at: null,
    });
    expect(second).toMatchObject({
      user_id: 'user-1',
      title: 'Finished task',
      category: 'Operations',
      status: 'Done',
      priority: 'medium',
      start_date: null,
      due_date: null,
      expected_outcome: null,
      assigned_to: null,
      approval_required: true,
      approval_status: 'pending',
      notes: '',
    });
    expect(second.completed_at).toBeTruthy();

    expect(harness.supabase.from).toHaveBeenCalledWith('task_steps');
    expect(calls.task_steps).toHaveLength(1);
    expect(calls.task_steps[0]).toHaveLength(2);
    expect(calls.task_steps[0][0]).toMatchObject({
      task_id: 'new-1',
      title: 'Outline',
      status: 'Planned',
      sort_order: 0,
      depends_on_step_id: null,
    });
    expect(calls.task_steps[0][1]).toMatchObject({
      task_id: 'new-1',
      title: 'Draft',
      sort_order: 1,
    });
    expect(calls.task_steps[0][0].id).toBeTruthy();
    expect(calls.task_steps[0][0].updated_at).toBeTruthy();
  });

  it('imports without steps when none are provided', async () => {
    const imported = [{ id: 'new-1', title: 'Plain task' }];
    const calls = mockInserts({ taskResult: { data: imported, error: null } });
    const { container, props } = renderModal({ tasks: [] });
    await uploadCsv(container, 'title,approval_required\nPlain task,1\nOther task,no\n');
    fireEvent.click(await screen.findByRole('button', { name: /Import 2 tasks/ }));
    await waitFor(() => expect(props.onImported).toHaveBeenCalled());
    expect(calls.tasks[0][0]).toMatchObject({
      approval_required: true,
      approval_status: 'pending',
    });
    expect(calls.tasks[0][1]).toMatchObject({
      approval_required: false,
      approval_status: 'not_required',
    });
    expect(calls.task_steps).toHaveLength(0);
  });

  it('shows the importing state while the insert is pending', async () => {
    let resolveInsert;
    harness.supabase.from.mockImplementation(() => ({
      insert: () => ({
        select: () =>
          new Promise((resolve) => {
            resolveInsert = resolve;
          }),
      }),
    }));
    const { container, props } = renderModal({ tasks: [] });
    await uploadCsv(container, 'title\nPending task\n');
    fireEvent.click(await screen.findByRole('button', { name: /Import 1 tasks/ }));
    expect(await screen.findByText(/Importing tasks securely/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Importing…/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    resolveInsert({ data: [{ id: 'new-1', title: 'Pending task' }], error: null });
    await waitFor(() => expect(props.onImported).toHaveBeenCalled());
  });

  it('reports a database failure and adds nothing', async () => {
    mockInserts({
      taskResult: { data: null, error: new Error('insert denied') },
    });
    const { container, props } = renderModal({ tasks: [] });
    await uploadCsv(container, 'title\nBlocked task\n');
    fireEvent.click(await screen.findByRole('button', { name: /Import 1 tasks/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Import failed. No tasks were added. insert denied',
    );
    expect(props.onImported).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Import 1 tasks/ })).not.toBeDisabled();
  });

  it('still reports imported tasks when their steps cannot be saved', async () => {
    const imported = [{ id: 'new-1', title: 'Task with steps' }];
    mockInserts({
      taskResult: { data: imported, error: null },
      stepResult: { error: new Error('steps denied') },
    });
    const { container, props } = renderModal({ tasks: [] });
    await uploadCsv(container, 'title,steps\nTask with steps,"One|Two"\n');
    fireEvent.click(await screen.findByRole('button', { name: /Import 1 tasks/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Tasks were imported, but their steps could not be saved: steps denied/,
    );
    expect(props.onImported).toHaveBeenCalledWith(imported);
  });

  it('handles an empty insert result', async () => {
    const calls = mockInserts({ taskResult: { data: null, error: null } });
    const { container, props } = renderModal({ tasks: [] });
    await uploadCsv(container, 'title,steps\nGhost task,"One|Two"\n');
    fireEvent.click(await screen.findByRole('button', { name: /Import 1 tasks/ }));
    await waitFor(() => expect(props.onImported).toHaveBeenCalledWith([]));
    expect(calls.task_steps).toHaveLength(0);
  });
});
