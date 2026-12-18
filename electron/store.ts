import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { AppSettings, HistoryEntry } from '../shared/types';

const SETTINGS_FILE = 'settings.json';
const HISTORY_FILE = 'history.json';
const MAX_HISTORY = 100;

export const DEFAULT_SETTINGS: AppSettings = {
  provider: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4.1',
  theme: 'system',
  options: {
    mode: 'local',
    target: 'generic',
    language: 'zh',
    detail: 'detailed',
    negative: true,
    deep: true,
    subject: '',
    extra: '',
  },
};

function filePath(name: string): string {
  return path.join(app.getPath('userData'), name);
}

function readJson<T>(name: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(filePath(name), 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeJson(name: string, value: unknown): void {
  const target = filePath(name);
  const tmp = `${target}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

/* --------------------------------- API Key -------------------------------- */

function encodeKey(key: string): string {
  if (!key) return '';
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return `enc:${safeStorage.encryptString(key).toString('base64')}`;
    }
  } catch {
    /* 退回明文存储 */
  }
  return `plain:${key}`;
}

function decodeKey(stored: unknown): string {
  if (typeof stored !== 'string' || !stored) return '';
  if (stored.startsWith('enc:')) {
    try {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    } catch {
      return '';
    }
  }
  if (stored.startsWith('plain:')) return stored.slice(6);
  return stored;
}

/* --------------------------------- 设置 ---------------------------------- */

export function loadSettings(): AppSettings {
  const stored = readJson<Partial<AppSettings>>(SETTINGS_FILE) ?? {};
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    apiKey: decodeKey(stored.apiKey),
    options: { ...DEFAULT_SETTINGS.options, ...(stored.options ?? {}) },
  };
}

export function saveSettings(patch: Partial<AppSettings>): AppSettings {
  const current = loadSettings();
  const next: AppSettings = {
    ...current,
    ...patch,
    options: { ...current.options, ...(patch.options ?? {}) },
  };
  writeJson(SETTINGS_FILE, { ...next, apiKey: encodeKey(next.apiKey) });
  return next;
}

/* --------------------------------- 历史 ---------------------------------- */

export function loadHistory(): HistoryEntry[] {
  const list = readJson<HistoryEntry[]>(HISTORY_FILE);
  if (!Array.isArray(list)) return [];
  return list
    .filter((entry) => entry && typeof entry.id === 'string' && entry.result)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function addHistory(entry: HistoryEntry): HistoryEntry[] {
  const list = loadHistory().filter((item) => item.id !== entry.id);
  list.unshift(entry);
  const trimmed = list.slice(0, MAX_HISTORY);
  writeJson(HISTORY_FILE, trimmed);
  return trimmed;
}

export function removeHistory(id: string): HistoryEntry[] {
  const list = loadHistory().filter((entry) => entry.id !== id);
  writeJson(HISTORY_FILE, list);
  return list;
}

export function clearHistory(): HistoryEntry[] {
  writeJson(HISTORY_FILE, []);
  return [];
}
