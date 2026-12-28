import type * as THREE from 'three';

export type ConnectorType =
  | 'PIN_HOLE'
  | 'AXLE_HOLE'
  | 'PIN'
  | 'AXLE'
  | 'STUD'
  | 'ANTI_STUD'
  | 'GEAR'
  | 'SLIDER_RAIL'
  | 'SLIDER_CARRIAGE'
  | 'WHEEL_RIM'
  | 'TIRE_BORE';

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
  /** Column-major 4x4 local JointOrigin matrix (16 elements, THREE.Matrix4.elements) */
  localMatrix?: number[];
  /** Effective length for pins / axles (mm) */
  length?: number;
  /** True for motorized rotary output sockets (rotates inserted axles freely) */
  motorOutput?: boolean;
  gearParams?: {
    teeth: number;
    pitchRadius: number;
    module: number;
  };
}

export type PartCategory =
  | 'beam'
  | 'frame'
  | 'brick'
  | 'system'
  | 'axle'
  | 'pin'
  | 'connector'
  | 'gear'
  | 'wheel'
  | 'panel'
  | 'electronics'
  | 'slider';

export interface CustomGridCell {
  x: number;
  y: number;
  kind: 'PIN_HOLE' | 'AXLE_HOLE' | 'SOLID';
  axis?: 'Z' | 'Y' | 'X';
}

export interface PartDefinition {
  id: string;
  name: string;
  category: PartCategory;
  lengthStuds: number;
  catalogNumber?: number;
  /** Official LEGO / Brickers Design ID (mold number, e.g. '87082', '65098', '6536') */
  designId?: string;
  /** Official LEGO 7-digit Element ID / Part Number (e.g. '4560175', '4211888', '6261372', '6259823') */
  elementId?: string;
  /** Optional map of color code (e.g. 'BLK', 'ORG', 'WHT') -> color-specific LEGO Element ID */
  elementIdsByColor?: Record<string, string>;
  subcategory?: string;
  /** Authentic LEGO Technic color codes (e.g. 'BLK', 'LBG', 'RED') produced for this mold */
  availableColors?: string[];
  /** Whether a pin / connector has friction ridges (true) or rotates freely (false) */
  friction?: boolean;
  /** True for programmable Mindstorms / SPIKE / Robot Inventor hubs */
  mindstormsHub?: boolean;
  /** Built-in motor drive defaults for powered motors & hubs */
  motorSpec?: {
    defaultRpm: number;
    defaultMode?: MotionPlayMode;
    defaultMinDeg?: number;
    defaultMaxDeg?: number;
    label?: string;
  };
  connectors: ConnectorDef[];
  geometrySpec?: {
    kind: string;
    thin?: boolean;
    armAStuds?: number;
    armBStuds?: number;
    angleDeg?: number;
    cols?: number;
    rows?: number;
    frameVariant?: string;
    teeth?: number;
    hasStop?: boolean;
    variant?: string;
    widthStuds?: number;
    heightStuds?: number;
    lengthStuds?: number;
    holeType?: 'AXLE_HOLE' | 'PIN_HOLE';
    isSpacer?: boolean;
    outerDiameterStuds?: number;
    axleHoleIndices?: number[];
    flipFlop?: boolean;
    holeLayout?: string;
    outerRadiusMm?: number;
    innerRadiusMm?: number;
    depthStuds?: number;
    outerDiameterMm?: number;
    innerDiameterMm?: number;
    widthMm?: number;
    treadPattern?: 'onroad' | 'offroad' | 'balloon' | 'truck' | 'tractor' | 'slick' | 'moto' | 'mini';
    hubType?: 'axle' | 'pin' | '3pin' | '6pin' | 'moto' | 'idler';
    side?: 'L' | 'R';
    depthMm?: number;
    spanStuds?: number;
    grooved?: boolean;
    flex?: boolean;
    roundHole?: boolean;
    pinCount?: number;
    holeCount?: number;
    gridCells?: CustomGridCell[];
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
  /** Axle slide mode: snapped (discrete pin-like snap) or free (continuous mm positioning) */
  axleSlideMode?: 'snapped' | 'free';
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

export type MotionPlayMode = 'continuous' | 'pingpong' | 'clamp';

export interface MotionDriver {
  enabled: boolean;
  rpm: number;
  direction: 1 | -1;
  mode?: MotionPlayMode;
  minDeg?: number;
  maxDeg?: number;
}

export interface RootTransform {
  position: [number, number, number];
  quaternion: [number, number, number, number];
}

export interface PlacedPart {
  instanceId: string;
  partTypeId: string;
  color: string;
  grounded?: boolean;
  rootTransform?: RootTransform;
  parentConnection: ParentConnection | null;
  secondaryConstraints: SecondaryConstraint[];
  driver?: MotionDriver | null;
}

export interface SubmodelDefinition {
  id: string;
  name: string;
  memberIds: string[];
  rootInstanceId: string;
  collapsed?: boolean;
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
  worldMatrix: THREE.Matrix4;
}

export interface SolvedPart {
  instanceId: string;
  worldTransform: WorldTransform;
  worldMatrix: THREE.Matrix4;
  connectors: Record<string, SolvedConnector>;
}

export type SolvedScene = Record<string, SolvedPart>;

export interface ClosedLoopConstraint {
  instanceIdA: string;
  connectorIdA: string;
  instanceIdB: string;
  connectorIdB: string;
  kind?: 'revolute_mate' | 'slider_mate';
  solutionIndex?: 0 | 1;
  weight?: number;
}

export interface SoftTargetConstraint {
  instanceId: string;
  /** Grab point in part local coordinates (mm) */
  localPoint: [number, number, number];
  /** Target world position (mm) */
  targetWorldPosition: [number, number, number];
  /** Soft constraint weight (default 0.2; hard closed-loop constraints use 10.0) */
  weight?: number;
}

export interface ComputeAssemblyOptions {
  timeSec?: number;
  softTargets?: SoftTargetConstraint[];
  extraConstraints?: ClosedLoopConstraint[];
  lockedInstanceIds?: Set<string>;
  /** Explicit set of instance IDs whose DOFs are allowed to move */
  activeDofInstanceIds?: Set<string>;
  /** Enable initial branch seeding for closed-loop mates (false for warm-start dragging) */
  seedBranches?: boolean;
  /** Warm-start initial values (e.g., previous frame solution) */
  initialStateOverrides?: Record<
    string,
    { angleOffset?: number; slideOffset?: number; rootTransform?: RootTransform }
  >;
  /** Minimal-motion regularization weight for redundant DOFs */
  regularizationWeight?: number;
  maxIterations?: number;
  initialDamping?: number;
}

export interface AssemblyComputeResult {
  solvedScene: SolvedScene;
  partMatrices: Record<string, THREE.Matrix4>;
  activeAnglesRad: Record<string, number>;
  activeSlidesMm: Record<string, number>;
  activeRootTransforms: Record<string, RootTransform>;
  converged: boolean;
  iterations: number;
  residualErrorMm: number;
  constraintErrorsMm: number[];
  warnings: string[];
}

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
  axleSlideMode?: 'snapped' | 'free';
  flipped: boolean;
  solutionIndex: 0 | 1;
  isPreviewAnimating: boolean;
}

export interface InterferencePair {
  instanceIdA: string;
  instanceIdB: string;
}

export type PresetId =
  | 'crank_rocker'
  | 'slider_crank'
  | 'gear_crank'
  | 'motor_drive_demo'
  | 'mate_demo'
  | 'cherry_picker_42088';

export interface DriveTrainNodeInfo {
  instanceId: string;
  name: string;
  kind: 'source' | 'coaxial' | 'meshed';
  teeth?: number;
  ratioFromDriver: number;
  rpm: number;
}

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
      closestUpdates?: MateAngleUpdate[];
      residualErrorMm?: number;
    };

export interface MultiJointMove {
  instanceId: string;
  angleOffset?: number;
  slideOffset?: number;
  rootTransform?: RootTransform;
}

export type MindstormsPort = 'A' | 'B' | 'C' | 'D';

export type MindstormsStepKind =
  | 'motor_run'
  | 'motor_angle'
  | 'wait'
  | 'motor_stop'
  | 'hub_display';

export interface MindstormsProgramStep {
  id: string;
  kind: MindstormsStepKind;
  port?: MindstormsPort;
  speedRpm?: number;
  durationSec?: number;
  targetDeg?: number;
  message?: string;
}

export interface MindstormsProgramState {
  running: boolean;
  loop: boolean;
  portBindings: Record<MindstormsPort, string | null>;
  steps: MindstormsProgramStep[];
  activeStepIndex: number;
  stepElapsedSec: number;
  displayText: string;
}

export type MultiJointResult =
  | {
      ok: true;
      moves: MultiJointMove[];
      rerootAtId?: string;
      constraintOwnerId: string;
      constraint: SecondaryConstraint;
      residualErrorMm: number;
      hasAlternateSolution: boolean;
      movedPartCount: number;
      measurement: DistanceMeasurement;
    }
  | {
      ok: false;
      reason: string;
      measurement?: DistanceMeasurement;
      closestMoves?: MultiJointMove[];
      residualErrorMm?: number;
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
