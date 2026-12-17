'use client';

import React, { useRef, useState } from 'react';
import { useChartStore } from '@/store/useChartStore';
import { ALL_WORKERS, type OperatorType, type TimeStudyRow } from '@/types';
import { getCalculatedSteps, type CalculatedStep } from '@/lib/chart-utils';
import {
  computeOperatorTotals,
  computeRowStats,
  isMachineRow,
  type PlanYamazumiInsertionRequest,
} from '@/lib/time-study';
import { BarChart3 } from 'lucide-react';

const PERIODICAL_PATTERN = 'repeating-linear-gradient(45deg, rgba(30, 41, 59, 0.7) 0 3px, rgba(148, 163, 184, 0.45) 3px 7px)';
const CHANGEOVER_PATTERN = 'linear-gradient(90deg, rgba(30, 41, 59, 0.6) 0 1px, transparent 1px 8px), linear-gradient(0deg, rgba(30, 41, 59, 0.6) 0 1px, transparent 1px 8px)';
const JOB_DRAG_TYPE = 'application/x-yamazumi-job';
type Insertion = PlanYamazumiInsertionRequest['insertion'];
type DragPayload = { fileId: string; rowId: string; expectedUpdatedAt: string };

const JOB_COLORS = [
  '#2563eb', '#16a34a', '#d97706', '#dc2626', '#9333ea',
  '#0891b2', '#ea580c', '#4f46e5', '#059669', '#ca8a04',
  '#e11d48', '#7c3aed', '#0284c7', '#65a30d', '#c026d3'
];

export function getJobColor(id: string | number, fullFileIds?: (string | number)[]): string {
  if (id === undefined || id === null || id === '') return '#94a3b8';
  if (fullFileIds && fullFileIds.length > 0) {
    const canonical = Array.from(new Set(fullFileIds.map(x => String(x)))).sort();
    const idx = canonical.indexOf(String(id));
    if (idx !== -1) {
      if (idx < JOB_COLORS.length) {
        return JOB_COLORS[idx];
      }
      const hue = Math.round(((idx - JOB_COLORS.length) * 137.5) % 360);
      return `hsl(${hue}, 70%, 50%)`;
    }
  }
  const str = String(id);
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return JOB_COLORS[Math.abs(hash) % JOB_COLORS.length];
}

export function getJobLabel(id: string | number, isM1: boolean = false, seq?: number): string {
  void isM1;
  if (seq !== undefined && seq !== null) {
    return `#${seq}`;
  }
  if (typeof id === 'number') {
    return `#${id}`;
  }
  if (id === undefined || id === null) return '';
  return String(id);
}

export default function Module5_YamazumiChart() {
  const activeFile = useChartStore(s => s.activeFile());
  const updateTimeMeasurement = useChartStore(s => s.updateTimeMeasurement);
  const confirmYamazumiLink = useChartStore(s => s.confirmYamazumiLink);
  const isSyncing = useChartStore(s => s.syncStatus === 'syncing');

  const [localTaktTime, setLocalTaktTime] = useState<number | string>(
    activeFile?.timeMeasurement?.taktTime || 60
  );
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null);
  const dragPayload = useRef<DragPayload | null>(null);
  const [dropTarget, setDropTarget] = useState<{ operator: OperatorType; insertion: Insertion } | null>(null);
  const [selectedM4StepId, setSelectedM4StepId] = useState<Record<string, string>>({});
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [showEmptyWorkers, setShowEmptyWorkers] = useState<boolean>(false);

  if (!activeFile) {
    return <div className="p-8 text-center text-slate-500">Please open a file from the sidebar to use Module 5.</div>;
  }
  const isLocked = Boolean(activeFile.lockedAt);

  const handleSaveTaktTime = () => {
    const val = Number(localTaktTime);
    if (localTaktTime !== '' && Number.isFinite(val) && val > 0) {
      updateTimeMeasurement({ taktTime: val });
    }
  };

  // Group steps by operator.
  // Step fields hold STOP times, not durations, so bar heights must come from
  // getCalculatedSteps — summing the raw fields double-counts every step after
  // the first and makes M5 disagree with M1 and M4.
  const operatorSteps: Record<string, CalculatedStep[]> = {};
  ALL_WORKERS.forEach(w => operatorSteps[w] = []);
  getCalculatedSteps(activeFile.steps).forEach(step => {
    if (operatorSteps[step.operator]) {
      operatorSteps[step.operator].push(step);
    }
  });

  const hasTimeStudy = (activeFile.timeStudy?.rows?.length ?? 0) > 0;
  const timeStudyTotals = hasTimeStudy ? computeOperatorTotals(activeFile.timeStudy!) : [];
  const timeStudyByOperator = new Map(timeStudyTotals.map(total => [total.operator, total]));
  const hasCategorizedTime = hasTimeStudy && activeFile.timeStudy!.rows.some(row => row.category !== undefined);

  // Use Module 1 as the source of truth when it has rows. Keep the existing
  // Module 4 calculation path intact for charts that have never used Module 1.
  const activeOperators = hasTimeStudy
    ? ALL_WORKERS.filter(operator => timeStudyByOperator.has(operator))
    : ALL_WORKERS.filter(w => operatorSteps[w].length > 0);

  const handleRowDragStart = (event: React.DragEvent<HTMLDivElement>, rowId: string) => {
    if (isLocked || isSyncing) {
      event.preventDefault();
      return;
    }
    const payload = { fileId: activeFile.id, rowId, expectedUpdatedAt: activeFile.updatedAt };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(JOB_DRAG_TYPE, JSON.stringify(payload));
    dragPayload.current = payload;
    setDraggingRowId(rowId);
  };

  const handleRowDragEnd = () => {
    dragPayload.current = null;
    setDraggingRowId(null);
    setDropTarget(null);
  };

  const handleOperatorDragOver = (event: React.DragEvent<HTMLDivElement>, operator: OperatorType, insertion: Insertion) => {
    if (isLocked || isSyncing || !dragPayload.current || !event.dataTransfer.types.includes(JOB_DRAG_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setDropTarget(previous => previous?.operator === operator &&
      previous.insertion.position === insertion.position &&
      previous.insertion.anchorRowId === insertion.anchorRowId ? previous : { operator, insertion });
  };

  const handleOperatorDrop = (event: React.DragEvent<HTMLDivElement>, newOperator: OperatorType, insertion: Insertion) => {
    if (isLocked) return;
    const payload = dragPayload.current;
    if (!payload) return;
    event.preventDefault();
    event.stopPropagation();
    handleRowDragEnd();
    if (!hasTimeStudy) return;
    if (event.dataTransfer.getData(JOB_DRAG_TYPE) !== JSON.stringify(payload)) {
      window.alert('Invalid drag payload');
      return;
    }

    const { fileId, rowId, expectedUpdatedAt } = payload;
    if (fileId !== activeFile.id) {
      window.alert('Cannot drop row from a different file');
      return;
    }

    if (expectedUpdatedAt !== activeFile.updatedAt) {
      window.alert('Stale drag operation: file has been modified');
      return;
    }

    const result = useChartStore.getState().moveYamazumiJob({
      fileId,
      rowId,
      targetOperator: newOperator,
      expectedUpdatedAt,
      insertion,
    });
    if (!result.ok && result.error) {
      if (result.error.includes('missing durable link') || result.error.includes('durable link')) {
        window.alert(
          `${result.error}\nกรุณาเลือกงาน M4 ที่ตรงกันใน Job Key แล้วกด Confirm ก่อนลากอีกครั้ง\nPlease select the matching M4 job in Job Key and press Confirm before dragging again`
        );
      } else {
        window.alert(result.error);
      }
    }
  };

  const rowInsertion = (event: React.DragEvent<HTMLDivElement>, anchorRowId: string): Insertion => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { anchorRowId, position: event.clientY < rect.top + rect.height / 2 ? 'after' : 'before' };
  };

  const handleColumnDragLeave = (event: React.DragEvent<HTMLDivElement>, operator: OperatorType) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setDropTarget(previous => previous?.operator === operator ? null : previous);
  };

  const renderJob = (row: TimeStudyRow, op: OperatorType, fullFileIds: string[]) => {
    const rowMin = computeRowStats(row).min;
    if (rowMin <= 0) return null;
    const height = rowMin * pxPerSec;
    const position = dropTarget?.operator === op && dropTarget.insertion.anchorRowId === row.id
      ? dropTarget.insertion.position : null;
    const borderColor = row.kind === 'walk' ? 'border-emerald-600' : row.kind === 'idle' ? 'border-red-600' : 'border-slate-700';
    const pattern = row.category === 'periodical' ? PERIODICAL_PATTERN : row.category === 'changeover' ? CHANGEOVER_PATTERN : undefined;
    return (
      <div
        key={row.id}
        data-row-id={row.id}
        data-insertion={position ?? undefined}
        className={`relative w-full shrink-0 border-b ${borderColor} ${draggingRowId === row.id ? 'cursor-grabbing opacity-60' : isLocked ? 'cursor-not-allowed' : 'cursor-grab'}`}
        style={{ height, backgroundColor: getJobColor(row.id, fullFileIds), backgroundImage: pattern, backgroundSize: row.category === 'changeover' ? '8px 8px' : undefined }}
        title={`#${row.seq}/${row.jobElement}/${rowMin}s/${row.kind || 'regular'}/${row.category || 'regular'}`}
        draggable={hasTimeStudy && !isLocked && !isSyncing}
        onDragStart={event => handleRowDragStart(event, row.id)}
        onDragEnd={handleRowDragEnd}
        onDragOver={event => handleOperatorDragOver(event, op, rowInsertion(event, row.id))}
        onDrop={event => handleOperatorDrop(event, op, rowInsertion(event, row.id))}
      >
        {height >= 18 && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="px-1 rounded bg-slate-900/80 text-[10px] font-medium text-white/90 truncate">
              {getJobLabel(row.id, true, row.seq)}
            </span>
          </span>
        )}
        {position && <span aria-hidden className={`pointer-events-none absolute inset-x-0 z-30 h-1 bg-cyan-300 ${position === 'after' ? 'top-0' : 'bottom-0'}`} />}
      </div>
    );
  };

  const displayedOperators = hasTimeStudy && showEmptyWorkers
    ? ALL_WORKERS
    : activeOperators;

  const operatorTotals = activeOperators.map(op => {
    if (hasTimeStudy) {
      const total = timeStudyByOperator.get(op);
      return {
        op,
        total: total?.min ?? 0,
        totalMin: total?.min ?? 0,
        totalMax: total?.max ?? 0,
        totalAverage: total?.average ?? 0,
        manMin: total?.manMin ?? 0,
        walkMin: total?.walkMin ?? 0,
        idleMin: total?.idleMin ?? 0,
        periodicalMin: total?.periodicalMin ?? 0,
        changeoverMin: total?.changeoverMin ?? 0,
      };
    }

    const total = operatorSteps[op].reduce((acc, step) => acc + step.calcManual + step.calcWalk + step.calcIdle, 0);
    return {
      op,
      total,
      totalMin: total,
      totalMax: total,
      totalAverage: total,
      manMin: 0,
      walkMin: 0,
      idleMin: 0,
      periodicalMin: 0,
      changeoverMin: 0,
    };
  });

  // Find max total time for scaling the chart height
  const maxTotalTime = Math.max(
    Number.isFinite(Number(localTaktTime)) && Number(localTaktTime) > 0 ? Number(localTaktTime) : 0,
    ...operatorTotals.map(t => hasTimeStudy
      ? t.totalMax + t.periodicalMin + t.changeoverMin
      : t.totalMax),
    0
  );

  // Chart rendering constants
  const CHART_HEIGHT = 400;
  const Y_MAX = Math.ceil((maxTotalTime + 10) / 10) * 10; // Round up to nearest 10

  const pxPerSec = CHART_HEIGHT / Y_MAX;

  return (
    <div className="flex-1 flex flex-col items-center bg-slate-50 min-h-screen p-8">
      <div className="w-full max-w-5xl space-y-6">
        <header className="flex justify-between items-center bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div>
            <h1 className="text-xl font-bold text-slate-800">Module 5: Auto-Yamazumi Chart</h1>
            <p className="text-sm text-slate-500">Workload balancing and Takt Time comparison</p>
          </div>
          
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={showEmptyWorkers}
                onChange={e => setShowEmptyWorkers(e.target.checked)}
                disabled={draggingRowId !== null}
              />
              Show empty workers
            </label>
            <div className="flex items-center bg-slate-100 rounded-lg px-3 py-1.5 border border-slate-200">
              <span className="text-sm font-bold text-slate-600 mr-2">Takt Time (s):</span>
              <input
                type="number"
                step="any"
                value={localTaktTime}
                onChange={e => {
                  const raw = e.target.value;
                  const val = Number(raw);
                  if (raw !== '' && Number.isFinite(val) && val > 0) {
                    setLocalTaktTime(val);
                    updateTimeMeasurement({ taktTime: val });
                  } else {
                    setLocalTaktTime(raw);
                  }
                }}
                disabled={isLocked}
                aria-invalid={localTaktTime === '' || !Number.isFinite(Number(localTaktTime)) || Number(localTaktTime) <= 0}
                className={`w-16 bg-white border ${localTaktTime === '' || !Number.isFinite(Number(localTaktTime)) || Number(localTaktTime) <= 0 ? 'border-red-500 text-red-600 focus:border-red-500' : 'border-slate-300 focus:border-blue-500'} rounded px-2 py-1 text-sm font-mono text-slate-800 focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed disabled:bg-slate-100`}
              />
            </div>
            {(localTaktTime === '' || !Number.isFinite(Number(localTaktTime)) || Number(localTaktTime) <= 0) && (
              <span className="text-xs text-red-500 font-medium">
                {localTaktTime === '' ? 'Takt time is required' : 'Must be greater than 0'}
              </span>
            )}
            <button
              onClick={handleSaveTaktTime}
              disabled={isLocked}
              className="bg-slate-800 text-white px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-slate-700 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed disabled:bg-slate-100"
            >
              Update Benchmark
            </button>
          </div>
        </header>

        <div className="bg-white rounded-3xl p-8 border border-slate-200 shadow-sm relative">
          <div className="flex justify-between mb-8 border-b border-slate-100 pb-4">
            <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
              <BarChart3 className="text-blue-500" /> Operator Workload Distribution
            </h2>
            <div className="flex gap-4 text-sm font-medium">
              <div className="flex items-center gap-2"><div className="w-3 h-3 bg-slate-800 rounded-sm"></div> Manual Work</div>
              <div className="flex items-center gap-2"><div className="w-3 h-3 bg-emerald-500 rounded-sm"></div> Walking</div>
              <div className="flex items-center gap-2"><div className="w-3 h-3 bg-red-500 rounded-sm"></div> Idle</div>
              <div className="flex items-center gap-2 text-xs text-slate-400">(fill=job, border/pattern=activity)</div>
              {hasTimeStudy && (
                <>
                  <div className="flex items-center gap-2">
                    <div
                      className="w-3 h-3 rounded-sm border border-slate-500"
                      style={{ backgroundImage: 'repeating-linear-gradient(135deg, rgba(71, 85, 105, 0.45) 0 3px, rgba(226, 232, 240, 0.7) 3px 6px)' }}
                    ></div>
                    Max
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="w-4 h-0.5 bg-violet-700 rounded-full"></div>
                    Average
                  </div>
                  {hasCategorizedTime && (
                    <>
                      <div className="flex items-center gap-2">
                        <div
                          className="w-3 h-3 rounded-sm border border-slate-500"
                          style={{ backgroundImage: PERIODICAL_PATTERN }}
                        ></div>
                        Periodical
                      </div>
                      <div className="flex items-center gap-2">
                        <div
                          className="w-3 h-3 rounded-sm border border-slate-500"
                          style={{ backgroundImage: CHANGEOVER_PATTERN, backgroundSize: '8px 8px' }}
                        ></div>
                        Changeover
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="relative mt-8" style={{ height: CHART_HEIGHT + 60, paddingLeft: 40, paddingBottom: 40 }}>
            {/* Y Axis Labels */}
            {Array.from({ length: 6 }).map((_, i) => {
              const val = (Y_MAX / 5) * (5 - i);
              return (
                <div key={i} className="absolute left-0 w-full flex items-center" style={{ top: i * (CHART_HEIGHT / 5) }}>
                  <span className="text-xs text-slate-400 font-mono w-8 text-right pr-2 -translate-y-1/2">{val}</span>
                  <div className="flex-1 h-px bg-slate-100"></div>
                </div>
              );
            })}

            {/* Takt Time Benchmark Line */}
            <div 
              className="absolute left-10 right-0 z-10 flex items-center pointer-events-none" 
              style={{ bottom: (Number.isFinite(Number(localTaktTime)) && Number(localTaktTime) > 0 ? Number(localTaktTime) : 0) * pxPerSec + 40 }}
            >
              <div className="flex-1 h-0.5 bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]"></div>
              <span className="bg-red-500 text-white text-[10px] font-bold px-2 py-0.5 rounded-full ml-2 shadow-sm uppercase tracking-wide">
                Takt Time ({localTaktTime}s)
              </span>
            </div>

            {/* Bars Container */}
            <div className="absolute left-10 right-0 bottom-[40px] h-full flex justify-around items-end pt-10">
              {displayedOperators.map(op => {
                const hasRowsForOperator = activeOperators.includes(op);
                const isDropTarget = dropTarget?.operator === op;

                if (hasTimeStudy && !hasRowsForOperator) {
                  return (
                    <div
                      key={op}
                      data-worker={op}
                      onDragOver={event => handleOperatorDragOver(event, op, { position: 'tail' })}
                      onDrop={event => handleOperatorDrop(event, op, { position: 'tail' })}
                      onDragLeave={event => handleColumnDragLeave(event, op)}
                      className={`relative w-24 flex flex-col items-center ${isDropTarget ? 'rounded-lg bg-blue-50/70 ring-2 ring-blue-400' : ''}`}
                    >
                      <div
                        className="w-16 relative flex items-center justify-center border-2 border-dashed border-slate-300 rounded-t-sm text-xs text-slate-400"
                        style={{ height: maxTotalTime * pxPerSec }}
                      >
                        No work yet
                      </div>
                      <div className="absolute -bottom-8 font-bold text-sm text-slate-600 whitespace-nowrap">
                        {op}
                      </div>
                    </div>
                  );
                }

                const steps = operatorSteps[op];
                const total = operatorTotals.find(t => t.op === op);
                const totalMin = total?.totalMin ?? 0;
                const totalMax = total?.totalMax ?? 0;
                const totalAverage = total?.totalAverage ?? 0;
                const categoryMin = (total?.periodicalMin ?? 0) + (total?.changeoverMin ?? 0);
                const rows = activeFile.timeStudy?.rows ?? [];
                const jobs = rows.filter(row => row.operator === op && !isMachineRow(row) && computeRowStats(row).min > 0);
                const fullFileIds = rows.map(row => row.id);
                const stackHeight = jobs.reduce((height, row) => height + computeRowStats(row).min * pxPerSec, 0);
                const columnInsertion = (event: React.DragEvent<HTMLDivElement>): Insertion => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  let bottom = rect.bottom;
                  for (const row of jobs) {
                    const height = computeRowStats(row).min * pxPerSec;
                    if (event.clientY >= bottom - height) {
                      return { position: event.clientY >= bottom - height / 2 ? 'before' : 'after', anchorRowId: row.id };
                    }
                    bottom -= height;
                  }
                  const last = jobs[jobs.length - 1];
                  return last ? { position: 'after', anchorRowId: last.id } : { position: 'tail' };
                };
                return (
                  <div
                    key={op}
                    data-worker={op}
                    onDragOver={hasTimeStudy ? event => handleOperatorDragOver(event, op, columnInsertion(event)) : undefined}
                    onDrop={hasTimeStudy ? event => handleOperatorDrop(event, op, columnInsertion(event)) : undefined}
                    onDragLeave={hasTimeStudy ? event => handleColumnDragLeave(event, op) : undefined}
                    className={`relative w-24 flex flex-col items-center group ${isDropTarget ? 'rounded-lg bg-blue-50/70 ring-2 ring-blue-400' : ''}`}
                  >
                    {/* The Stacked Bar */}
                    {hasTimeStudy ? (
                      <div className="w-16 relative shadow-sm rounded-t-sm" style={{ height: maxTotalTime * pxPerSec }}>
                        <div className="absolute inset-x-0 bottom-0 flex flex-col-reverse rounded-t-sm">
                          {jobs.map(row => renderJob(row, op, fullFileIds))}
                        </div>

                        {totalMax > totalMin && (
                          <div
                            className="pointer-events-none absolute left-0 right-0 border border-slate-500/80"
                            style={{
                              bottom: stackHeight,
                              height: (totalMax - totalMin) * pxPerSec,
                              backgroundImage: 'repeating-linear-gradient(135deg, rgba(71, 85, 105, 0.35) 0 4px, rgba(226, 232, 240, 0.55) 4px 8px)',
                            }}
                            aria-label={`Regular max plus category minimums: ${totalMax + categoryMin}s`}
                          />
                        )}

                        {totalAverage > 0 && (
                          <div
                            className="pointer-events-none absolute -left-1 -right-1 z-20 h-1 bg-violet-700 rounded-full shadow-sm"
                            style={{ bottom: totalAverage * pxPerSec, transform: 'translateY(50%)' }}
                            aria-label={`Regular average: ${totalAverage}s`}
                          />
                        )}
                      </div>
                    ) : (
                      <div className="w-16 relative flex flex-col-reverse shadow-sm rounded-t-sm overflow-hidden" style={{ height: maxTotalTime * pxPerSec }}>
                        {steps.map((step) => {
                          const hManual = step.calcManual * pxPerSec;
                          const hWalk = step.calcWalk * pxPerSec;
                          const hIdle = step.calcIdle * pxPerSec;
                          const jobColor = getJobColor(step.id, (activeFile?.steps || []).map((s) => s.id));

                          return (
                            <React.Fragment key={step.id}>
                              {hManual > 0 && (
                                <div
                                  className="w-full border-b border-slate-700 hover:opacity-90 transition-colors cursor-pointer relative"
                                  style={{ height: hManual, backgroundColor: jobColor }}
                                  title={`#${step.no}/${step.description}/manual/${step.calcManual}s`}
                                >
                                  {hManual >= 18 && (
                                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                                      <span className="px-1 rounded bg-slate-900/80 text-[10px] font-medium text-white/90 truncate">
                                      #{step.no}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              )}
                              {hWalk > 0 && (
                                <div
                                  className="w-full border-b border-emerald-600 hover:opacity-90 transition-colors cursor-pointer relative"
                                  style={{ height: hWalk, backgroundColor: jobColor }}
                                  title={`#${step.no}/${step.description}/walk/${step.calcWalk}s`}
                                >
                                  {hWalk >= 18 && (
                                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                                      <span className="px-1 rounded bg-slate-900/80 text-[10px] font-medium text-white/90 truncate">
                                      #{step.no}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              )}
                              {hIdle > 0 && (
                                <div
                                  className="w-full border-b border-red-600 hover:opacity-90 transition-colors cursor-pointer relative"
                                  style={{ height: hIdle, backgroundColor: jobColor }}
                                  title={`#${step.no}/${step.description}/idle/${step.calcIdle}s`}
                                >
                                  {hIdle >= 18 && (
                                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                                      <span className="px-1 rounded bg-slate-900/80 text-[10px] font-medium text-white/90 truncate">
                                      #{step.no}
                                      </span>
                                    </span>
                                  )}
                                </div>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}
                    
                    {/* Total Time Label above bar */}
                    {hasTimeStudy ? (
                      <div className="absolute -top-9 text-center text-sm font-bold text-slate-700 font-mono whitespace-nowrap">
                        <div>Max {totalMax + categoryMin}s</div>
                        <div className="text-[10px] font-normal text-slate-500">Min {totalMin + categoryMin}s · Regular avg {totalAverage}s</div>
                      </div>
                    ) : (
                      <div className="absolute -top-6 text-sm font-bold text-slate-700 font-mono">
                        {total?.total}s
                      </div>
                    )}
                    
                    {/* Operator Label below bar */}
                    <div className="absolute -bottom-8 font-bold text-sm text-slate-600 whitespace-nowrap">
                      {op}
                    </div>
                  </div>
                );
              })}
              
              {displayedOperators.length === 0 && (
                <div className="w-full h-full flex items-center justify-center text-slate-400 italic">
                  No operator tasks defined yet. Add steps in Module 4.
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 border-t pt-3">
            <div className="text-xs font-semibold text-slate-500 mb-2">Job Key</div>
            {pairingError && (
              <div className="text-xs text-red-600 bg-red-50 p-2 rounded border border-red-200 mb-2">
                {pairingError}
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              {(() => {
                const m4Steps = (activeFile.steps ?? []).filter(
                  s => s.operator && ALL_WORKERS.includes(s.operator as OperatorType)
                );
                const fullJobs = hasTimeStudy
                  ? (activeFile.timeStudy?.rows ?? []).map((r, idx) => ({
                      id: r.id,
                      seq: r.seq !== undefined ? r.seq : idx + 1,
                      name: r.jobElement,
                      kind: r.kind || 'man',
                      category: r.category || '',
                      operator: r.operator || '',
                      m4Link: r.m4Link
                    }))
                  : (activeFile.steps ?? []).map((s, idx) => {
                      const acts = [
                        s.manualTime > 0 ? 'manual' : '',
                        s.machineTime > 0 ? 'machine' : '',
                        s.walkingTime > 0 ? 'walk' : '',
                        s.idleTime > 0 ? 'idle' : ''
                      ].filter(Boolean).join(', ');
                      return {
                        id: s.id,
                        seq: s.no !== undefined ? s.no : idx + 1,
                        name: s.description,
                        kind: 'M4',
                        category: acts,
                        operator: s.operator || '',
                        m4Link: undefined
                      };
                    });
                const fullFileIds = fullJobs.map(j => j.id);
                return fullJobs.map((job, idx) => {
                  const isEligible = hasTimeStudy && job.kind !== 'machine' && (job.kind === 'man' || job.kind === 'walk' || job.kind === 'idle') && ALL_WORKERS.includes(job.operator as OperatorType);
                  const link = job.m4Link;
                  const isLinked = Boolean(link?.stepId);
                  const currentSelection = selectedM4StepId[job.id] !== undefined
                    ? selectedM4StepId[job.id]
                    : (link?.stepId || '');

                  return (
                    <div
                      key={job.id ? String(job.id) : idx}
                      className="flex flex-wrap items-center gap-2 text-xs p-2 rounded border bg-slate-50 border-slate-200"
                    >
                      <span
                        className="w-3 h-3 rounded inline-block shrink-0"
                        style={{ backgroundColor: getJobColor(job.id, fullFileIds) }}
                      />
                      <span className="font-semibold">#{job.seq}</span>
                      <span>{job.name}</span>
                      <span className="text-slate-500">[{job.kind}]</span>
                      {job.category && <span className="text-slate-400">({job.category})</span>}
                      {job.operator && (
                        <span className="text-slate-600 font-medium">({job.operator})</span>
                      )}
                      {hasTimeStudy && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                            isLinked
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {isLinked ? 'Linked' : 'Unlinked'}
                        </span>
                      )}
                      {isEligible && (
                        <div className="flex items-center gap-1.5 ml-2">
                          <select
                            aria-label={`Select M4 step for job ${job.name}`}
                            className="border rounded px-2 py-0.5 text-xs bg-white text-slate-800 disabled:opacity-50"
                            disabled={isLocked}
                            value={currentSelection}
                            onChange={e => {
                              const val = e.target.value;
                              setSelectedM4StepId(prev => ({ ...prev, [job.id]: val }));
                              setPairingError(null);
                            }}
                          >
                            <option value="">-- Select M4 Step --</option>
                            {m4Steps.map((s, sIdx) => (
                              <option key={s.id} value={s.id}>
                                #{s.no !== undefined ? s.no : sIdx + 1} {s.description} ({s.operator || 'Operator'})
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={isLocked || !currentSelection}
                            onClick={() => {
                              if (!currentSelection) return;
                              const res = confirmYamazumiLink({
                                fileId: activeFile.id,
                                rowId: job.id,
                                stepId: currentSelection,
                                expectedUpdatedAt: activeFile.updatedAt
                              });
                              if (!res.ok) {
                                setPairingError(res.error || 'Failed to link job');
                              } else {
                                setPairingError(null);
                              }
                            }}
                            className="px-2 py-0.5 bg-blue-600 text-white rounded text-xs hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed font-medium"
                          >
                            Confirm
                          </button>
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
