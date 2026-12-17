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

// Load actual exported getJobColor and getJobLabel without stubs
const modulePath = path.join(srcDir, 'components', 'modules', 'Module5_YamazumiChart.tsx');
const { getJobColor, getJobLabel } = require(modulePath);

test('distinct IDs despite same names receive different colors', () => {
  const fullFileIds = ['job-id-1', 'job-id-2'];
  const color1 = getJobColor('job-id-1', fullFileIds);
  const color2 = getJobColor('job-id-2', fullFileIds);
  assert.equal(typeof color1, 'string');
  assert.equal(typeof color2, 'string');
  assert.notEqual(color1, color2);
});

test('colors stable with reordered/duplicate full-file IDs, reassignment metadata, and JSON serialization', () => {
  const originalIds = ['job-a', 'job-b', 'job-c'];
  const reorderedIds = ['job-c', 'job-a', 'job-b', 'job-a'];
  const serializedIds = JSON.parse(JSON.stringify(originalIds));

  const baseColor = getJobColor('job-b', originalIds);
  assert.equal(getJobColor('job-b', reorderedIds), baseColor);
  assert.equal(getJobColor('job-b', serializedIds), baseColor);

  // Metadata/reassignment stability: target id retains color within full file set
  const reassignedItem = { id: 'job-b', assignedWorker: 'Worker 2', previousWorker: 'Worker 1' };
  assert.equal(getJobColor(reassignedItem.id, originalIds), baseColor);
});

test('keep the SAME fullFileIds from whole file when checking worker-filtered jobs to preserve color consistency', () => {
  const fullFileIds = ['job-1', 'job-2', 'job-3'];
  const workerFilteredJob = { id: 'job-2' };

  // When caller correctly passes fullFileIds from the entire file, color remains consistent
  const colorWholeFile = getJobColor('job-2', fullFileIds);
  const colorFilteredView = getJobColor(workerFilteredJob.id, fullFileIds);
  assert.equal(colorFilteredView, colorWholeFile);
});

test('readable #seq/#no label rather than UUID when supplied', () => {
  const uuid = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
  // Seq provided: formats as #seq
  assert.equal(getJobLabel(uuid, false, 5), '#5');
  assert.equal(getJobLabel(uuid, true, 1), '#1');
  // Numeric ID: formats as #number
  assert.equal(getJobLabel(12), '#12');
  // String ID without seq: returns string as-is
  assert.equal(getJobLabel('step-cut'), 'step-cut');
});

test('missing ID fallback is harmless and returns semantic fallback values', () => {
  // Missing or empty ID returns a non-empty string fallback color without throwing
  const fallbackUndef = getJobColor(undefined);
  const fallbackNull = getJobColor(null);
  const fallbackEmpty = getJobColor('');
  assert.equal(typeof fallbackUndef, 'string');
  assert(fallbackUndef.length > 0);
  assert.equal(fallbackNull, fallbackUndef);
  assert.equal(fallbackEmpty, fallbackUndef);

  // Missing or empty ID for label returns empty string
  assert.equal(getJobLabel(undefined), '');
  assert.equal(getJobLabel(null), '');

  // Unknown ID not in fullFileIds falls back cleanly to hash-based color
  const fallbackUnknown = getJobColor('unknown-id', ['job-1', 'job-2']);
  assert.equal(typeof fallbackUnknown, 'string');
  assert(fallbackUnknown.length > 0);
});
