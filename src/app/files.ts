import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

import type { Library } from "@/domain/types";
import { act, errorText, useApp } from "./store";

/** Reads the folders again. Files also change outside the app, so nothing here is kept for long. */
export async function loadLibrary() {
  const library = await act<Library>("library");
  if (library) useApp.setState({ library });
}

/** Changes files or their links, then shows what is really there. */
async function change(command: string, args: Record<string, unknown>) {
  try {
    await invoke(command, args);
    return true;
  } catch (error) {
    toast.error(errorText(error));
    return false;
  } finally {
    await loadLibrary();
  }
}

export const linkFiles = (links: { path: string; videoId: string | null }[]) => change("link_files", { links });
export const linkFile = (path: string, videoId: string | null) => linkFiles([{ path, videoId }]);
export const renameFile = (path: string, name: string) => change("rename_file", { path, name });
export const trashFile = async (path: string) => {
  if (await change("trash_file", { path })) toast.success("Moved to the Recycle Bin");
};
export const removeFolder = (path: string) => change("remove_folder", { path });

export async function addFolder() {
  const path = await act<string | null>("choose_folder", { title: "Choose a folder with finished videos", start: "" });
  if (path) await change("add_folder", { path });
}
