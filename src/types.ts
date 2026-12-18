import type {
  AnalyzeEvent,
  AnalyzeRequest,
  AppSettings,
  HistoryEntry,
  LlmConfig,
  LocalModelProgress,
  LocalModelStatus,
  ModelsResult,
  TestResult,
  ThemeMode,
} from '@shared/types';

export interface AnalyzeEventPayload {
  id: string;
  event: AnalyzeEvent;
}

export interface PromptLensApi {
  getSettings(): Promise<AppSettings>;
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
  setTheme(mode: ThemeMode): Promise<ThemeMode>;

  testConnection(config: LlmConfig): Promise<TestResult>;
  listModels(config: LlmConfig): Promise<ModelsResult>;

  startAnalyze(request: AnalyzeRequest): Promise<{ ok: boolean; message?: string }>;
  cancelAnalyze(id: string): Promise<{ ok: boolean }>;
  onAnalyzeEvent(handler: (payload: AnalyzeEventPayload) => void): () => void;

  localModelStatus(): Promise<LocalModelStatus>;
  downloadLocalModel(): Promise<{ ok: boolean; message?: string }>;
  cancelLocalModelDownload(): Promise<{ ok: boolean }>;
  removeLocalModel(): Promise<{ ok: boolean }>;
  onLocalModelProgress(handler: (progress: LocalModelProgress) => void): () => void;

  listHistory(): Promise<HistoryEntry[]>;
  addHistory(entry: HistoryEntry): Promise<HistoryEntry[]>;
  removeHistory(id: string): Promise<HistoryEntry[]>;
  clearHistory(): Promise<HistoryEntry[]>;

  appInfo(): Promise<{ version: string; platform: string; packaged: boolean }>;
  openExternal(url: string): Promise<{ ok: boolean }>;
  copyText(text: string): Promise<{ ok: boolean }>;
  saveText(
    defaultName: string,
    content: string,
  ): Promise<{ ok: boolean; path?: string }>;
}

declare global {
  interface Window {
    api: PromptLensApi;
  }
}

export type {
  AnalyzeEvent,
  AnalyzeRequest,
  AppSettings,
  HistoryEntry,
  LlmConfig,
  LocalModelProgress,
  LocalModelStatus,
  ModelsResult,
  TestResult,
  ThemeMode,
};
