// ============================================================
// Man-Machine Chart – Core Types
// ============================================================

export type ProcessType = 'blow_molding' | 'injection_molding' | 'assembly' | 'custom';

export type OperatorType =
  | 'Worker A' | 'Worker B' | 'Worker C' | 'Worker D' | 'Worker E'
  | 'Worker F' | 'Worker G' | 'Worker H' | 'Worker I' | 'Worker J'
  | 'Auto M/C';

export const ALL_WORKERS: OperatorType[] = [
  'Worker A', 'Worker B', 'Worker C', 'Worker D', 'Worker E',
  'Worker F', 'Worker G', 'Worker H', 'Worker I', 'Worker J',
];

export interface ChartStep {
  id: string;
  no: number;
  description: string;
  operator: OperatorType;
  manualTime: number;    // seconds
  machineTime: number;   // seconds (Auto M/C)
  walkingTime: number;   // seconds
  idleTime: number;      // seconds
  startTime?: number;    // seconds (optional custom start time)
}

export interface ChartHeader {
  processName: string;
  partNumber: string;
  partName: string;
  model: string;
  moldNo: string;
  cycleTime: number; // seconds
  issueDate: string; // ISO date string
  revNo: string;
  preparedBy: string;
  approvedBy: string;
  operatorPositions?: Record<string, string>;
}

export interface WorkerSummary {
  operator: OperatorType;
  manTime: number;
  walkTime: number;
  lineTotal: number;
}

// Layout Diagram Types
export type LayoutElementType =
  // Original equipment
  | 'machine' | 'table' | 'rack' | 'worker' | 'label' | 'arrow_start' | 'conveyor'
  // Extended factory equipment
  | 'robot' | 'jig' | 'inspection' | 'buffer' | 'pallet' | 'door'
  | 'injection_machine' | 'blow_molding_machine'
  // Basic geometric shapes
  | 'shape_rect' | 'shape_circle' | 'shape_diamond' | 'shape_ellipse';

/** How an element is drawn. Derived from its type unless overridden. */
export type LayoutShape = 'rect' | 'circle' | 'ellipse' | 'diamond';

export interface LayoutElement {
  id: string;
  type: LayoutElementType;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  textColor?: string;   // label colour, independent of the shape/icon colour
  groupId?: string;     // elements with the same id move together
  groupName?: string;   // shared display name for members of a named group
  shape?: LayoutShape;   // overrides the default shape for the type
  fontSize?: number;     // label size in px (default 11)
  fontBold?: boolean;    // bold label (default true)
  rotation?: number;     // clockwise degrees, default 0
}

export type ConnStyle = 'solid' | 'dashed' | 'dotted';
export type ConnArrow = 'end' | 'both' | 'none';
export type ConnRouting = 'straight' | 'orthogonal';

export interface LayoutPoint { x: number; y: number; }

/**
 * A connector. Each end is either attached to an element (fromId/toId) or a
 * free floating point (fromPt/toPt). A "free arrow" has both ends floating and
 * belongs to no element, so it can be drawn and moved anywhere on the canvas.
 */
export interface LayoutConnection {
  id: string;
  fromId?: string;
  toId?: string;
  fromPt?: LayoutPoint;    // used when fromId is absent
  toPt?: LayoutPoint;      // used when toId is absent
  label?: string;
  color?: string;          // line + arrow colour (default slate)
  style?: ConnStyle;       // solid / dashed / dotted (default solid)
  arrow?: ConnArrow;       // arrowhead direction (default 'end')
  routing?: ConnRouting;   // straight or right-angle path (default 'straight')
}

export interface LayoutDiagram {
  elements: LayoutElement[];
  connections: LayoutConnection[];
}

// File & Folder
export interface LapTime {
  id: string;
  lapNumber: number;
  timeSeconds: number;
}

export interface TimeMeasurement {
  laps: LapTime[];
  minTime: number;
  maxTime: number;
  avgTime: number;
  fluctuation: number;
  taktTime: number;
}

// ── Module 1: Time Measurement Sheet (ตารางจับเวลา) ────────────────────────
/**
 * Activity type of one job element, mirroring the คน / เครื่อง / เดิน columns of
 * the `std.com table` sheet. `idle` is not printed on the paper form (waiting is
 * derived there) but is kept so a round-trip with the Module 4 step table is
 * lossless.
 */
export type TimeStudyKind = 'man' | 'machine' | 'walk' | 'idle';

export interface TimeStudyM4Link {
  v: 1;
  fileId: string;
  rowId: string;
  stepId: string;
  via: 'confirmed' | 'import' | 'export';
}

export interface TimeStudyRow {
  id: string;
  seq: number;
  jobElement: string;
  operator: OperatorType;
  kind: TimeStudyKind;
  category?: 'periodical' | 'changeover';
  /** One stopwatch reading per round; `null` = not measured yet. */
  readings: (number | null)[];
  /** R2 object key for this row's reference photo (PIC), or null/absent if none uploaded. */
  photoKey?: string | null;
  m4Link?: TimeStudyM4Link;
}

export interface TimeStudy {
  /** How many reading columns the sheet shows (the paper form has 10). */
  readingCount: number;
  rows: TimeStudyRow[];
}

// ── Module 2: Machine Capacity Sheet (ใบแสดงความสามารถของเครื่องจักร) ──────
export interface MachineCapacityRow {
  id: string;
  no: number;
  processName: string;
  machineNo: string;
  /** Operator time per unit at this machine, seconds. */
  manualTime: number;
  /** Machine auto-run time per unit, seconds. */
  autoTime: number;
  /** Units produced between tool changes. 0 = no tool change. */
  changeQty: number;
  /** Seconds one tool change takes. */
  changeTime: number;
}

export interface MachineCapacity {
  /** Length of the shift before breaks are taken out, minutes. */
  shiftGrossMinutes: number;
  /** Total break minutes inside the shift. */
  breakMinutes: number;
  /** Units the customer needs from this shift. 0 = not set. */
  requiredPerShift: number;
  rows: MachineCapacityRow[];
}

// ── Module 6: Kaizen Sheet (ใบ Kaizen) ──────────────────────────────────
export interface KaizenDetailRow {
  id: string;
  detail: string;
  /** 1-5 priority/effectiveness rating from the paper form's numbered
   * columns; the team's own convention decides what it means. */
  priority: number | null;
  response: string;
  eva: string;
}

export interface KaizenSheet {
  problem: string;
  solution: string;
  /** Free-text description of the before/after work-station state.
   * Photo/image attachment is a planned future addition (Phase 5b-3),
   * not implemented here. */
  beforeNote: string;
  afterNote: string;
  /** R2 object keys for the Before/After photos; exactly one photo per side. */
  beforePhotoKey?: string | null;
  afterPhotoKey?: string | null;
  details: KaizenDetailRow[];
  /** One overall result, not per Detail row. */
  result: string;
  /** One owner + one due date for the whole sheet, not per row. */
  responsiblePerson: string;
  dueDate: string; // ISO date string, same convention as ChartHeader.issueDate
}

/** Per-row figures derived from `readings` — never stored, always recomputed. */
export interface TimeStudyRowStats {
  min: number;
  max: number;
  fluctuation: number;
  average: number;
  count: number;
}

export interface ChartFile {
  id: string;
  name: string;
  folderId: string;
  createdAt: string;
  updatedAt: string;
  /** Locked charts' content is read-only until openNewRevision clears this. */
  lockedAt?: string | null;
  header: ChartHeader;
  steps: ChartStep[];
  layoutDiagram: LayoutDiagram;
  /** Legacy stopwatch data. Kept so files saved before 2026-07-31 still open. */
  timeMeasurement?: TimeMeasurement;
  /** Module 1 time measurement sheet — the source of truth for step times. */
  timeStudy?: TimeStudy;
  /** Module 2 machine capacity sheet. */
  machineCapacity?: MachineCapacity;
  /** Module 6 Kaizen problem/countermeasure sheet. */
  kaizen?: KaizenSheet;
}

export type RevisionSnapshotContent = Pick<ChartFile,
  'header' | 'steps' | 'layoutDiagram' | 'timeMeasurement' | 'timeStudy' | 'machineCapacity' | 'kaizen'>;

export interface RevisionSnapshotMeta {
  id: string;
  chartFileId: string;
  revNo: string;
  closedAt: string;
}

export interface RevisionSnapshot extends RevisionSnapshotMeta {
  content: RevisionSnapshotContent;
}

export interface ChartFolder {
  id: string;
  parentId?: string | null;
  name: string;
  processType: ProcessType;
  expanded: boolean;
  createdAt: string;
}

export interface AppDatabase {
  folders: ChartFolder[];
  files: ChartFile[];
  activeFileId: string | null;
}

export interface TrashEntry {
  id: string;
  kind: 'file' | 'folder';
  rootId: string;
  name: string;
  deletedAt: string;
  expiresAt: string;
  warnedAt: string | null;
  purgeStartedAt: string | null;
}
