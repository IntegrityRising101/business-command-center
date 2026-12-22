import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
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
