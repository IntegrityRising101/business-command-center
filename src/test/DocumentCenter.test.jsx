import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import DocumentCenter from '../components/DocumentCenter.jsx';

afterEach(() => cleanup());

function baseProps(overrides = {}) {
  return {
    documents: [],
    documentFolders: [],
    currentFolder: '',
    setCurrentFolder: vi.fn(),
    preview: null,
    setPreview: vi.fn(),
    newFolder: '',
    setNewFolder: vi.fn(),
    docBotUploadTarget: '__auto__',
    setDocBotUploadTarget: vi.fn(),
    documentSearch: '',
    setDocumentSearch: vi.fn(),
    documentType: 'All',
    setDocumentType: vi.fn(),
    documentSort: 'newest',
    setDocumentSort: vi.fn(),
    documentMessage: '',
    uploading: false,
    visibleDocuments: [],
    standardFolders: ['Books & Publishing', 'Needs Review'],
    folderPath: 'user-1',
    supabase: { storage: { from: () => ({ list: vi.fn() }) } },
    uploadDocuments: vi.fn(),
    createFolder: vi.fn(),
    createStandardFolders: vi.fn(),
    moveDocument: vi.fn(),
    openDocument: vi.fn(),
    downloadDocument: vi.fn(),
    deleteDocument: vi.fn(),
    setDocuments: vi.fn(),
    setDocumentMessage: vi.fn(),
    ...overrides,
  };
}

describe('DocumentCenter navigation', () => {
  it('opens a main filing folder from its shortcut button', () => {
    const props = baseProps();
    render(<DocumentCenter {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Books & Publishing/ }));
    expect(props.setCurrentFolder).toHaveBeenCalledWith('Books & Publishing');
  });

  it('creates missing folders only from the setup button', () => {
    const props = baseProps();
    render(<DocumentCenter {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Create missing folders only/ }));
    expect(props.createStandardFolders).toHaveBeenCalledTimes(1);
  });

  it('All Documents and Back navigate up from a nested folder', () => {
    const props = baseProps({ currentFolder: 'Owner/Bot Deliveries' });
    render(<DocumentCenter {...props} />);
    expect(screen.getByText(/Bot Deliveries/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back one folder/ }));
    expect(props.setCurrentFolder).toHaveBeenCalledWith('Owner');
    fireEvent.click(screen.getByRole('button', { name: /All Documents/ }));
    expect(props.setCurrentFolder).toHaveBeenCalledWith('');
  });

  it('disables All Documents and Back at the top level', () => {
    render(<DocumentCenter {...baseProps()} />);
    expect(screen.getByRole('button', { name: /All Documents/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Back one folder/ })).toBeDisabled();
  });
});

describe('DocumentCenter folder actions', () => {
  it('marks the current filing folder shortcut as active', () => {
    render(<DocumentCenter {...baseProps({ currentFolder: 'Needs Review' })} />);
    expect(screen.getByRole('button', { name: /Needs Review/ })).toHaveClass('gold');
    expect(screen.getByRole('button', { name: /Books & Publishing/ })).not.toHaveClass('gold');
  });

  it('disables folder actions while uploading', () => {
    render(
      <DocumentCenter
        {...baseProps({ currentFolder: 'Needs Review', newFolder: 'New Folder', uploading: true })}
      />,
    );
    expect(screen.getByRole('button', { name: /Books & Publishing/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Create missing folders only/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Refresh/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Add folder/ })).toBeDisabled();
  });

  it('adds a folder from the typed name', () => {
    const props = baseProps({ newFolder: 'New Folder' });
    render(<DocumentCenter {...props} />);
    fireEvent.change(screen.getByLabelText('New folder name'), {
      target: { value: 'Renamed Folder' },
    });
    expect(props.setNewFolder).toHaveBeenCalledWith('Renamed Folder');
    const addButton = screen.getByRole('button', { name: /Add folder/ });
    expect(addButton).not.toBeDisabled();
    fireEvent.click(addButton);
    expect(props.createFolder).toHaveBeenCalledTimes(1);
  });

  it('disables Add folder until a name is typed', () => {
    render(<DocumentCenter {...baseProps({ newFolder: '   ' })} />);
    expect(screen.getByRole('button', { name: /Add folder/ })).toBeDisabled();
  });

  it('refreshes the current folder and hides marker entries', async () => {
    const list = vi.fn(async () => ({
      data: [
        { name: 'report.pdf', id: 'file-1' },
        { name: '.folder', id: null },
        { name: '', id: null },
      ],
      error: null,
    }));
    const props = baseProps({
      currentFolder: 'Needs Review',
      folderPath: 'user-1/Needs Review',
      supabase: { storage: { from: vi.fn(() => ({ list })) } },
    });
    render(<DocumentCenter {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() => {
      expect(props.setDocuments).toHaveBeenCalledWith([
        { name: 'report.pdf', id: 'file-1', _folderPath: 'Needs Review' },
      ]);
    });
    expect(props.supabase.storage.from).toHaveBeenCalledWith('private-documents');
    expect(list).toHaveBeenCalledWith('user-1/Needs Review', {
      limit: 1000,
      sortBy: { column: 'name', order: 'asc' },
    });
    expect(props.setDocumentMessage).toHaveBeenCalledWith('Refreshing private folder…');
    expect(props.setDocumentMessage).toHaveBeenCalledWith(
      'Folder refreshed. Your private files are up to date.',
    );
  });

  it('refreshes to an empty list when storage returns no data', async () => {
    const props = baseProps({
      supabase: {
        storage: { from: () => ({ list: vi.fn(async () => ({ data: null, error: null })) }) },
      },
    });
    render(<DocumentCenter {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() => expect(props.setDocuments).toHaveBeenCalledWith([]));
  });

  it('reports a refresh failure without replacing the documents', async () => {
    const props = baseProps({
      supabase: {
        storage: {
          from: () => ({
            list: vi.fn(async () => ({ data: null, error: new Error('storage unavailable') })),
          }),
        },
      },
    });
    render(<DocumentCenter {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() => {
      expect(props.setDocumentMessage).toHaveBeenCalledWith(
        'Could not refresh folder: storage unavailable',
      );
    });
    expect(props.setDocuments).not.toHaveBeenCalled();
  });
});
