import { describeStudio } from "@gigiui/studio-ide";

/**
 * GIGI Studio desktop shell frontend entrypoint stub.
 * Tauri v2 desktop shell (`src-tauri`) and Svelte IDE mount are wired in PR-14 (RFC-001 §8, D-01).
 */
export function describeStudioApp(): ReturnType<typeof describeStudio> {
  return describeStudio();
}
