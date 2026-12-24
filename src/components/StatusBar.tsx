import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useCadStore } from '../store/useCadStore';

export function StatusBar() {
  const statusMessage = useCadStore((s) => s.statusMessage);
  const clearStatus = useCadStore((s) => s.clearStatus);
  const toolMode = useCadStore((s) => s.toolMode);
  const movingInstanceId = useCadStore((s) => s.movingInstanceId);
  const interferenceEnabled = useCadStore((s) => s.interferenceEnabled);
  const partsCount = useCadStore((s) => Object.keys(s.parts).length);

  const icon =
    statusMessage?.type === 'success' ? (
      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
    ) : statusMessage?.type === 'error' ? (
      <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
    ) : (
      <Info className="w-3.5 h-3.5 text-red-400 shrink-0" />
    );

  return (
    <footer className="h-6 border-t border-neutral-800 bg-neutral-950 px-2.5 flex items-center justify-between text-[10px] text-neutral-300 shrink-0 gap-3">
      <div className="flex items-center gap-2 min-w-0">
        {statusMessage ? (
          <>
            {icon}
            <span
              className={`truncate ${
                statusMessage.type === 'error'
                  ? 'text-red-400'
                  : statusMessage.type === 'success'
                    ? 'text-emerald-400'
                    : 'text-neutral-200'
              }`}
            >
              {statusMessage.text}
            </span>
            {statusMessage.suggestions && statusMessage.suggestions.length > 0 && (
              <span className="text-amber-300 shrink-0">
                推奨ビーム長: {statusMessage.suggestions.join(' / ')}
              </span>
            )}
            <button
              type="button"
              onClick={clearStatus}
              className="text-neutral-400 hover:text-white ml-1 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </>
        ) : (
          <span className="text-neutral-300">
            {movingInstanceId
              ? '移動: ←→↑↓・Q/E 回転 | Tab 穴 | F 反転 | Esc 取消'
              : toolMode === 'joint'
                ? 'ジョイント: 2つのジョイントキャプチャ（緑丸）をクリック'
                : toolMode === 'place'
                  ? '配置: クリック配置 | 右クリック/Esc 終了'
                  : toolMode === 'mate'
                    ? '2点合致: 2つの穴をクリック'
                    : '左クリック: 選択 / 右ドラッグ: 回転 / Option+左ドラッグ: 移動 / Space: 再生'}
          </span>
        )}
      </div>

      <div className="text-neutral-400 shrink-0 font-mono">
        1 Stud = 8.0 mm | 干渉判定: {interferenceEnabled ? 'ON' : 'OFF'} | パーツ数: {partsCount}
      </div>
    </footer>
  );
}
