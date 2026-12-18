import { useRef, useState, type DragEvent } from 'react';
import { ImagePlus, RefreshCw, Trash2 } from 'lucide-react';
import type { LoadedImage } from '@/lib/image';
import { formatBytes } from '@/lib/image';

interface Props {
  image: LoadedImage | null;
  disabled: boolean;
  onFile: (file: File) => void;
  onClear: () => void;
}

export function ImagePanel({ image, disabled, onFile, onClear }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setDragging(false);
    if (disabled) return;
    const file = Array.from(event.dataTransfer.files).find((f) => f.type.startsWith('image/'));
    if (file) onFile(file);
  };

  const openPicker = () => {
    if (!disabled) inputRef.current?.click();
  };

  return (
    <section className="panel">
      <div className="panel__head">
        <h2 className="panel__title">图片</h2>
        {image && (
          <div className="panel__actions">
            <button className="btn btn--ghost btn--sm" onClick={openPicker} disabled={disabled}>
              <RefreshCw size={13} />
              更换
            </button>
            <button className="btn btn--ghost btn--sm" onClick={onClear} disabled={disabled}>
              <Trash2 size={13} />
              清除
            </button>
          </div>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="visually-hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onFile(file);
          event.target.value = '';
        }}
      />

      {image ? (
        <div
          className={`preview ${dragging ? 'preview--drag' : ''}`}
          onDragOver={(event) => {
            event.preventDefault();
            if (!disabled) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <img src={image.dataUrl} alt={image.name} className="preview__img" />
          <div className="preview__meta">
            <span className="preview__name" title={image.name}>
              {image.name}
            </span>
            <span className="preview__stats">
              {image.meta.width}×{image.meta.height} · {image.meta.aspect} ·{' '}
              {formatBytes(image.meta.bytes)}
            </span>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className={`dropzone ${dragging ? 'dropzone--drag' : ''}`}
          onClick={openPicker}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          disabled={disabled}
        >
          <span className="dropzone__icon">
            <ImagePlus size={22} />
          </span>
          <span className="dropzone__title">拖入图片，或点击选择</span>
          <span className="dropzone__hint">JPG · PNG · WebP · GIF　|　Ctrl + V 粘贴</span>
        </button>
      )}
    </section>
  );
}
