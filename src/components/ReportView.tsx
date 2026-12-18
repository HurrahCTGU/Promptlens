import type { VisionReport } from '@shared/types';

interface Props {
  report: VisionReport;
}

const CELLS = ['左上', '中上', '右上', '左中', '正中', '右中', '左下', '中下', '右下'];

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat__key">{label}</span>
      <span className="stat__value">{value}</span>
    </div>
  );
}

/** 本地测量结果的可视化：全部来自像素统计，不涉及任何模型 */
export function ReportView({ report }: Props) {
  const { brightness, focus, composition, texture } = report;

  return (
    <div className="report">
      <div className="report__row">
        <div className="report__block">
          <div className="sub-label">曝光分布 · {brightness.keyLabel}</div>
          <div className="meter">
            <span
              className="meter__seg meter__seg--shadow"
              style={{ width: `${brightness.shadows * 100}%` }}
            />
            <span
              className="meter__seg meter__seg--mid"
              style={{ width: `${brightness.midtones * 100}%` }}
            />
            <span
              className="meter__seg meter__seg--high"
              style={{ width: `${brightness.highlights * 100}%` }}
            />
          </div>
          <div className="meter__legend">
            <span>暗部 {percent(brightness.shadows)}</span>
            <span>中间调 {percent(brightness.midtones)}</span>
            <span>高光 {percent(brightness.highlights)}</span>
          </div>
        </div>

        <div className="report__block report__block--focus">
          <div className="sub-label">清晰区域 · {focus.region}</div>
          <div className="grid9" aria-label={`清晰区域在${focus.region}`}>
            {CELLS.map((cell) => (
              <span
                key={cell}
                className={`grid9__cell ${cell === focus.region ? 'grid9__cell--on' : ''}`}
              />
            ))}
          </div>
          <div className="meter__legend">
            <span>{focus.dofLabel}</span>
          </div>
        </div>
      </div>

      <div className="report__stats">
        <Stat label="光线" value={report.light.direction} />
        <Stat label="色温" value={report.temperature.text} />
        <Stat label="饱和度" value={report.saturation.label} />
        <Stat label="对比度" value={report.contrast.label} />
        <Stat label="颗粒" value={texture.grainLabel} />
        <Stat label="暗角" value={texture.vignetteLabel} />
        <Stat
          label="构图"
          value={`视觉重心在${composition.edgeCentroid}，${composition.label}`}
        />
      </div>
    </div>
  );
}
