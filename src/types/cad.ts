export type ConnectorType =
  | 'PIN_HOLE'
  | 'AXLE_HOLE'
  | 'PIN'
  | 'AXLE'
  | 'STUD'
  | 'ANTI_STUD'
  | 'GEAR'
  | 'SLIDER_RAIL'
  | 'SLIDER_CARRIAGE';

export interface ConnectorDef {
  id: string;
  label?: string;
  type: ConnectorType;
  /** Local coordinates relative to the part origin (1 stud = 8.0 mm) */
  localPosition: [number, number, number];
  /** Insertion / axis unit vector in part local coordinates */
  localDirection: [number, number, number];
  /** Reference up vector for deterministic 0-radian orientation */
  localUp?: [number, number, number];
  /** Effective length for pins / axles (mm) */
  length?: number;
  gearParams?: {
    teeth: number;
    pitchRadius: number;
    module: number;
  };
}

export type PartCategory =
  | 'beam'
  | 'frame'
  | 'pin'
  | 'axle'
  | 'connector'
  | 'gear'
  | 'slider';

export interface PartDefinition {
  id: string;
  name: string;
  category: PartCategory;
  lengthStuds: number;
  connectors: ConnectorDef[];
  geometrySpec?: {
    kind: string;
    thin?: boolean;
    armAStuds?: number;
    armBStuds?: number;
    angleDeg?: number;
    cols?: number;
    rows?: number;
    teeth?: number;
    hasStop?: boolean;
    variant?: string;
    widthStuds?: number;
    heightStuds?: number;
  };
}

export type JointType = 'rigid' | 'revolute' | 'slider' | 'cylindrical';

export interface ParentConnection {
  parentInstanceId: string;
  parentConnectorId: string;
  myConnectorId: string;
  jointType?: JointType;
  /** Rotation around the connector Z-axis (radians) */
  angleOffset: number;
  /** Translation along the connector Z-axis (mm) */
  slideOffset: number;
  /** Flip orientation 180° around connector Y-axis */
  flipped?: boolean;
  limits?: {
    min?: number;
    max?: number;
  };
}

export interface SecondaryConstraint {
  kind?: 'revolute_mate' | 'slider_mate';
  targetInstanceId: string;
  targetConnectorId: string;
  myConnectorId: string;
  solutionIndex?: 0 | 1;
}

export interface MotionDriver {
  enabled: boolean;
  rpm: number;
  direction: 1 | -1;
}

export interface RootTransform {
  position: [number, number, number];
  quaternion: [number, number, number, number];
}

export interface PlacedPart {
  instanceId: string;
  partTypeId: string;
  color: string;
  rootTransform?: RootTransform;
  parentConnection: ParentConnection | null;
  secondaryConstraints: SecondaryConstraint[];
  driver?: MotionDriver | null;
}

export interface WorldTransform {
  position: [number, number, number];
  quaternion: [number, number, number, number];
  /** Column-major 4x4 matrix */
  matrix: number[];
}

export interface SolvedConnector {
  id: string;
  type: ConnectorType;
  worldPosition: [number, number, number];
  worldAxis: [number, number, number];
  worldUp: [number, number, number];
}

export interface SolvedPart {
  instanceId: string;
  worldTransform: WorldTransform;
  connectors: Record<string, SolvedConnector>;
}

export type SolvedScene = Record<string, SolvedPart>;

export interface MotionFrameResult {
  solvedScene: SolvedScene;
  activeAnglesRad: Record<string, number>;
  activeSlidesMm: Record<string, number>;
  warnings: string[];
}

export type ToolMode = 'select' | 'place' | 'mate' | 'joint';

export type CameraPreset = 'iso' | 'front' | 'top' | 'right';

export interface JointDraft {
  component1: ConnectorRef | null;
  component2: ConnectorRef | null;
  mode: 'add' | 'replace';
  jointType: JointType;
  angleOffsetDeg: number;
  slideOffsetMm: number;
  flipped: boolean;
  isPreviewAnimating: boolean;
}

export interface InterferencePair {
  instanceIdA: string;
  instanceIdB: string;
}

export type PresetId = 'crank_rocker' | 'slider_crank' | 'gear_crank' | 'mate_demo';

export interface ConnectorRef {
  instanceId: string;
  connectorId: string;
}

export interface DistanceMeasurement {
  distanceMm: number;
  distanceStuds: number;
  suggestedBeamLengths: number[];
}

export interface MateAngleUpdate {
  instanceId: string;
  angleOffset: number;
}

export type MateResult =
  | {
      ok: true;
      updates: MateAngleUpdate[];
      residualErrorMm: number;
      hasAlternateSolution: boolean;
      measurement: DistanceMeasurement;
    }
  | {
      ok: false;
      reason: string;
      measurement?: DistanceMeasurement;
    };

export type SliderMateResult =
  | {
      ok: true;
      rodInstanceId: string;
      rodAngleOffset: number;
      pistonInstanceId: string;
      pistonSlideOffset: number;
      residualErrorMm: number;
    }
  | {
      ok: false;
      reason: string;
    };
