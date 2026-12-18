export interface DragPlacementBridgeState {
  active: boolean;
  partTypeId: string | null;
  clientX: number;
  clientY: number;
}

export const dragPlacementBridge: DragPlacementBridgeState = {
  active: false,
  partTypeId: null,
  clientX: 0,
  clientY: 0,
};
