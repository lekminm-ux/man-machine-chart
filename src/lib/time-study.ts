// ============================================================
// Module 1 — Time Measurement Sheet (ตารางจับเวลา)
//
// Mirrors the paper/Excel form used on the shop floor
// (`JOB_C CAP_1` in 3 TEN SET Line SUV_Rev.01.xlsx, rows 8–45):
//
//   Min.   =MIN(C8:G8)
//   Max.   =MAX(C8:G8)
//   Aver.  =AVERAGE(C8:G8)
//   Fluc.  = Max - Min          (blank on the sheet, defined in the blueprint)
//   TOTAL  =SUM(C8:C44)-C25     ← the machine row is subtracted out
//
// The last formula is the important one: time the machine runs on its own is
// not part of the operator's workload, so machine rows never count toward the
// operator totals.
// ============================================================

import { ALL_WORKERS } from '@/types';
import type {
  ChartStep,
  OperatorType,
  TimeStudy,
  TimeStudyKind,
  TimeStudyRow,
  TimeStudyRowStats,
} from '@/types';
import { getCalculatedSteps } from './chart-utils';

export const DEFAULT_READING_COUNT = 10;

/** Readings that have actually been measured (blank cells are ignored, like Excel). */
function measured(readings: (number | null)[]): number[] {
  return readings.filter((r): r is number => typeof r === 'number' && !Number.isNaN(r));
}

/** Round to 2 decimals — the sheet records hundredths of a second. */
export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Min / Max / Fluctuation / Average of one job element. */
export function computeRowStats(row: TimeStudyRow): TimeStudyRowStats {
  const vals = measured(row.readings);
  if (vals.length === 0) {
    return { min: 0, max: 0, fluctuation: 0, average: 0, count: 0 };
  }
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const average = vals.reduce((a, b) => a + b, 0) / vals.length;
  return {
    min: round2(min),
    max: round2(max),
    fluctuation: round2(max - min),
    average: round2(average),
    count: vals.length,
  };
}

export function isMachineRow(row: TimeStudyRow): boolean {
  return row.kind === 'machine' || row.operator === 'Auto M/C';
}

function rowCategory(row: TimeStudyRow): 'regular' | 'periodical' | 'changeover' {
  return row.category ?? 'regular';
}

export type TimeStudyCategory = 'regular' | 'periodical' | 'changeover';

/**
 * Select one operator's rows for one time category in the same bucket used by
 * computeOperatorTotals, while preserving the existing kind stack order.
 */
export function rowsForOperatorByCategory(
  study: TimeStudy,
  operator: OperatorType,
  category: TimeStudyCategory
): TimeStudyRow[] {
  const kindOrder: Record<TimeStudyKind, number> = {
    man: 0,
    walk: 1,
    idle: 2,
    machine: 3,
  };

  return study.rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => {
      const bucket: OperatorType = isMachineRow(row) ? 'Auto M/C' : row.operator;
      return bucket === operator && rowCategory(row) === category;
    })
    .sort((a, b) => kindOrder[a.row.kind] - kindOrder[b.row.kind] || a.row.seq - b.row.seq || a.index - b.index)
    .map(({ row }) => row);
}

/** Move one Module 1 job element to another operator without changing anything else. */
export function moveRowToOperator(
  study: TimeStudy,
  rowId: string,
  newOperator: OperatorType
): TimeStudy {
  const row = study.rows.find(item => item.id === rowId);
  if (!row || row.operator === newOperator) return study;

  return {
    ...study,
    rows: study.rows.map(item => item.id === rowId ? { ...item, operator: newOperator } : item),
  };
}

export interface PlanYamazumiInsertionRequest {
  rowId: string;
  targetOperator: OperatorType;
  insertion: {
    position: 'before' | 'after' | 'head' | 'tail';
    anchorRowId?: string;
  };
}

export type PlanYamazumiInsertionResult =
  | { ok: true; study: TimeStudy; changed: boolean; anchorRowId?: string }
  | { ok: false; error: string };

/**
 * Pure helper to plan a Yamazumi row insertion (Module 1 reorder/reassign candidate).
 */
export function planYamazumiInsertion(
  study: TimeStudy,
  request: PlanYamazumiInsertionRequest
): PlanYamazumiInsertionResult {
  if (!study || !Array.isArray(study.rows)) {
    return { ok: false, error: 'Invalid study: rows array is required' };
  }

  if (
    study.rows.some(
      r => !r || typeof r !== 'object' || typeof r.id !== 'string' || typeof r.operator !== 'string'
    )
  ) {
    return { ok: false, error: 'Invalid study: rows contain null or malformed row entries' };
  }

  if (
    !request ||
    typeof request.rowId !== 'string' ||
    !request.targetOperator ||
    !request.insertion ||
    !['before', 'after', 'head', 'tail'].includes(request.insertion.position)
  ) {
    return { ok: false, error: 'Invalid plan insertion request' };
  }

  const { rowId, targetOperator, insertion } = request;
  const { position, anchorRowId } = insertion;

  const isEligibleWorker = (op: unknown): boolean => {
    if (typeof op !== 'string' || op === 'Auto M/C') {
      return false;
    }
    return !ALL_WORKERS || ALL_WORKERS.some(w => w === op);
  };

  if (!isEligibleWorker(targetOperator)) {
    return { ok: false, error: `Invalid or ineligible target operator: ${targetOperator}` };
  }

  const matchingSourceRows = study.rows.filter(r => r.id === rowId);
  if (matchingSourceRows.length !== 1) {
    return {
      ok: false,
      error: matchingSourceRows.length === 0
        ? `Source row not found: ${rowId}`
        : `Ambiguous source row: multiple rows found with id ${rowId}`,
    };
  }

  const sourceRow = matchingSourceRows[0];
  if (isMachineRow(sourceRow)) {
    return { ok: false, error: `Source row cannot be a machine row: ${rowId}` };
  }

  if (!isEligibleWorker(sourceRow.operator)) {
    return { ok: false, error: `Invalid or ineligible source operator: ${sourceRow.operator}` };
  }

  const targetWorkerRowsExcludingSource = study.rows.filter(
    r => r.operator === targetOperator && !isMachineRow(r) && r.id !== rowId
  );

  let resolvedAnchorId: string | undefined;

  if (position === 'head' || position === 'tail') {
    if (targetWorkerRowsExcludingSource.length === 0) {
      if (anchorRowId) {
        return { ok: false, error: 'anchorRowId must not be provided when target worker has no rows' };
      }
      resolvedAnchorId = undefined;
    } else {
      const boundaryRow =
        position === 'head'
          ? targetWorkerRowsExcludingSource[0]
          : targetWorkerRowsExcludingSource[targetWorkerRowsExcludingSource.length - 1];

      const matchingBoundaryRows = study.rows.filter(r => r.id === boundaryRow.id);
      if (matchingBoundaryRows.length !== 1) {
        return {
          ok: false,
          error: `Ambiguous anchor row: multiple rows found with id ${boundaryRow.id}`,
        };
      }

      resolvedAnchorId = boundaryRow.id;

      if (anchorRowId && anchorRowId !== resolvedAnchorId) {
        return {
          ok: false,
          error: `Conflicting anchorRowId ${anchorRowId}; expected ${resolvedAnchorId} for position ${position}`,
        };
      }
    }
  } else {
    if (!anchorRowId) {
      return { ok: false, error: `Position '${position}' requires anchorRowId` };
    }

    if (anchorRowId === rowId) {
      if (targetOperator !== sourceRow.operator) {
        return {
          ok: false,
          error: `Anchor row ${anchorRowId} must belong to target operator ${targetOperator} and cannot be machine`,
        };
      }
      resolvedAnchorId = anchorRowId;
    } else {
      const matchingAnchorRows = study.rows.filter(r => r.id === anchorRowId);
      if (matchingAnchorRows.length !== 1) {
        return {
          ok: false,
          error: matchingAnchorRows.length === 0
            ? `Anchor row not found: ${anchorRowId}`
            : `Ambiguous anchor row: multiple rows found with id ${anchorRowId}`,
        };
      }

      const anchorRow = matchingAnchorRows[0];
      if (anchorRow.operator !== targetOperator || isMachineRow(anchorRow)) {
        return {
          ok: false,
          error: `Anchor row ${anchorRowId} must belong to target operator ${targetOperator} and cannot be machine`,
        };
      }

      resolvedAnchorId = anchorRowId;
    }
  }

  if (sourceRow.operator === targetOperator) {
    if (anchorRowId && anchorRowId === rowId) {
      return { ok: true, study, changed: false, anchorRowId };
    }
    if (targetWorkerRowsExcludingSource.length === 0) {
      return { ok: true, study, changed: false, anchorRowId: resolvedAnchorId };
    }
  }

  const rowsWithoutSource = study.rows.filter(r => r.id !== rowId);
  const updatedSourceRow =
    sourceRow.operator === targetOperator
      ? sourceRow
      : { ...sourceRow, operator: targetOperator };

  let newRows: TimeStudyRow[];
  if (!resolvedAnchorId) {
    newRows = [...rowsWithoutSource, updatedSourceRow];
  } else {
    const anchorIndex = rowsWithoutSource.findIndex(r => r.id === resolvedAnchorId);
    if (anchorIndex === -1) {
      return { ok: false, error: `Failed to locate resolved anchor row ${resolvedAnchorId} in array` };
    }

    if (position === 'before' || position === 'head') {
      newRows = [
        ...rowsWithoutSource.slice(0, anchorIndex),
        updatedSourceRow,
        ...rowsWithoutSource.slice(anchorIndex),
      ];
    } else {
      newRows = [
        ...rowsWithoutSource.slice(0, anchorIndex + 1),
        updatedSourceRow,
        ...rowsWithoutSource.slice(anchorIndex + 1),
      ];
    }
  }

  const isUnchanged =
    newRows.length === study.rows.length &&
    newRows.every(
      (row, idx) =>
        row.id === study.rows[idx].id && row.operator === study.rows[idx].operator
    );

  if (isUnchanged) {
    return { ok: true, study, changed: false, anchorRowId: resolvedAnchorId };
  }

  const renumberedRows = newRows.map((row, idx) => {
    const nextSeq = idx + 1;
    return row.seq === nextSeq ? row : { ...row, seq: nextSeq };
  });

  return {
    ok: true,
    study: {
      ...study,
      rows: renumberedRows,
    },
    changed: true,
    anchorRowId: resolvedAnchorId,
  };
}

export interface TimeStudyTotals {
  /** Per reading column, machine rows excluded — `=SUM(C8:C44)-C25`. */
  perReading: number[];
  min: number;
  max: number;
  average: number;
  /** Machine rows only, kept separate the way the sheet highlights them. */
  machineMin: number;
  machineMax: number;
  machineAverage: number;
}

/** Column totals of the sheet. Machine rows are excluded from the operator totals. */
export function computeTotals(study: TimeStudy): TimeStudyTotals {
  const perReading = Array.from({ length: study.readingCount }, (_, i) =>
    round2(
      study.rows
        .filter(r => !isMachineRow(r))
        .reduce((sum, r) => sum + (r.readings[i] ?? 0), 0)
    )
  );

  const sumBy = (rows: TimeStudyRow[], pick: (s: TimeStudyRowStats) => number) =>
    round2(rows.reduce((sum, r) => sum + pick(computeRowStats(r)), 0));

  const workerRows = study.rows.filter(r => !isMachineRow(r));
  const machineRows = study.rows.filter(isMachineRow);

  return {
    perReading,
    min: sumBy(workerRows, s => s.min),
    max: sumBy(workerRows, s => s.max),
    average: sumBy(workerRows, s => s.average),
    machineMin: sumBy(machineRows, s => s.min),
    machineMax: sumBy(machineRows, s => s.max),
    machineAverage: sumBy(machineRows, s => s.average),
  };
}

export interface OperatorTotal {
  operator: OperatorType;
  min: number;
  max: number;
  average: number;
  rowCount: number;
  manMin: number;
  walkMin: number;
  idleMin: number;
  periodicalMin: number;
  changeoverMin: number;
}

/**
 * Totals per operator. Machine rows are reported under `Auto M/C` so the
 * operator columns stay comparable with the Module 5 Yamazumi bars.
 */
export function computeOperatorTotals(study: TimeStudy): OperatorTotal[] {
  const byOperator = new Map<OperatorType, TimeStudyRow[]>();
  for (const row of study.rows) {
    const key: OperatorType = isMachineRow(row) ? 'Auto M/C' : row.operator;
    const list = byOperator.get(key);
    if (list) list.push(row);
    else byOperator.set(key, [row]);
  }

  return [...byOperator.entries()].map(([operator, rows]) => {
    const regularRows = rows.filter(row => rowCategory(row) === 'regular');
    const sumRows = (sourceRows: TimeStudyRow[], pick: (stats: TimeStudyRowStats) => number) =>
      round2(sourceRows.reduce((sum, row) => sum + pick(computeRowStats(row)), 0));

    return {
      operator,
      min: sumRows(regularRows, stats => stats.min),
      max: sumRows(regularRows, stats => stats.max),
      average: sumRows(regularRows, stats => stats.average),
      rowCount: regularRows.length,
      manMin: sumRows(regularRows.filter(row => row.kind === 'man'), stats => stats.min),
      walkMin: sumRows(regularRows.filter(row => row.kind === 'walk'), stats => stats.min),
      idleMin: sumRows(regularRows.filter(row => row.kind === 'idle'), stats => stats.min),
      periodicalMin: sumRows(rows.filter(row => rowCategory(row) === 'periodical'), stats => stats.min),
      changeoverMin: sumRows(rows.filter(row => rowCategory(row) === 'changeover'), stats => stats.min),
    };
  });
}

/** An empty row ready for typing. */
export function makeEmptyRow(
  id: string,
  seq: number,
  readingCount: number,
  operator: OperatorType = 'Worker A'
): TimeStudyRow {
  return {
    id,
    seq,
    jobElement: '',
    operator,
    kind: 'man',
    readings: Array.from({ length: readingCount }, () => null),
  };
}

/** Grow or shrink every row so it matches the sheet's column count. */
export function resizeReadings(study: TimeStudy, readingCount: number): TimeStudy {
  return {
    readingCount,
    rows: study.rows.map(r => ({
      ...r,
      readings: Array.from({ length: readingCount }, (_, i) => r.readings[i] ?? null),
    })),
  };
}

/** Renumber Seq 1..n after an insert, delete or move. */
export function renumber(rows: TimeStudyRow[]): TimeStudyRow[] {
  return rows.map((r, i) => ({ ...r, seq: i + 1 }));
}

// ── Bridge: Module 4 step table ⇄ Module 1 sheet ────────────────────────────
//
// The two modules store time differently and mixing them up corrupts every
// downstream number:
//   • Module 4 `ChartStep` fields are STOP (clock) readings — the duration of a
//     step is stopTime − startTime.
//   • Module 1 readings are DURATIONS of a single job element.
// Both directions therefore go through `getCalculatedSteps`, the same helper the
// chart itself uses, instead of copying the raw numbers across.

function kindOfCalculatedStep(step: {
  operator: OperatorType;
  calcManual: number;
  calcMachine: number;
  calcWalk: number;
  calcIdle: number;
}): TimeStudyKind {
  if (step.operator === 'Auto M/C' || step.calcMachine > 0) return 'machine';
  if (step.calcWalk > 0) return 'walk';
  if (step.calcIdle > 0) return 'idle';
  return 'man';
}

/**
 * Seed the sheet from step data that was already typed into Module 4.
 * Each step becomes one row whose 1st reading is the step's calculated
 * duration; the remaining rounds stay blank for the user to fill in later.
 */
export function timeStudyFromSteps(
  steps: ChartStep[],
  readingCount: number = DEFAULT_READING_COUNT,
  makeId: () => string = () => Math.random().toString(36).slice(2)
): TimeStudy {
  const rows = getCalculatedSteps(steps).map((step, i) => {
    const readings: (number | null)[] = Array.from({ length: readingCount }, () => null);
    readings[0] = step.calcDuration > 0 ? round2(step.calcDuration) : null;
    return {
      id: makeId(),
      seq: i + 1,
      jobElement: step.description,
      operator: step.operator,
      kind: kindOfCalculatedStep(step),
      readings,
    };
  });
  return { readingCount, rows };
}

export type PushBasis = 'min' | 'average' | 'max';

/**
 * Turn the sheet back into Module 4 steps.
 *
 * Both modules store durations now, so the chosen reading drops straight into
 * the matching column. `startTime` is left at 0 so `getCalculatedSteps` chains
 * the rows exactly as it does for hand-typed data.
 */
export function stepsFromTimeStudy(
  study: TimeStudy,
  basis: PushBasis = 'min',
  makeId: () => string = () => Math.random().toString(36).slice(2)
): ChartStep[] {
  return study.rows.map((row, i) => {
    const stats = computeRowStats(row);
    const duration = basis === 'max' ? stats.max : basis === 'average' ? stats.average : stats.min;

    const machine = isMachineRow(row);
    const kind = machine ? 'machine' : row.kind;
    return {
      id: makeId(),
      no: i + 1,
      description: row.jobElement,
      operator: (machine ? 'Auto M/C' : row.operator) as OperatorType,
      manualTime: kind === 'man' ? duration : 0,
      machineTime: kind === 'machine' ? duration : 0,
      walkingTime: kind === 'walk' ? duration : 0,
      idleTime: kind === 'idle' ? duration : 0,
      startTime: 0,
    };
  });
}

/**
 * Parse a block copied out of Excel (tab separated columns, newline separated
 * rows) into a numeric grid. Empty cells stay `null`.
 */
export function parsePastedGrid(text: string): (number | null)[][] {
  return text
    .replace(/\r/g, '')
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line =>
      line.split('\t').map(cell => {
        const trimmed = cell.trim().replace(/,/g, '');
        if (trimmed === '') return null;
        const n = Number(trimmed);
        return Number.isFinite(n) ? n : null;
      })
    );
}

export interface M4RelationValidationResult {
  valid: boolean;
  ok: boolean;
  errors: string[];
}

export function validateTimeStudyM4Links(
  fileIdOrRows: string | TimeStudyRow[] | { fileId?: string; rows?: TimeStudyRow[]; steps?: ChartStep[] },
  rowsOrSteps?: TimeStudyRow[] | ChartStep[],
  stepsOrFileId?: ChartStep[] | string
): M4RelationValidationResult {
  let fileId: string | undefined;
  let rows: TimeStudyRow[] = [];
  let steps: ChartStep[] = [];

  if (typeof fileIdOrRows === 'string') {
    fileId = fileIdOrRows;
    rows = (rowsOrSteps as TimeStudyRow[]) || [];
    steps = (stepsOrFileId as ChartStep[]) || [];
  } else if (Array.isArray(fileIdOrRows)) {
    rows = fileIdOrRows;
    steps = (rowsOrSteps as ChartStep[]) || [];
    fileId = typeof stepsOrFileId === 'string' ? stepsOrFileId : undefined;
  } else if (fileIdOrRows && typeof fileIdOrRows === 'object') {
    fileId = fileIdOrRows.fileId;
    rows = fileIdOrRows.rows || [];
    steps = fileIdOrRows.steps || [];
  }

  const errors: string[] = [];

  if (!fileId || typeof fileId !== 'string' || !fileId.trim()) {
    errors.push('Missing expected fileId');
  }

  const rowIdSet = new Set<string>();
  for (const row of rows) {
    if (!row.id) {
      errors.push('Row missing id');
    } else if (rowIdSet.has(row.id)) {
      errors.push(`Duplicate row id '${row.id}' in rows`);
    } else {
      rowIdSet.add(row.id);
    }
  }

  const stepIdSet = new Set<string>();
  const stepMap = new Map<string, ChartStep>();
  for (const step of steps) {
    if (!step.id) {
      errors.push('Step missing id');
    } else if (stepIdSet.has(step.id)) {
      errors.push(`Duplicate step id '${step.id}' in steps`);
    } else {
      stepIdSet.add(step.id);
      stepMap.set(step.id, step);
    }
  }

  const stepToRowLinks = new Map<string, string>();

  for (const row of rows) {
    if (!row.m4Link) continue;
    const link = row.m4Link;

    if (link.v !== 1) {
      errors.push(`Invalid link version '${link.v}' on row '${row.id}', expected 1`);
    }

    if (!link.rowId || link.rowId !== row.id) {
      errors.push(`Link rowId '${link.rowId}' does not match actual row id '${row.id}'`);
    }

    if (fileId && link.fileId !== fileId) {
      errors.push(`Foreign file ID '${link.fileId}' on row '${row.id}', expected '${fileId}'`);
    } else if (!link.fileId) {
      errors.push(`Link missing fileId on row '${row.id}'`);
    }

    if (!link.via || !['confirmed', 'import', 'export'].includes(link.via)) {
      errors.push(`Invalid via '${link.via}' on row '${row.id}'`);
    }

    if (isMachineRow(row)) {
      errors.push(`Machine row '${row.id}' (${row.operator}) is ineligible for worker linking`);
    } else if (!ALL_WORKERS.includes(row.operator as OperatorType)) {
      errors.push(`Row '${row.id}' operator '${row.operator}' is ineligible for worker linking`);
    }

    if (!link.stepId) {
      errors.push(`Link missing stepId on row '${row.id}'`);
    } else {
      const targetStep = stepMap.get(link.stepId);
      if (!targetStep) {
        errors.push(`Missing step: stepId '${link.stepId}' linked from row '${row.id}' not found in steps`);
      } else {
        if (targetStep.operator === 'Auto M/C') {
          errors.push(`Target step '${targetStep.id}' is Auto M/C machine step and ineligible for worker linking`);
        } else if (!ALL_WORKERS.includes(targetStep.operator as OperatorType)) {
          errors.push(`Target step '${targetStep.id}' operator '${targetStep.operator}' is ineligible for worker linking`);
        }

        if (stepToRowLinks.has(link.stepId)) {
          errors.push(`Many-to-one relation: step '${link.stepId}' is already linked to row '${stepToRowLinks.get(link.stepId)}', cannot link to row '${row.id}'`);
        } else {
          stepToRowLinks.set(link.stepId, row.id);
        }
      }
    }
  }

  return {
    valid: errors.length === 0,
    ok: errors.length === 0,
    errors,
  };
}

export const validateM4Relation = validateTimeStudyM4Links;
export const validateM4Links = validateTimeStudyM4Links;
export const validateTimeStudyRelation = validateTimeStudyM4Links;

