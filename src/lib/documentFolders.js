// Pure helpers for Document Center folder naming, duplicate prevention,
// and navigation. Kept separate from App.jsx so they can be unit tested.

export function normalizeFolderName(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, '-')
    .toLocaleLowerCase();
}

// Storage list items with no id are folders. Returns the existing folder
// whose normalized name matches, or undefined when there is no duplicate.
export function findExistingFolder(items, name) {
  const target = normalizeFolderName(name);
  return (items || []).find(
    (item) => item && !item.id && normalizeFolderName(item.name) === target,
  );
}

// Splits the standard folders into those already present at the root
// (left unchanged) and those still missing (safe to create).
export function planStandardFolders(rootItems, standardFolders) {
  const existingNames = new Set(
    (rootItems || [])
      .filter((item) => item && !item.id)
      .map((item) => normalizeFolderName(item.name)),
  );
  const missing = [];
  const existing = [];
  for (const folder of standardFolders || []) {
    if (existingNames.has(normalizeFolderName(folder))) {
      existing.push(folder);
    } else {
      missing.push(folder);
    }
  }
  return { missing, existing };
}

// Parent of a nested folder path, or '' (All Documents) at the top level.
export function parentFolderPath(currentFolder) {
  const current = String(currentFolder || '');
  if (!current.includes('/')) return '';
  return current.slice(0, current.lastIndexOf('/'));
}

// Breadcrumb label for the current folder path.
export function folderBreadcrumb(currentFolder) {
  const current = String(currentFolder || '');
  if (!current) return 'All Documents';
  return current.split('/').join('  ›  ');
}
