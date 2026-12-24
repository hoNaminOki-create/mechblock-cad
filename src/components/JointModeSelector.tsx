import { Lock, MoveVertical, RotateCw } from 'lucide-react';
import { sanitizeJointTypeForConnectors } from '../engine/kinematicsSolver';
import type { ConnectorDef, JointType } from '../types/cad';

interface JointModeSelectorProps {
  value: JointType;
  allowedJointTypes: JointType[];
  connA?: ConnectorDef;
  connB?: ConnectorDef;
  onChange: (next: JointType) => void;
  compact?: boolean;
}

export function JointModeSelector({
  value,
  allowedJointTypes,
  connA,
  connB,
  onChange,
  compact = false,
}: JointModeSelectorProps) {
  const isRigid = value === 'rigid';
  const hasRotate = value === 'revolute' || value === 'cylindrical';
  const hasSlide = value === 'slider' || value === 'cylindrical';

  const canEnableRotate =
    allowedJointTypes.includes('revolute') || allowedJointTypes.includes('cylindrical');
  const canEnableSlide =
    allowedJointTypes.includes('slider') || allowedJointTypes.includes('cylindrical');
  const canEnableRigid = allowedJointTypes.includes('rigid');

  const commit = (raw: JointType) => {
    const next = sanitizeJointTypeForConnectors(raw, connA?.type, connB?.type, connA, connB);
    onChange(next);
  };

  const toggleRotate = () => {
    if (!canEnableRotate) return;
    const nextRotate = !hasRotate;
    const raw: JointType =
      nextRotate && hasSlide
        ? 'cylindrical'
        : nextRotate
          ? 'revolute'
          : hasSlide
            ? 'slider'
            : 'rigid';
    commit(raw);
  };

  const toggleSlide = () => {
    if (!canEnableSlide) return;
    const nextSlide = !hasSlide;
    const raw: JointType =
      hasRotate && nextSlide
        ? 'cylindrical'
        : nextSlide
          ? 'slider'
          : hasRotate
            ? 'revolute'
            : 'rigid';
    commit(raw);
  };

  const padClass = compact ? 'px-1.5 py-1 text-[10px]' : 'px-2 py-1.5 text-[11px]';

  return (
    <div className="space-y-1">
      <div className="grid grid-cols-3 gap-1">
        <button
          type="button"
          disabled={!canEnableRigid}
          onClick={() => commit('rigid')}
          title="全自由度を完全固定（剛性）"
          className={`flex items-center justify-center gap-1 rounded border font-medium cursor-pointer disabled:opacity-35 disabled:pointer-events-none transition-colors ${padClass} ${
            isRigid
              ? 'bg-neutral-900 text-white border-neutral-900'
              : 'bg-neutral-50 text-neutral-800 border-neutral-200 hover:bg-neutral-100'
          }`}
        >
          <Lock className="w-3 h-3 shrink-0" />
          <span className="truncate">剛性</span>
        </button>

        <button
          type="button"
          disabled={!canEnableRotate}
          onClick={toggleRotate}
          title="軸周りの回転を許可（スライダと両立可）"
          className={`flex items-center justify-center gap-1 rounded border font-medium cursor-pointer disabled:opacity-35 disabled:pointer-events-none transition-colors ${padClass} ${
            hasRotate
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-neutral-50 text-neutral-800 border-neutral-200 hover:bg-neutral-100'
          }`}
        >
          <RotateCw className="w-3 h-3 shrink-0" />
          <span className="truncate">回転</span>
        </button>

        <button
          type="button"
          disabled={!canEnableSlide}
          onClick={toggleSlide}
          title="軸方向のスライドを許可（回転と両立可）"
          className={`flex items-center justify-center gap-1 rounded border font-medium cursor-pointer disabled:opacity-35 disabled:pointer-events-none transition-colors ${padClass} ${
            hasSlide
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-neutral-50 text-neutral-800 border-neutral-200 hover:bg-neutral-100'
          }`}
        >
          <MoveVertical className="w-3 h-3 shrink-0" />
          <span className="truncate">スライダ</span>
        </button>
      </div>

      {value === 'cylindrical' && (
        <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-50 border border-red-200 text-[10px] font-semibold text-red-700">
          回転 + スライダ（両立）
        </div>
      )}
    </div>
  );
}
