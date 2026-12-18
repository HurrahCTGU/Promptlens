import { History, Moon, Settings, Sun } from 'lucide-react';

interface Props {
  theme: 'light' | 'dark';
  isMac: boolean;
  historyCount: number;
  onToggleTheme: () => void;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
}

function Logo() {
  return (
    <svg className="brand__logo" viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="pl-brand" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#2f6bff" />
          <stop offset="100%" stopColor="#7a5cff" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="url(#pl-brand)" />
      <circle cx="16" cy="16" r="8.2" fill="rgba(255,255,255,0.16)" stroke="#fff" strokeWidth="2.2" />
      <path
        d="M16 9.6c.5 3.2 2.6 5.3 5.8 5.8-3.2.5-5.3 2.6-5.8 5.8-.5-3.2-2.6-5.3-5.8-5.8 3.2-.5 5.3-2.6 5.8-5.8Z"
        fill="#fff"
      />
    </svg>
  );
}

export function TitleBar({
  theme,
  isMac,
  historyCount,
  onToggleTheme,
  onOpenHistory,
  onOpenSettings,
}: Props) {
  return (
    <header className={`titlebar ${isMac ? 'titlebar--mac' : 'titlebar--win'}`}>
      <div className="brand">
        <Logo />
        <span className="brand__name">PromptLens</span>
        <span className="brand__tag">图片 → 提示词</span>
      </div>

      <div className="titlebar__actions">
        <button className="icon-btn" onClick={onOpenHistory} title="历史记录">
          <History size={16} />
          {historyCount > 0 && <span className="icon-btn__badge">{historyCount}</span>}
        </button>
        <button
          className="icon-btn"
          onClick={onToggleTheme}
          title={theme === 'dark' ? '切换到浅色外观' : '切换到深色外观'}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className="icon-btn" onClick={onOpenSettings} title="设置">
          <Settings size={16} />
        </button>
      </div>
    </header>
  );
}
