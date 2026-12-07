// The one restore of a shared library asset (Aleph ADR 0173), used by the
// notification after the move and by the trash panel alike.
import { emit } from "@tauri-apps/api/event";
import { api } from "./api.ts";

/** Every library view reloads its list on this event. */
export const LIBRARY_ASSETS_CHANGED = "aleph:library-assets-changed";

export const announceLibraryAssetsChanged = () => emit(LIBRARY_ASSETS_CHANGED).catch(() => {});

/** Rust checks the library and the place; a refusal is thrown and the entry stays. */
export const restoreLibraryAsset = async (id: string) => {
  await api.libraryTrashRestore(id);
  await announceLibraryAssetsChanged();
};
