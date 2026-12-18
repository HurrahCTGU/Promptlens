import {
  AlertTriangle,
  Brush,
  Camera,
  Layout,
  MapPin,
  Palette,
  Sparkles,
  Sun,
  User,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { ColorSwatch, Inventory } from '@shared/types';

interface Props {
  inventory: Inventory;
  onCopy: (text: string, message: string) => void;
}

function Card({
  title,
  icon,
  children,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <article className="card card--flat">
      <h4 className="card__title">
        {icon}
        {title}
      </h4>
      <div className="card__body">{children}</div>
    </article>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <div className="kv">
      <span className="kv__key">{label}</span>
      <span className="kv__value">{value}</span>
    </div>
  );
}

function Bullets({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <ul className="bullets">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );
}

function Chips({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="chips">
      {items.map((item, index) => (
        <span className="chip" key={index}>
          {item}
        </span>
      ))}
    </div>
  );
}

function Swatches({ items, onCopy }: { items: ColorSwatch[]; onCopy: Props['onCopy'] }) {
  if (!items.length) return null;
  return (
    <div className="swatches">
      {items.map((swatch, index) => (
        <button
          type="button"
          className="swatch"
          key={index}
          title={swatch.hex ? `点击复制 ${swatch.hex}` : swatch.name}
          onClick={() => swatch.hex && onCopy(swatch.hex, `已复制色值 ${swatch.hex}`)}
        >
          <span
            className="swatch__dot"
            style={{ background: swatch.hex || 'var(--border)' }}
          />
          <span className="swatch__text">
            <span className="swatch__name">{swatch.name || swatch.hex}</span>
            <span className="swatch__meta">
              {swatch.hex}
              {swatch.role ? ` · ${swatch.role}` : ''}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

export function InventoryView({ inventory, onCopy }: Props) {
  const { subject, environment, composition, lighting, color, camera, style } = inventory;

  const hasSubject =
    subject.main || subject.details.length || subject.materials.length || subject.text_in_image;
  const hasEnvironment =
    environment.scene ||
    environment.background ||
    environment.foreground ||
    environment.props.length ||
    environment.time_weather;
  const hasComposition = Object.values(composition).some(Boolean);
  const hasLighting = Object.values(lighting).some(Boolean);
  const hasColor =
    color.palette.length || color.saturation || color.contrast || color.grading;
  const hasCamera = Object.values(camera).some(Boolean);
  const hasStyle = Object.values(style).some(Boolean);

  return (
    <div className="inventory">
      {hasSubject && (
        <Card title="主体" icon={<User size={14} />}>
          <Field label="主体" value={subject.main} />
          <Bullets items={subject.details} />
          {subject.materials.length > 0 && (
            <>
              <div className="sub-label">材质</div>
              <Chips items={subject.materials} />
            </>
          )}
          {subject.text_in_image && (
            <Field label="画面文字" value={subject.text_in_image} />
          )}
        </Card>
      )}

      {hasEnvironment && (
        <Card title="环境" icon={<MapPin size={14} />}>
          <Field label="场景" value={environment.scene} />
          <Field label="背景" value={environment.background} />
          <Field label="前景" value={environment.foreground} />
          <Field label="时间" value={environment.time_weather} />
          {environment.props.length > 0 && (
            <>
              <div className="sub-label">道具</div>
              <Chips items={environment.props} />
            </>
          )}
        </Card>
      )}

      {hasComposition && (
        <Card title="构图" icon={<Layout size={14} />}>
          <Field label="景别" value={composition.shot_size} />
          <Field label="机位" value={composition.angle} />
          <Field label="位置" value={composition.placement} />
          <Field label="纵深" value={composition.depth} />
          <Field label="手法" value={composition.lines} />
        </Card>
      )}

      {hasLighting && (
        <Card title="光线" icon={<Sun size={14} />}>
          <Field label="类型" value={lighting.type} />
          <Field label="方向" value={lighting.direction} />
          <Field label="性质" value={lighting.quality} />
          <Field label="明暗" value={lighting.highlights_shadows} />
          <Field label="色温" value={lighting.color_temperature} />
        </Card>
      )}

      {hasColor && (
        <Card title="色彩" icon={<Palette size={14} />}>
          <Swatches items={color.palette} onCopy={onCopy} />
          <Field label="饱和度" value={color.saturation} />
          <Field label="对比度" value={color.contrast} />
          <Field label="调色" value={color.grading} />
        </Card>
      )}

      {hasCamera && (
        <Card title="镜头" icon={<Camera size={14} />}>
          <Field label="焦段" value={camera.lens} />
          <Field label="对焦" value={camera.focus} />
          <Field label="曝光" value={camera.exposure_motion} />
          <Field label="质感" value={camera.texture} />
        </Card>
      )}

      {hasStyle && (
        <Card title="风格" icon={<Brush size={14} />}>
          <Field label="媒介" value={style.medium} />
          <Field label="题材" value={style.genre} />
          <Field label="参考" value={style.references} />
          <Field label="后期" value={style.post_processing} />
        </Card>
      )}

      {inventory.mood && (
        <Card title="氛围" icon={<Sparkles size={14} />}>
          <p className="paragraph">{inventory.mood}</p>
        </Card>
      )}

      {inventory.uncertainties.length > 0 && (
        <article className="card card--flat card--warn inventory__full">
          <h4 className="card__title">
            <AlertTriangle size={14} />
            不确定项
          </h4>
          <div className="card__body">
            <Bullets items={inventory.uncertainties} />
          </div>
        </article>
      )}
    </div>
  );
}
