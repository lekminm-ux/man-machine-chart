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

// Synthetic localStorage / HTTP environment boundaries ONLY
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
global.window = global;

let mockRoutes = new Map();
let mockDetailHandler = null;

global.fetch = async (url, options) => {
  const urlStr = String(url);
  if (urlStr.startsWith('/api/files?id=')) {
    const id = decodeURIComponent(urlStr.slice('/api/files?id='.length));
    if (mockDetailHandler) {
      return mockDetailHandler(id, urlStr, options);
    }
  }
  if (mockRoutes.has(urlStr)) {
    const res = mockRoutes.get(urlStr);
    if (typeof res === 'function') {
      return res(urlStr, options);
    }
    return {
      ok: res.ok !== undefined ? res.ok : true,
      status: res.status || 200,
      json: async () => res.body,
      text: async () => (typeof res.body === 'string' ? res.body : JSON.stringify(res.body)),
    };
  }
  if (urlStr === '/api/folders') {
    return { ok: true, status: 200, json: async () => [], text: async () => '[]' };
  }
  if (urlStr === '/api/trash') {
    return { ok: true, status: 200, json: async () => ({ entries: [], hiddenFileIds: [], hiddenFolderIds: [] }), text: async () => '{"entries":[],"hiddenFileIds":[],"hiddenFolderIds":[]}' };
  }
  return {
    ok: false,
    status: 404,
    json: async () => ({ error: 'Not found' }),
    text: async () => 'Not found',
  };
};

const storage = require(path.join(srcDir, 'lib', 'storage.ts'));
const { loadDatabaseFromCloud, saveLocalDatabase } = storage;

test('m5-lock-cache: authoritative external lock resolved from detail when list omits lockedAt', async () => {
  localStorageStore = {};
  const fileId = 'file-authoritative-lock-1';
  const updatedAt = '2026-10-17T07:00:00.000Z';
  const externalLock = '2026-10-17T07:05:00.000Z';

  const localFile = {
    id: fileId,
    name: 'Authoritative Lock Doc',
    folderId: null,
    updatedAt,
    lockedAt: null,
    _loaded: true,
    header: { processName: 'Proc 1', partNumber: 'P-100', partName: 'Part A', model: 'M', moldNo: 'MD', cycleTime: 50, issueDate: '2026-10-17', revNo: 'A', preparedBy: 'Eng', approvedBy: 'Lead' },
    steps: [{ id: 's1', stepNo: 1, name: 'Initial Step' }],
    layoutDiagram: { elements: [{ id: 'e1' }], connections: [] },
  };
  saveLocalDatabase({ folders: [], files: [localFile], activeFileId: fileId });

  mockRoutes.set('/api/files', {
    ok: true,
    status: 200,
    body: [{ id: fileId, name: 'Authoritative Lock Doc', folderId: null, updatedAt }],
  });

  mockDetailHandler = (id) => {
    assert.strictEqual(id, fileId);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: fileId,
        name: 'Authoritative Lock Doc',
        folderId: null,
        updatedAt,
        lockedAt: externalLock,
        content: {
          header: localFile.header,
          steps: localFile.steps,
          layoutDiagram: localFile.layoutDiagram,
        },
      }),
      text: async () => '',
    };
  };

  const res = await loadDatabaseFromCloud();
  assert.strictEqual(res.ok, true);
  const hydrated = res.db.files.find((f) => f.id === fileId);
  assert.ok(hydrated);
  assert.strictEqual(hydrated.lockedAt, externalLock);
  assert.strictEqual(hydrated._loaded, true);
  assert.strictEqual(hydrated.steps.length, 1);
  assert.strictEqual(hydrated.header.processName, 'Proc 1');
});

test('m5-lock-cache: authoritative external unlock resolved from detail when list omits lockedAt', async () => {
  localStorageStore = {};
  const fileId = 'file-authoritative-unlock-2';
  const updatedAt = '2026-10-17T07:10:00.000Z';

  const localFile = {
    id: fileId,
    name: 'Authoritative Unlock Doc',
    folderId: null,
    updatedAt,
    lockedAt: '2026-10-17T06:00:00.000Z',
    _loaded: true,
    header: { processName: 'Proc 2', partNumber: 'P-200', partName: 'Part B', model: 'M', moldNo: 'MD', cycleTime: 60, issueDate: '2026-10-17', revNo: 'A', preparedBy: 'Eng', approvedBy: 'Lead' },
    steps: [{ id: 's2', stepNo: 1, name: 'Step Two' }],
    layoutDiagram: { elements: [{ id: 'e2' }], connections: [] },
  };
  saveLocalDatabase({ folders: [], files: [localFile], activeFileId: fileId });

  mockRoutes.set('/api/files', {
    ok: true,
    status: 200,
    body: [{ id: fileId, name: 'Authoritative Unlock Doc', folderId: null, updatedAt }],
  });

  mockDetailHandler = (id) => {
    assert.strictEqual(id, fileId);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        id: fileId,
        name: 'Authoritative Unlock Doc',
        folderId: null,
        updatedAt,
        lockedAt: null,
        content: {
          header: localFile.header,
          steps: localFile.steps,
          layoutDiagram: localFile.layoutDiagram,
        },
      }),
      text: async () => '',
    };
  };

  const res = await loadDatabaseFromCloud();
  assert.strictEqual(res.ok, true);
  const hydrated = res.db.files.find((f) => f.id === fileId);
  assert.ok(hydrated);
  assert.strictEqual(hydrated.lockedAt, null);
  assert.strictEqual(hydrated._loaded, true);
  assert.strictEqual(hydrated.steps.length, 1);
});

test('m5-lock-cache: failclosed on detail fetch failure falls back to unloaded lazy draft shape', async () => {
  localStorageStore = {};
  const fileId = 'file-detail-fail-3';
  const updatedAt = '2026-10-17T07:20:00.000Z';

  const localFile = {
    id: fileId,
    name: 'Detail Fail Doc',
    folderId: null,
    updatedAt,
    lockedAt: null,
    _loaded: true,
    header: { processName: 'Proc 3', partNumber: 'P-300', partName: 'Part C', model: 'M', moldNo: 'MD', cycleTime: 70, issueDate: '2026-10-17', revNo: 'A', preparedBy: 'Eng', approvedBy: 'Lead' },
    steps: [{ id: 's3', stepNo: 1, name: 'Step Three' }],
    layoutDiagram: { elements: [{ id: 'e3' }], connections: [] },
  };
  saveLocalDatabase({ folders: [], files: [localFile], activeFileId: fileId });

  mockRoutes.set('/api/files', {
    ok: true,
    status: 200,
    body: [{ id: fileId, name: 'Detail Fail Doc', folderId: null, updatedAt }],
  });

  mockDetailHandler = () => ({
    ok: false,
    status: 500,
    json: async () => ({ error: 'Internal Server Error' }),
    text: async () => 'Internal Server Error',
  });

  const res = await loadDatabaseFromCloud();
  assert.strictEqual(res.ok, true);
  const hydrated = res.db.files.find((f) => f.id === fileId);
  assert.ok(hydrated);
  assert.strictEqual(hydrated._loaded, false);
  assert.deepStrictEqual(hydrated.steps, []);
});

test('m5-lock-cache: failclosed on detail version or identity mismatch falls back to unloaded lazy draft shape', async () => {
  localStorageStore = {};
  const fileId = 'file-version-mismatch-4';
  const updatedAt = '2026-10-17T07:30:00.000Z';

  const localFile = {
    id: fileId,
    name: 'Version Mismatch Doc',
    folderId: null,
    updatedAt,
    lockedAt: null,
    _loaded: true,
    header: { processName: 'Proc 4', partNumber: 'P-400', partName: 'Part D', model: 'M', moldNo: 'MD', cycleTime: 80, issueDate: '2026-10-17', revNo: 'A', preparedBy: 'Eng', approvedBy: 'Lead' },
    steps: [{ id: 's4', stepNo: 1, name: 'Step Four' }],
    layoutDiagram: { elements: [{ id: 'e4' }], connections: [] },
  };
  saveLocalDatabase({ folders: [], files: [localFile], activeFileId: fileId });

  mockRoutes.set('/api/files', {
    ok: true,
    status: 200,
    body: [{ id: fileId, name: 'Version Mismatch Doc', folderId: null, updatedAt }],
  });

  mockDetailHandler = (id) => ({
    ok: true,
    status: 200,
    json: async () => ({
      id,
      name: 'Version Mismatch Doc',
      folderId: null,
      updatedAt: '2026-10-17T09:99:99.999Z',
      lockedAt: '2026-10-17T09:99:99.999Z',
      content: { header: localFile.header, steps: localFile.steps, layoutDiagram: localFile.layoutDiagram },
    }),
    text: async () => '',
  });

  const res = await loadDatabaseFromCloud();
  assert.strictEqual(res.ok, true);
  const hydrated = res.db.files.find((f) => f.id === fileId);
  assert.ok(hydrated);
  assert.strictEqual(hydrated._loaded, false);
  assert.deepStrictEqual(hydrated.steps, []);
});

test('m5-lock-cache: _unconfirmed draft is never presented as confirmed even if updatedAt matches', async () => {
  localStorageStore = {};
  const fileId = 'file-unconfirmed-5';
  const updatedAt = '2026-10-17T07:40:00.000Z';

  const localFile = {
    id: fileId,
    name: 'Unconfirmed Doc',
    folderId: null,
    updatedAt,
    lockedAt: null,
    _loaded: true,
    _unconfirmed: true,
    header: { processName: 'Proc 5', partNumber: 'P-500', partName: 'Part E', model: 'M', moldNo: 'MD', cycleTime: 90, issueDate: '2026-10-17', revNo: 'A', preparedBy: 'Eng', approvedBy: 'Lead' },
    steps: [{ id: 's5', stepNo: 1, name: 'Step Five' }],
    layoutDiagram: { elements: [{ id: 'e5' }], connections: [] },
  };
  saveLocalDatabase({ folders: [], files: [localFile], activeFileId: fileId });

  mockRoutes.set('/api/files', {
    ok: true,
    status: 200,
    body: [{ id: fileId, name: 'Unconfirmed Doc', folderId: null, updatedAt }],
  });

  const res = await loadDatabaseFromCloud();
  assert.strictEqual(res.ok, true);
  const hydrated = res.db.files.find((f) => f.id === fileId);
  assert.ok(hydrated);
  assert.strictEqual(hydrated._loaded, false);
});
