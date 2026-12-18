import { Trash2, X } from 'lucide-react';
import { getTarget } from '@shared/catalog';
import type { HistoryEntry } from '@shared/types';
import { formatTime } from '@/lib/format';

interface Props {
  open: boolean;
  entries: HistoryEntry[];
  onClose: () => void;
  onSelect: (entry: HistoryEntry) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}

export function HistoryDrawer({
  open,
  entries,
  onClose,
  onSelect,
  onRemove,
  onClear,
}: Props) {
  if (!open) return null;

  return (
    <div className="overlay" onMouseDown={onClose}>
      <aside className="drawer" onMouseDown={(event) => event.stopPropagation()}>
        <header className="drawer__head">
          <h2 className="drawer__title">历史记录</h2>
          <div className="drawer__actions">
            {entries.length > 0 && (
              <button className="btn btn--ghost btn--sm" onClick={onClear}>
                <Trash2 size={13} />
                清空
              </button>
            )}
            <button className="icon-btn" onClick={onClose} title="关闭">
              <X size={16} />
            </button>
          </div>
        </header>

        {entries.length === 0 ? (
          <div className="drawer__empty">
            <p>还没有历史记录。</p>
            <p className="muted">每次分析完成后会自动保存在这里。</p>
          </div>
        ) : (
          <ul className="history">
            {entries.map((entry) => {
              const target = getTarget(entry.options.target);
              const title =
                entry.result.inventory.summary ||
                entry.result.prompt.prompt.slice(0, 60) ||
                '未命名分析';
              return (
                <li key={entry.id}>
                  <button
                    className="history__item"
                    onClick={() => onSelect(entry)}
                    title="点击查看"
                  >
                    <img className="history__thumb" src={entry.thumb} alt="" />
                    <span className="history__body">
                      <span className="history__title">{title}</span>
                      <span className="history__meta">
                        {formatTime(entry.createdAt)} · {target.name} · {entry.model}
                      </span>
                    </span>
                  </button>
                  <button
                    className="history__remove"
                    title="删除"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRemove(entry.id);
                    }}
                  >
                    <X size={13} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>
    </div>
  );
}
