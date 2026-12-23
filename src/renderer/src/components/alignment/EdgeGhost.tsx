import type { EdgePlan } from '@core/alignment/edgeFill';
import type { MiddlePlan } from '@core/alignment/middleFill';
import type { WaveView } from './reviewTimeline';

// 只显示落在窗口内的边界，不会把录音外的时间钳到波形边缘，也不修改候选或锁定点。
export function EdgeGhost({ plan, view }: { plan?: EdgePlan | MiddlePlan; view: WaveView }) {
  if (!plan?.filled.length || view.span <= 0) return null;
  const times = plan.filled.map(row => row.start);
  if (plan.side !== 'middle') times.push(plan.filled.at(-1)!.end);
  return <svg aria-hidden="true" className="edge-ghost" viewBox="0 0 100 1" preserveAspectRatio="none">
    {times.map((time, i) => {
      const x = (time - view.start) / view.span * 100;
      return x >= 0 && x <= 100 ? <line key={i} className={plan.filled[i]?.reference ? 'ghost-reference' : undefined} x1={x} x2={x} y1={0} y2={1}
        vectorEffect="non-scaling-stroke"/> : null;
    })}
  </svg>;
}
