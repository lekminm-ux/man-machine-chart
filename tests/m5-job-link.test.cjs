const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');

// Repository-relative portable TypeScript/TSX CommonJS loader
const projectRoot = path.resolve(__dirname, '..');
const srcDir = path.join(projectRoot, 'src');

const origResolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith('@/')) {
    request = path.join(srcDir, request.slice(2));
  }
  return origResolveFilename.call(this, request, parent, isMain, options);
};

function compileTs(module, filename) {
  const content = fs.readFileSync(filename, 'utf8');
  const { outputText } = ts.transpileModule(content, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
      moduleResolution: ts.ModuleResolutionKind.Node10,
    },
    fileName: filename,
  });
  module._compile(outputText, filename);
}

require.extensions['.ts'] = compileTs;
require.extensions['.tsx'] = compileTs;

// Dummy localStorage/HTTP environment boundaries ONLY
let localStorageStore = {};
global.localStorage = {
  getItem: (key) => (key in localStorageStore ? localStorageStore[key] : null),
  setItem: (key, val) => {
    localStorageStore[key] = String(val);
  },
  removeItem: (key) => {
    delete localStorageStore[key];
  },
  clear: () => {
    localStorageStore = {};
  },
};
if (typeof global.window === 'undefined') {
  global.window = global;
}

const { useChartStore } = require(path.join(srcDir, 'store', 'useChartStore.ts'));

function makeSampleFile(overrides = {}) {
  const updatedAt = overrides.updatedAt || '2026-10-17T00:00:00.000Z';
  return {
    id: overrides.id || 'file-1',
    name: 'Sample File',
    updatedAt,
    header: {
      cycleTime: 50,
      targetOutput: 100,
      ...overrides.header,
    },
    timeMeasurement: overrides.timeMeasurement || {
      taktTime: 60,
    },
    steps: overrides.steps || [
      {
        id: 'step-1',
        no: 1,
        description: 'Step 1 Display',
        operator: 'Worker A',
        manualTime: 25,
        machineTime: 0,
        walkingTime: 0,
        idleTime: 0,
        startTime: 0,
      },
      {
        id: 'step-2',
        no: 2,
        description: 'Step 2 Display',
        operator: 'Worker B',
        manualTime: 25,
        machineTime: 0,
        walkingTime: 0,
        idleTime: 0,
        startTime: 25,
      },
    ],
    timeStudy: overrides.timeStudy || {
      readingCount: 5,
      rows: [
        {
          id: 'row-1',
          seq: 1,
          jobElement: 'Element 1 (Different Name)',
          operator: 'Worker A',
          kind: 'man',
          readings: [25, 25, 25, 25, 25],
          ...overrides.row1,
        },
        {
          id: 'row-2',
          seq: 2,
          jobElement: 'Element 2',
          operator: 'Worker B',
          kind: 'man',
          readings: [25, 25, 25, 25, 25],
          ...overrides.row2,
        },
      ],
    },
    ...overrides.fileProps,
  };
}

test('confirmYamazumiLink - explicit metadata-only confirm with differing names', () => {
  const initialFile = makeSampleFile();
  useChartStore.setState({
    files: [initialFile],
    activeFileId: initialFile.id,
  });

  const res = useChartStore.getState().confirmYamazumiLink({
    fileId: 'file-1',
    rowId: 'row-1',
    stepId: 'step-1',
    expectedUpdatedAt: initialFile.updatedAt,
  });
  assert.strictEqual(res.ok, true);

  const rawFile = useChartStore.getState().files.find(f => f.id === 'file-1');
  assert.ok(rawFile);
  assert.deepStrictEqual(rawFile.timeStudy.rows[0].m4Link, {
    v: 1,
    fileId: 'file-1',
    rowId: 'row-1',
    stepId: 'step-1',
    via: 'confirmed',
  });
  assert.notStrictEqual(rawFile.updatedAt, initialFile.updatedAt);
});

test('moveYamazumiJob - one atomic subscription transition and moves BOTH operators', () => {
  const initialFile = makeSampleFile({
    row1: {
      m4Link: {
        v: 1,
        fileId: 'file-1',
        rowId: 'row-1',
        stepId: 'step-1',
        via: 'confirmed',
      },
    },
  });
  const otherFile = makeSampleFile({ id: 'file-2', name: 'Other File' });
  useChartStore.setState({
    files: [initialFile, otherFile],
    activeFileId: initialFile.id,
  });

  let transitions = 0;
  const unsubscribe = useChartStore.subscribe(() => {
    transitions++;
  });

  const res = useChartStore.getState().moveYamazumiJob({
    fileId: 'file-1',
    rowId: 'row-1',
    targetOperator: 'Worker B',
    expectedUpdatedAt: initialFile.updatedAt,
  });
  unsubscribe();

  assert.strictEqual(res.ok, true);
  assert.strictEqual(transitions, 1);

  const updatedFile = useChartStore.getState().files.find(f => f.id === 'file-1');
  const preservedOther = useChartStore.getState().files.find(f => f.id === 'file-2');

  assert.strictEqual(updatedFile.timeStudy.rows[0].operator, 'Worker B');
  assert.strictEqual(updatedFile.steps[0].operator, 'Worker B');
  assert.deepStrictEqual(updatedFile.timeStudy.rows[0].readings, [25, 25, 25, 25, 25]);
  assert.strictEqual(updatedFile.timeMeasurement.taktTime, 60);
  assert.deepStrictEqual(preservedOther, otherFile);
});

test('refusals - stale, machine, locked retain entire records unchanged', () => {
  const validLinkedRow = {
    m4Link: {
      v: 1,
      fileId: 'file-1',
      rowId: 'row-1',
      stepId: 'step-1',
      via: 'confirmed',
    },
  };
  const baseFile = makeSampleFile({ row1: validLinkedRow });
  useChartStore.setState({
    files: [baseFile],
    activeFileId: baseFile.id,
  });

  // Stale update refusal
  const staleRes = useChartStore.getState().moveYamazumiJob({
    fileId: 'file-1',
    rowId: 'row-1',
    targetOperator: 'Worker B',
    expectedUpdatedAt: 'stale-stamp',
  });
  assert.strictEqual(staleRes.ok, false);
  assert.strictEqual(staleRes.error, 'Stale update: expectedUpdatedAt mismatch');
  assert.deepStrictEqual(useChartStore.getState().files, [baseFile]);

  // Machine target refusal
  const machineRes = useChartStore.getState().moveYamazumiJob({
    fileId: 'file-1',
    rowId: 'row-1',
    targetOperator: 'machine',
    expectedUpdatedAt: baseFile.updatedAt,
  });
  assert.strictEqual(machineRes.ok, false);
  assert.strictEqual(machineRes.error, 'Target operator is not an eligible worker');
  assert.deepStrictEqual(useChartStore.getState().files, [baseFile]);

  // Locked revision refusal
  const lockedFile = { ...baseFile, lockedAt: '2026-10-17T01:00:00.000Z' };
  useChartStore.setState({
    files: [lockedFile],
    activeFileId: baseFile.id,
  });
  const lockedRes = useChartStore.getState().moveYamazumiJob({
    fileId: 'file-1',
    rowId: 'row-1',
    targetOperator: 'Worker B',
    expectedUpdatedAt: baseFile.updatedAt,
  });
  assert.strictEqual(lockedRes.ok, false);
  assert.strictEqual(lockedRes.error, 'File revision is locked');
  assert.deepStrictEqual(useChartStore.getState().files, [lockedFile]);
});

test('repair-one-side-already-target', () => {
  const repairedFile = makeSampleFile({
    steps: [
      {
        id: 'step-1',
        no: 1,
        description: 'Step 1',
        operator: 'Worker B',
        manualTime: 25,
        machineTime: 0,
        walkingTime: 0,
        idleTime: 0,
        startTime: 0,
      },
      {
        id: 'step-2',
        no: 2,
        description: 'Step 2',
        operator: 'Worker B',
        manualTime: 25,
        machineTime: 0,
        walkingTime: 0,
        idleTime: 0,
        startTime: 0,
      },
    ],
    row1: {
      operator: 'Worker A',
      m4Link: {
        v: 1,
        fileId: 'file-1',
        rowId: 'row-1',
        stepId: 'step-1',
        via: 'confirmed',
      },
    },
  });
  useChartStore.setState({
    files: [repairedFile],
    activeFileId: repairedFile.id,
  });

  const repairRes = useChartStore.getState().moveYamazumiJob({
    fileId: 'file-1',
    rowId: 'row-1',
    targetOperator: 'Worker B',
    expectedUpdatedAt: repairedFile.updatedAt,
  });
  assert.strictEqual(repairRes.ok, true);
  const current = useChartStore.getState().files.find(f => f.id === 'file-1');
  assert.strictEqual(current.timeStudy.rows[0].operator, 'Worker B');
  assert.strictEqual(current.steps[0].operator, 'Worker B');
});

function makeLinkedFile() {
  const file = makeSampleFile();
  for (const [index, row] of file.timeStudy.rows.entries()) {
    row.m4Link = { v: 1, fileId: file.id, rowId: row.id, stepId: file.steps[index].id, via: 'confirmed' };
  }
  return file;
}

test('M5 insertion moves linked work across Workers after the selected job', () => {
  const file = makeLinkedFile();
  const source = { ...file.timeStudy.rows[0] };
  const before = structuredClone(file);
  useChartStore.setState({ files: [file], activeFileId: file.id });
  const action = {
    fileId: file.id, rowId: source.id, targetOperator: 'Worker B', expectedUpdatedAt: file.updatedAt,
    insertion: { position: 'after', anchorRowId: file.timeStudy.rows[1].id },
  };
  let transitions = 0;
  const unsubscribe = useChartStore.subscribe(() => transitions++);
  try {
    assert.deepStrictEqual(useChartStore.getState().moveYamazumiJob(action), { ok: true });
    const current = useChartStore.getState().files[0];
    assert.deepStrictEqual(current.timeStudy.rows.map(row => [row.id, row.seq, row.operator]),
      [['row-2', 1, 'Worker B'], ['row-1', 2, 'Worker B']]);
    assert.deepStrictEqual(current.steps.map(step => [step.id, step.no, step.operator, step.startTime]),
      [['step-2', 1, 'Worker B', 25], ['step-1', 2, 'Worker B', 0]]);
    assert.deepStrictEqual(current.timeStudy.rows[1].m4Link, source.m4Link);
    assert.deepStrictEqual(current.timeStudy.rows[1].readings, source.readings);
    assert.deepStrictEqual(current.timeMeasurement, before.timeMeasurement);
    assert.deepStrictEqual(file, before);
    assert.strictEqual(useChartStore.getState().moveYamazumiJob(action).ok, false);
    assert.strictEqual(transitions, 1);
  } finally {
    unsubscribe();
  }
});

test('M5 aligns M4 when M1 is already at the chosen position', () => {
  const file = makeLinkedFile();
  file.timeStudy.rows[1].operator = file.steps[1].operator = 'Worker A';
  file.steps[1].startTime = 0;
  file.steps.reverse();
  useChartStore.setState({ files: [file], activeFileId: file.id, syncStatus: 'idle' });
  const result = useChartStore.getState().moveYamazumiJob({
    fileId: file.id, rowId: 'row-1', targetOperator: 'Worker A', expectedUpdatedAt: file.updatedAt,
    insertion: { position: 'before', anchorRowId: 'row-2' },
  });
  assert.deepStrictEqual(result, { ok: true });
  const current = useChartStore.getState().files[0];
  assert.deepStrictEqual(current.timeStudy.rows.map(row => row.id), ['row-1', 'row-2']);
  assert.deepStrictEqual(current.steps.map(step => step.id), ['step-1', 'step-2']);
});

test('M5 empty Worker head appends both linked jobs', () => {
  const file = makeLinkedFile();
  useChartStore.setState({ files: [file], activeFileId: file.id, syncStatus: 'idle' });
  const result = useChartStore.getState().moveYamazumiJob({
    fileId: file.id, rowId: 'row-1', targetOperator: 'Worker C', expectedUpdatedAt: file.updatedAt,
    insertion: { position: 'head' },
  });
  assert.deepStrictEqual(result, { ok: true });
  const current = useChartStore.getState().files[0];
  assert.deepStrictEqual(current.timeStudy.rows.map(row => row.id), ['row-2', 'row-1']);
  assert.deepStrictEqual(current.steps.map(step => step.id), ['step-2', 'step-1']);
});

test('M5 preserves unrelated Worker mismatches while moving an independently linked pair', () => {
  const file = makeLinkedFile();
  const third = { ...file.timeStudy.rows[0], id: 'row-3', seq: 3, operator: 'Worker C' };
  third.m4Link = { ...third.m4Link, rowId: third.id, stepId: 'step-3' };
  const thirdStep = { ...file.steps[0], id: 'step-3', no: 3, operator: 'Worker D' };
  file.timeStudy.rows.push(third);
  file.steps.push(thirdStep);
  useChartStore.setState({ files: [file], activeFileId: file.id, syncStatus: 'idle' });
  const result = useChartStore.getState().moveYamazumiJob({
    fileId: file.id, rowId: 'row-1', targetOperator: 'Worker B', expectedUpdatedAt: file.updatedAt,
    insertion: { position: 'after', anchorRowId: 'row-2' },
  });
  assert.deepStrictEqual(result, { ok: true });
  const current = useChartStore.getState().files[0];
  assert.deepStrictEqual(current.timeStudy.rows[2], third);
  assert.deepStrictEqual(current.steps[2], thirdStep);
});

test('M5 refuses to insert when the move creates a conflict with a pinned machine start', () => {
  const file = makeLinkedFile();
  const [source, anchor] = file.steps;
  anchor.manualTime = 10;
  anchor.startTime = 0;
  file.steps = [anchor, {
    id: 'machine', operator: 'Auto M/C', no: 2, startTime: 12, machineTime: 20,
    manualTime: 0, walkingTime: 0, idleTime: 0,
  }, source];
  useChartStore.setState({ files: [file], activeFileId: file.id, syncStatus: 'idle' });
  const result = useChartStore.getState().moveYamazumiJob({
    fileId: file.id, rowId: 'row-1', targetOperator: 'Worker B', expectedUpdatedAt: file.updatedAt,
    insertion: { position: 'before', anchorRowId: 'row-2' },
  });
  assert.deepStrictEqual(result, { ok: false, error: 'Pinned start conflicts with actor chain' });
  assert.strictEqual(useChartStore.getState().files[0], file);
});

test('M5 refuses malformed insertion and blocks positional changes during Save', () => {
  const file = makeLinkedFile();
  useChartStore.setState({ files: [file], activeFileId: file.id, syncStatus: 'idle' });
  const action = { fileId: file.id, rowId: 'row-1', targetOperator: 'Worker B', expectedUpdatedAt: file.updatedAt };
  for (const insertion of [null, false, 0, '']) {
    assert.strictEqual(useChartStore.getState().moveYamazumiJob({ ...action, insertion }).ok, false);
  }
  useChartStore.setState({ syncStatus: 'syncing' });
  try {
    assert.strictEqual(useChartStore.getState().moveYamazumiJob({
      ...action, insertion: { position: 'after', anchorRowId: 'row-2' },
    }).ok, false);
    assert.strictEqual(useChartStore.getState().files[0], file);
  } finally {
    useChartStore.setState({ syncStatus: 'idle' });
  }
});

test('Deleting or replacing M4 steps clears affected links so rows can be paired again', () => {
  const file = makeLinkedFile();
  useChartStore.setState({ files: [file], activeFileId: file.id, syncStatus: 'idle' });
  useChartStore.getState().deleteStep('step-1');
  const afterDelete = useChartStore.getState().files[0];
  assert.deepStrictEqual(afterDelete.timeStudy.rows.map(row => row.m4Link?.stepId), [undefined, 'step-2']);
  useChartStore.getState().pushTimeStudyToSteps();
  const afterPush = useChartStore.getState().files[0];
  assert.deepStrictEqual(afterPush.timeStudy.rows.map(row => row.m4Link), [undefined, undefined]);
  assert.deepStrictEqual(file.timeStudy.rows.map(row => row.m4Link.stepId), ['step-1', 'step-2']);
});
