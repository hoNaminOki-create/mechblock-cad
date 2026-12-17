import type { ConnectorType } from '../types/cad';

/**
 * Joint / Mate / Placement ツール共通の厳密な凹凸・種別マッチング判定。
 * ビーム等の穴同士 (PIN_HOLE + PIN_HOLE) や同種ピン同士など、物理的な締結要素のない接続を禁止し、
 * 必ず対応するオス・メス（ピン/アクスル ⇄ 穴、スタッド ⇄ アンチスタッド等）のみを許可する。
 */
export function areJointConnectorsCompatible(a: ConnectorType, b: ConnectorType): boolean {
  const pair = [a, b].sort().join('+');
  return (
    pair === 'PIN+PIN_HOLE' ||
    pair === 'AXLE+AXLE_HOLE' ||
    pair === 'AXLE+PIN_HOLE' ||
    pair === 'ANTI_STUD+STUD' ||
    pair === 'SLIDER_CARRIAGE+SLIDER_RAIL' ||
    pair === 'TIRE_BORE+WHEEL_RIM'
  );
}

export function areConnectorsCompatible(a: ConnectorType, b: ConnectorType): boolean {
  return areJointConnectorsCompatible(a, b);
}

export function formatConnectorMismatchReason(a?: ConnectorType, b?: ConnectorType): string {
  if (
    (a === 'PIN_HOLE' || a === 'AXLE_HOLE') &&
    (b === 'PIN_HOLE' || b === 'AXLE_HOLE')
  ) {
    return 'ビーム等の穴同士は直接ジョイントできません。ピンまたはアクスルを介して接続してください。';
  }
  if ((a === 'AXLE_HOLE' && b !== 'AXLE') || (b === 'AXLE_HOLE' && a !== 'AXLE')) {
    return 'アクスル穴（十字穴）にはアクスル（十字軸）を選択してください。';
  }
  if (a === 'PIN' && b === 'PIN') {
    return 'ピン同士は直接ジョイントできません。もう一方はビームやブロックの穴を選択してください。';
  }
  if (a === 'AXLE' && b === 'AXLE') {
    return 'アクスル同士は直接ジョイントできません。もう一方はアクスル穴やピン穴を選択してください。';
  }
  return 'このコネクタ同士はジョイントできません。対応するオス/メス（穴とピン・アクスル等）を選択してください。';
}
