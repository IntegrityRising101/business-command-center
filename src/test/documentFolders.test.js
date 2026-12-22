import { describe, it, expect } from 'vitest';
import {
  normalizeFolderName,
  findExistingFolder,
  planStandardFolders,
  parentFolderPath,
  folderBreadcrumb,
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
