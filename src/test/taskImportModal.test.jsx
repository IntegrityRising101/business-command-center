import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const supabaseMock = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: supabaseMock }));

import TaskImportModal from '../components/TaskImportModal.jsx';

afterEach(() => cleanup());
beforeEach(() => {
  supabaseMock.from.mockReset();
});

// Records inserts per table and returns the queued results in order.
function mockInserts({ taskResult, stepResult = { error: null } } = {}) {
  const calls = { tasks: [], task_steps: [] };
  supabaseMock.from.mockImplementation((table) => ({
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

    expect(supabaseMock.from).toHaveBeenCalledWith('tasks');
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

    expect(supabaseMock.from).toHaveBeenCalledWith('task_steps');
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
    supabaseMock.from.mockImplementation(() => ({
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
