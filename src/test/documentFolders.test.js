import { describe, it, expect, vi } from 'vitest';
import {
  normalizeFolderName,
  findExistingFolder,
  planStandardFolders,
  parentFolderPath,
  folderBreadcrumb,
  sanitizeFolderName,
  isDuplicateFolderError,
  visibleFolderItems,
  refreshFolderItems,
  createFolderIfMissing,
  standardFolderSetupMessage,
  createMissingStandardFolders,
} from '../lib/documentFolders.js';

describe('normalizeFolderName', () => {
  it('lowercases, trims, and hyphenates spaces', () => {
    expect(normalizeFolderName('  Books &  Publishing ')).toBe('books-&-publishing');
  });

  it('treats case and spacing variants as the same folder', () => {
    expect(normalizeFolderName('Needs Review')).toBe(normalizeFolderName('needs  review'));
    expect(normalizeFolderName('NEEDS-REVIEW')).toBe(normalizeFolderName('needs review'));
  });

  it('handles empty and missing values', () => {
    expect(normalizeFolderName('')).toBe('');
    expect(normalizeFolderName(null)).toBe('');
    expect(normalizeFolderName(undefined)).toBe('');
  });
});

describe('findExistingFolder', () => {
  const items = [
    { name: 'Books & Publishing', id: null },
    { name: 'report.pdf', id: 'file-1' },
    { name: '.folder', id: null },
  ];

  it('finds a folder despite case and spacing differences', () => {
    expect(findExistingFolder(items, 'books  & publishing')?.name).toBe('Books & Publishing');
  });

  it('does not treat files as folders', () => {
    expect(findExistingFolder(items, 'report.pdf')).toBeUndefined();
  });

  it('returns undefined when no duplicate exists', () => {
    expect(findExistingFolder(items, 'Needs Review')).toBeUndefined();
    expect(findExistingFolder([], 'Needs Review')).toBeUndefined();
    expect(findExistingFolder(null, 'Needs Review')).toBeUndefined();
  });
});

describe('planStandardFolders', () => {
  const standard = ['Books & Publishing', 'Needs Review', 'Owner/Bot Deliveries'];

  it('creates only missing folders and leaves existing ones unchanged', () => {
    const root = [
      { name: 'books & publishing', id: null },
      { name: 'Owner', id: null },
      { name: 'notes.txt', id: 'file-2' },
    ];
    const plan = planStandardFolders(root, standard);
    expect(plan.existing).toEqual(['Books & Publishing']);
    expect(plan.missing).toEqual(['Needs Review', 'Owner/Bot Deliveries']);
  });

  it('reports all existing when every standard folder is present', () => {
    const root = standard.map((name) => ({ name, id: null }));
    const plan = planStandardFolders(root, standard);
    expect(plan.missing).toEqual([]);
    expect(plan.existing).toEqual(standard);
  });

  it('handles an empty root', () => {
    const plan = planStandardFolders([], standard);
    expect(plan.missing).toEqual(standard);
    expect(plan.existing).toEqual([]);
  });
});

describe('folder navigation helpers', () => {
  it('parentFolderPath goes up one level', () => {
    expect(parentFolderPath('Owner/Bot Deliveries')).toBe('Owner');
    expect(parentFolderPath('a/b/c')).toBe('a/b');
  });

  it('parentFolderPath returns All Documents at the top', () => {
    expect(parentFolderPath('Books & Publishing')).toBe('');
    expect(parentFolderPath('')).toBe('');
    expect(parentFolderPath(null)).toBe('');
  });

  it('folderBreadcrumb joins nested folders', () => {
    expect(folderBreadcrumb('Owner/Bot Deliveries')).toBe('Owner  ›  Bot Deliveries');
    expect(folderBreadcrumb('')).toBe('All Documents');
    expect(folderBreadcrumb(null)).toBe('All Documents');
  });
});

// Mocked Supabase storage: list/upload results are consumed in order.
function mockStorage({ listResults = [], uploadResults = [] } = {}) {
  const list = vi.fn(async () => listResults.shift() ?? { data: [], error: null });
  const upload = vi.fn(async () => uploadResults.shift() ?? { error: null });
  const from = vi.fn(() => ({ list, upload }));
  return { storage: { from }, from, list, upload };
}

describe('sanitizeFolderName', () => {
  it('keeps letters, numbers, underscores, and hyphens', () => {
    expect(sanitizeFolderName('  My Folder_2-final ')).toBe('My-Folder_2-final');
  });

  it('removes other characters and collapses whitespace', () => {
    expect(sanitizeFolderName('Books &  Publishing!')).toBe('Books-Publishing');
  });

  it('returns empty for blank or missing names', () => {
    expect(sanitizeFolderName('   ')).toBe('');
    expect(sanitizeFolderName('!!!')).toBe('');
    expect(sanitizeFolderName(null)).toBe('');
    expect(sanitizeFolderName(undefined)).toBe('');
  });
});

describe('isDuplicateFolderError', () => {
  it('recognizes already-exists, duplicate, and conflict messages', () => {
    expect(isDuplicateFolderError(new Error('The resource already exists'))).toBe(true);
    expect(isDuplicateFolderError(new Error('Duplicate key'))).toBe(true);
    expect(isDuplicateFolderError(new Error('409 Conflict'))).toBe(true);
  });

  it('rejects other errors and missing errors', () => {
    expect(isDuplicateFolderError(new Error('Permission denied'))).toBe(false);
    expect(isDuplicateFolderError(new Error(''))).toBe(false);
    expect(isDuplicateFolderError(null)).toBe(false);
    expect(isDuplicateFolderError(undefined)).toBe(false);
    expect(isDuplicateFolderError({})).toBe(false);
  });
});

describe('visibleFolderItems', () => {
  it('keeps named items and hides marker or nameless entries', () => {
    const items = [
      { name: 'Books & Publishing', id: null },
      { name: 'report.pdf', id: 'file-1' },
      { name: '.folder', id: null },
      { name: '', id: null },
      { id: 'file-2' },
      null,
    ];
    expect(visibleFolderItems(items).map((item) => item.name)).toEqual([
      'Books & Publishing',
      'report.pdf',
    ]);
  });

  it('handles missing lists', () => {
    expect(visibleFolderItems(null)).toEqual([]);
    expect(visibleFolderItems(undefined)).toEqual([]);
    expect(visibleFolderItems([])).toEqual([]);
  });
});

describe('refreshFolderItems', () => {
  it('lists the private bucket and returns visible items only', async () => {
    const { storage, from, list } = mockStorage({
      listResults: [
        {
          data: [
            { name: 'Needs Review', id: null },
            { name: '.folder', id: null },
          ],
          error: null,
        },
      ],
    });
    await expect(refreshFolderItems(storage, 'user-1')).resolves.toEqual([
      { name: 'Needs Review', id: null },
    ]);
    expect(from).toHaveBeenCalledWith('private-documents');
    expect(list).toHaveBeenCalledWith('user-1', {
      limit: 1000,
      sortBy: { column: 'name', order: 'asc' },
    });
  });

  it('returns an empty list when storage returns no data', async () => {
    const { storage } = mockStorage({ listResults: [{ data: null, error: null }] });
    await expect(refreshFolderItems(storage, 'user-1')).resolves.toEqual([]);
  });

  it('throws the storage error', async () => {
    const failure = new Error('storage unavailable');
    const { storage } = mockStorage({ listResults: [{ data: null, error: failure }] });
    await expect(refreshFolderItems(storage, 'user-1')).rejects.toBe(failure);
  });
});

describe('createFolderIfMissing', () => {
  it('does nothing for a name that sanitizes to empty', async () => {
    const { storage, from } = mockStorage();
    await expect(createFolderIfMissing(storage, 'user-1', ' !!! ')).resolves.toEqual({
      status: 'invalid',
      name: '',
      items: null,
      clearName: false,
      message: '',
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('reports an existing folder without uploading a duplicate', async () => {
    const existing = { name: 'Needs Review', id: null };
    const { storage, upload } = mockStorage({
      listResults: [{ data: [existing, { name: '.folder', id: null }], error: null }],
    });
    const result = await createFolderIfMissing(storage, 'user-1', 'needs  review');
    expect(result.status).toBe('exists');
    expect(result.clearName).toBe(true);
    expect(result.items).toEqual([existing]);
    expect(result.message).toBe(
      'That folder already exists here: Needs Review. No duplicate was created.',
    );
    expect(upload).not.toHaveBeenCalled();
  });

  it('creates the folder marker and refreshes the list', async () => {
    const created = { name: 'New-Folder', id: null };
    const { storage, list, upload } = mockStorage({
      listResults: [
        { data: [], error: null },
        { data: [created], error: null },
      ],
    });
    const result = await createFolderIfMissing(storage, 'user-1', 'New Folder');
    expect(result).toEqual({
      status: 'created',
      name: 'New-Folder',
      items: [created],
      clearName: true,
      message: 'Folder created.',
    });
    expect(upload).toHaveBeenCalledWith('user-1/New-Folder/.folder', expect.any(Blob), {
      upsert: false,
      contentType: 'text/plain',
    });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('creates at the root when the folder path is empty', async () => {
    const { storage, upload } = mockStorage({
      listResults: [
        { data: null, error: null },
        { data: [], error: null },
      ],
    });
    await createFolderIfMissing(storage, '', 'Root Folder');
    expect(upload).toHaveBeenCalledWith('Root-Folder/.folder', expect.any(Blob), {
      upsert: false,
      contentType: 'text/plain',
    });
  });

  it('treats an upload duplicate error as already existing', async () => {
    const { storage } = mockStorage({
      listResults: [
        { data: [], error: null },
        { data: [{ name: 'Race-Folder', id: null }], error: null },
      ],
      uploadResults: [{ error: new Error('The resource already exists') }],
    });
    const result = await createFolderIfMissing(storage, 'user-1', 'Race Folder');
    expect(result.status).toBe('exists');
    expect(result.clearName).toBe(false);
    expect(result.items).toEqual([{ name: 'Race-Folder', id: null }]);
    expect(result.message).toBe('That folder already exists. No duplicate was created.');
  });

  it('throws non-duplicate upload errors', async () => {
    const failure = new Error('Permission denied');
    const { storage } = mockStorage({
      listResults: [{ data: [], error: null }],
      uploadResults: [{ error: failure }],
    });
    await expect(createFolderIfMissing(storage, 'user-1', 'New Folder')).rejects.toBe(failure);
  });

  it('throws list errors before uploading', async () => {
    const failure = new Error('list failed');
    const { storage, upload } = mockStorage({
      listResults: [{ data: null, error: failure }],
    });
    await expect(createFolderIfMissing(storage, 'user-1', 'New Folder')).rejects.toBe(failure);
    expect(upload).not.toHaveBeenCalled();
  });
});

describe('createMissingStandardFolders', () => {
  const standard = ['Books & Publishing', 'Needs Review', 'Owner/Bot Deliveries'];

  it('creates only the missing folders', async () => {
    const { storage, upload } = mockStorage({
      listResults: [{ data: [{ name: 'books & publishing', id: null }], error: null }],
    });
    const result = await createMissingStandardFolders(storage, 'user-1', standard);
    expect(result.created).toEqual(['Needs Review', 'Owner/Bot Deliveries']);
    expect(result.skipped).toEqual(['Books & Publishing']);
    expect(result.message).toBe(
      'Folder setup complete: 2 new folder(s) created; 1 existing folder(s) left unchanged.',
    );
    expect(upload).toHaveBeenCalledWith('user-1/Needs Review/.folder', expect.any(Blob), {
      upsert: false,
      contentType: 'text/plain',
    });
    expect(upload).toHaveBeenCalledWith(
      'user-1/Owner/Bot Deliveries/.folder',
      expect.any(Blob),
      { upsert: false, contentType: 'text/plain' },
    );
  });

  it('creates nothing when every standard folder already exists', async () => {
    const { storage, upload } = mockStorage({
      listResults: [
        { data: standard.map((name) => ({ name, id: null })), error: null },
      ],
    });
    const result = await createMissingStandardFolders(storage, 'user-1', standard);
    expect(result.created).toEqual([]);
    expect(result.skipped).toEqual(standard);
    expect(result.message).toBe(
      'All 3 standard folders already exist. No duplicates were created.',
    );
    expect(upload).not.toHaveBeenCalled();
  });

  it('skips a folder that appears between the check and the upload', async () => {
    const { storage } = mockStorage({
      listResults: [{ data: [], error: null }],
      uploadResults: [
        { error: new Error('duplicate') },
        { error: null },
        { error: null },
      ],
    });
    const result = await createMissingStandardFolders(storage, 'user-1', standard);
    expect(result.created).toEqual(['Needs Review', 'Owner/Bot Deliveries']);
    expect(result.skipped).toEqual(['Books & Publishing']);
  });

  it('throws non-duplicate upload errors', async () => {
    const failure = new Error('Permission denied');
    const { storage } = mockStorage({
      listResults: [{ data: [], error: null }],
      uploadResults: [{ error: failure }],
    });
    await expect(createMissingStandardFolders(storage, 'user-1', standard)).rejects.toBe(failure);
  });

  it('throws list errors before uploading', async () => {
    const failure = new Error('list failed');
    const { storage, upload } = mockStorage({
      listResults: [{ data: null, error: failure }],
    });
    await expect(createMissingStandardFolders(storage, 'user-1', standard)).rejects.toBe(failure);
    expect(upload).not.toHaveBeenCalled();
  });

  it('handles an empty standard folder list', async () => {
    const { storage, upload } = mockStorage({
      listResults: [{ data: null, error: null }],
    });
    const result = await createMissingStandardFolders(storage, 'user-1', []);
    expect(result).toEqual({
      created: [],
      skipped: [],
      message: 'All 0 standard folders already exist. No duplicates were created.',
    });
    expect(upload).not.toHaveBeenCalled();
  });
});

describe('standardFolderSetupMessage', () => {
  it('summarizes created and existing folders', () => {
    expect(standardFolderSetupMessage(['A'], ['B', 'C'])).toBe(
      'Folder setup complete: 1 new folder(s) created; 2 existing folder(s) left unchanged.',
    );
    expect(standardFolderSetupMessage([], ['A'])).toBe(
      'All 1 standard folders already exist. No duplicates were created.',
    );
  });
});

describe('folder helper edge cases', () => {
  it('findExistingFolder ignores empty entries', () => {
    expect(findExistingFolder([null, undefined, { name: 'Needs Review', id: null }], 'needs review')?.name).toBe(
      'Needs Review',
    );
  });

  it('planStandardFolders handles missing inputs', () => {
    expect(planStandardFolders(null, ['Needs Review'])).toEqual({
      missing: ['Needs Review'],
      existing: [],
    });
    expect(planStandardFolders([{ name: 'Needs Review', id: null }], null)).toEqual({
      missing: [],
      existing: [],
    });
    expect(planStandardFolders([null, { name: 'notes.txt', id: 'file-1' }], ['Needs Review'])).toEqual({
      missing: ['Needs Review'],
      existing: [],
    });
  });
});
