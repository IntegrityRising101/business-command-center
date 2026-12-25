// Helpers for Document Center folder naming, duplicate prevention,
// navigation, and folder creation. Kept separate from App.jsx so the
// storage-facing logic can be unit tested with a mocked storage client.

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

// Cleans a typed folder name the same way the Document Center always has:
// letters, numbers, spaces, underscores, and hyphens only, with runs of
// whitespace collapsed to a single hyphen.
export function sanitizeFolderName(value) {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9 _-]/g, '')
    .replace(/\s+/g, '-');
}

// True when a storage upload failed only because the folder marker is
// already there, so the caller can report "already exists" instead of
// surfacing an error or creating a duplicate.
export function isDuplicateFolderError(error) {
  const message = String(error?.message || '').toLowerCase();
  return (
    message.includes('already exists') ||
    message.includes('duplicate') ||
    message.includes('conflict')
  );
}

// Items shown in the Document Center list: named entries only, with
// hidden marker entries (such as ".folder") left out.
export function visibleFolderItems(items) {
  return (items || []).filter((item) => item && item.name && !item.name.startsWith('.'));
}

const LIST_OPTIONS = { limit: 1000, sortBy: { column: 'name', order: 'asc' } };

async function listFolder(storage, folderPath) {
  const { data, error } = await storage.from('private-documents').list(folderPath, LIST_OPTIONS);
  if (error) throw error;
  return data;
}

// Lists a folder and returns only its visible items. Throws the storage
// error so the caller can show its own "could not refresh" message.
export async function refreshFolderItems(storage, folderPath) {
  return visibleFolderItems(await listFolder(storage, folderPath));
}

async function uploadFolderMarker(storage, path) {
  const { error } = await storage
    .from('private-documents')
    .upload(path, new Blob(['folder']), { upsert: false, contentType: 'text/plain' });
  return error;
}

// Creates one folder under folderPath unless a folder with the same
// normalized name is already there. Returns the outcome plus the visible
// items to show and whether the typed name should be cleared, mirroring
// the messages the Document Center has always shown. Storage failures
// other than "already exists" are thrown for the caller to report.
export async function createFolderIfMissing(storage, folderPath, rawName) {
  const name = sanitizeFolderName(rawName);
  if (!name) {
    return { status: 'invalid', name, items: null, clearName: false, message: '' };
  }
  const data = await listFolder(storage, folderPath);
  const existing = findExistingFolder(data, name);
  if (existing) {
    return {
      status: 'exists',
      name,
      items: visibleFolderItems(data),
      clearName: true,
      message: 'That folder already exists here: ' + existing.name + '. No duplicate was created.',
    };
  }
  const path = [folderPath, name, '.folder'].filter(Boolean).join('/');
  const error = await uploadFolderMarker(storage, path);
  if (error) {
    if (!isDuplicateFolderError(error)) throw error;
    return {
      status: 'exists',
      name,
      items: await refreshFolderItems(storage, folderPath),
      clearName: false,
      message: 'That folder already exists. No duplicate was created.',
    };
  }
  return {
    status: 'created',
    name,
    items: await refreshFolderItems(storage, folderPath),
    clearName: true,
    message: 'Folder created.',
  };
}

export function standardFolderSetupMessage(created, skipped) {
  return created.length
    ? `Folder setup complete: ${created.length} new folder(s) created; ${skipped.length} existing folder(s) left unchanged.`
    : `All ${skipped.length} standard folders already exist. No duplicates were created.`;
}

// Creates only the standard folders missing at the root. Folders that
// already exist (or appear between the check and the upload) are skipped
// and left unchanged; other storage failures are thrown.
export async function createMissingStandardFolders(storage, rootPath, standardFolders) {
  const rootItems = await listFolder(storage, rootPath);
  const plan = planStandardFolders(rootItems, standardFolders);
  const created = [];
  const skipped = [...plan.existing];
  for (const folder of plan.missing) {
    const error = await uploadFolderMarker(storage, [rootPath, folder, '.folder'].join('/'));
    if (error) {
      if (!isDuplicateFolderError(error)) throw error;
      skipped.push(folder);
      continue;
    }
    created.push(folder);
  }
  return { created, skipped, message: standardFolderSetupMessage(created, skipped) };
}
