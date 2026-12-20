type Change = {fileId?:string, file?:{id?:string}, removed?:boolean};

// Only coalesce identical snapshots within one connection and one API page.
// Preserve transitions such as rename, removal, restore and A -> B -> A.
export function uniqueDriveChanges<T extends Change>(page: readonly T[]): T[] {
  const last = new Map<string,string>();
  return page.filter(change => {
    const id = change.fileId || change.file?.id;
    if (!id) return true;
    if (change.removed || !change.file || change.file.id !== id) {
      last.delete(id);
      return true;
    }
    const snapshot = JSON.stringify(change);
    if (last.get(id) === snapshot) return false;
    last.set(id,snapshot);
    return true;
  });
}
