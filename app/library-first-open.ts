export function createFirstLibraryPrompt(needsFolder: () => Promise<boolean>): () => Promise<boolean> {
  let opened = false;
  return async () => {
    if (opened) return false;
    opened = true;
    return needsFolder();
  };
}

export async function chooseSharedLibrary(
  pick: () => Promise<string | null>,
  refresh: () => void | Promise<void>,
): Promise<void> {
  if (await pick() !== null) await refresh();
}
