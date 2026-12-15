import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import YAML from 'yaml';

const root = fileURLToPath(new URL('.', import.meta.url));
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const lint = spawnSync(process.execPath,
  [path.join(root, 'node_modules/@redocly/cli/bin/cli.js'), 'lint', 'openapi.yaml', '--config', 'redocly.yaml'],
  { cwd: root, stdio: 'inherit', env: { ...process.env, REDOCLY_TELEMETRY: 'off' } });
if (lint.error) throw lint.error;
if (lint.status !== 0) process.exit(lint.status ?? 1);

const api = YAML.parse(fs.readFileSync(path.join(root, 'openapi.yaml'), 'utf8'));
// 条件分岐のproperties/requiredは親のtypeを継承するためstrictTypesだけ無効化する。
const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, multipleOfPrecision: 9 });
addFormats(ajv);
const schemaFiles = fs.readdirSync(path.join(root, 'schemas'), { recursive: true }).filter((f) => f.endsWith('.json')).sort();

// 上限や未知キー禁止の抜けをfixtureの値に依存せず検出する。
function audit(schema, location) {
  if (!schema || typeof schema !== 'object') return;
  if (schema.type === 'object') assert.equal(schema.additionalProperties, false, `${location}: unknown keys`);
  if (schema.type === 'array') assert.ok(Number.isInteger(schema.maxItems), `${location}: maxItems`);
  if (schema.type === 'string' && !schema.enum) assert.ok(Number.isInteger(schema.maxLength), `${location}: maxLength`);
  if (['number', 'integer'].includes(schema.type)) {
    assert.ok(Number.isFinite(schema.minimum ?? schema.exclusiveMinimum) && Number.isFinite(schema.maximum ?? schema.exclusiveMaximum), `${location}: numeric range`);
  }
  for (const key of ['properties', '$defs']) {
    for (const [name, child] of Object.entries(schema[key] ?? {})) audit(child, `${location}/${key}/${name}`);
  }
  for (const key of ['items', 'additionalProperties']) if (typeof schema[key] === 'object') audit(schema[key], `${location}/${key}`);
  for (const key of ['oneOf', 'anyOf', 'allOf']) {
    for (const [i, child] of (schema[key] ?? []).entries()) audit(child, `${location}/${key}/${i}`);
  }
  // if/then/elseは既存プロパティへの追加制約。型・上限の重複定義は要求しない。
}
for (const file of schemaFiles) {
  const schema = readJson(`schemas/${file}`);
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  audit(schema, file);
  ajv.addSchema(schema, pathToFileURL(path.join(root, 'schemas', file)).href);
}
for (const file of schemaFiles) {
  const uri = pathToFileURL(path.join(root, 'schemas', file)).href;
  ajv.getSchema(uri);
  for (const name of Object.keys(readJson(`schemas/${file}`).$defs ?? {})) ajv.getSchema(`${uri}#/$defs/${name}`);
}

const operations = new Map();
for (const [url, methods] of Object.entries(api.paths)) {
  for (const [method, operation] of Object.entries(methods)) {
    if (!['get', 'post', 'put'].includes(method)) continue;
    assert.ok(!operations.has(operation.operationId), `duplicate operationId ${operation.operationId}`);
    if (url !== '/healthz') {
      assert.ok(operation.responses['401'], `${url}: 401 required`);
      assert.deepEqual(operation.security ?? api.security, [{ BearerAuth: [] }]);
    }
    operations.set(operation.operationId, { url, method, operation });
  }
}
assert.equal(operations.size, 17, '§11と通知表示報告・最適化指標');
assert.deepEqual([...operations.values()].map(({ url, method }) => `${method.toUpperCase()} ${url}`).sort(), [
  'GET /healthz', 'GET /v1/status', 'GET /v1/optimizer', 'GET /v1/series', 'GET /v1/events',
  'GET /v1/settings', 'PUT /v1/settings', 'POST /v1/device/register',
  'POST /v1/presence/sync', 'POST /v1/control/session', 'POST /v1/commands',
  'GET /v1/commands/{commandId}', 'POST /v1/evaluate', 'POST /v1/notifications/test',
  'POST /v1/notifications/receipt', 'POST /v1/feedback', 'GET /v1/export',
].sort());
let compileId = 0;
const cache = new Map();
function validate(schema, value) {
  const key = JSON.stringify(schema);
  if (!cache.has(key)) {
    cache.set(key, ajv.compile({ $id: pathToFileURL(path.join(root, `_validation_${compileId++}.json`)).href, ...schema }));
  }
  const fn = cache.get(key);
  const valid = fn(value);
  return { valid, errors: fn.errors };
}
function resolve(node) {
  if (!node.$ref) return node;
  const [file, pointer] = node.$ref.split('#');
  let value = file ? readJson(file) : api;
  for (const key of (pointer ?? '').split('/').slice(1)) value = value[key.replaceAll('~1', '/').replaceAll('~0', '~')];
  return resolve(value);
}
function object(properties = {}, required = []) {
  return { type: 'object', additionalProperties: false, properties, required };
}
function requestSchema(operation, url) {
  const headerProps = {};
  const headerRequired = [];
  if (url !== '/healthz') {
    headerProps.authorization = { type: 'string', pattern: '^Bearer [A-Za-z0-9._~-]{16,512}$', maxLength: 519 };
    headerRequired.push('authorization');
  }
  const queryProps = {}, queryRequired = [], pathProps = {}, pathRequired = [];
  for (const param of operation.parameters ?? []) {
    const [props, required, name] = param.in === 'header'
      ? [headerProps, headerRequired, param.name.toLowerCase()]
      : param.in === 'query' ? [queryProps, queryRequired, param.name] : [pathProps, pathRequired, param.name];
    props[name] = param.schema;
    if (param.required) required.push(name);
  }
  const props = { headers: object(headerProps, headerRequired), path: object(pathProps, pathRequired), query: object(queryProps, queryRequired) };
  const required = ['headers', 'path', 'query'];
  if (operation.requestBody) {
    headerProps['content-type'] = { type: 'string', enum: ['application/json'] };
    headerRequired.push('content-type');
    props.body = operation.requestBody.content['application/json'].schema;
    required.push('body');
  }
  return object(props, required);
}
// JSON Schema外の、現在状態に依存しない入力条件だけ検証する。
function requestInvariants(id, request) {
  const q = request.query;
  if (id === 'getSeries' || id === 'exportData') {
    const duration = Date.parse(q.to) - Date.parse(q.from);
    if (!(duration > 0 && duration <= (id === 'getSeries' ? 7 : 90) * 86400000)) return false;
    if (id === 'getSeries') {
      const step = { '1m': 60000, '15m': 900000, '1h': 3600000 }[q.resolution];
      if (Date.parse(q.from) % step || Date.parse(q.to) % step || duration / step > 1000) return false;
    }
  }
  if (id === 'updateSettings') {
    const settings = request.body.settings;
    for (const season of ['heat', 'cool']) for (const period of ['day', 'sleep']) {
      const band = settings.comfortBands[season][period];
      if (band.minC >= band.maxC) return false;
    }
    if (settings.sleep.start === settings.sleep.end) return false;
  }
  if (id === 'syncPresence') {
    const { installEpoch, snapshot, history } = request.body;
    const observations = [...history, ...(snapshot.observation ? [snapshot.observation] : [])];
    if (observations.some((event) => event.installEpoch !== installEpoch)) return false;
    if (snapshot.pendingHistoryCount < history.length) return false;
  }
  return true;
}

// RFC4180のfixtureを再読込し、dataJsonにも同じDTO schemaを適用する。
function csvValid(text) {
  try {
    const rows = [];
    let row = [], field = '', quoted = false, closed = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') { quoted = false; closed = true; }
        else field += c;
      } else if (c === ',' || c === '\r' || c === '\n') {
        row.push(field); field = ''; closed = false;
        if (c !== ',') {
          if (c === '\r') { assert.equal(text[++i], '\n'); }
          rows.push(row); row = [];
        }
      } else if (c === '"') {
        assert.equal(field, ''); assert.equal(closed, false); quoted = true;
      } else { assert.equal(closed, false); field += c; }
    }
    assert.equal(quoted, false);
    if (field || row.length || closed) rows.push([...row, field]);
    assert.deepEqual(rows.shift(), ['schemaVersion', 'type', 'at', 'dataJson']);
    assert.ok(rows.length <= 1009); // 1000 records + settings + 最大8モデル
    let settingsCount = 0, modelCount = 0, recordCount = 0;
    for (const [version, type, at, json, ...extra] of rows) {
      assert.equal(extra.length, 0); assert.equal(version, '1');
      assert.ok(validate({ $ref: './schemas/common.json#/$defs/Timestamp' }, at).valid);
      const data = JSON.parse(json);
      if (type === 'settings') {
        settingsCount++;
        assert.ok(validate({ $ref: './schemas/settings.json#/$defs/Response' }, data).valid);
      } else if (type === 'prediction_model') {
        modelCount++;
        assert.ok(validate({ $ref: './schemas/prediction-model.json' }, data).valid);
      } else {
        recordCount++;
        assert.ok(validate({ $ref: './schemas/export.json#/$defs/Record' }, { type, data }).valid);
      }
    }
    return settingsCount === 1 && modelCount <= 8 && recordCount <= 1000;
  } catch { return false; }
}

const coverage = new Map([...operations.keys()].map((id) => [id, { success: 0, abnormal: 0 }]));
let count = 0, rejectedRequests = 0, rejectedResponses = 0;
for (const name of fs.readdirSync(path.join(root, 'fixtures'), { recursive: true }).filter((f) => f.endsWith('.json')).sort()) {
  const f = readJson(`fixtures/${name}`);
  const entry = operations.get(f.operationId);
  assert.ok(entry, `${name}: unknown operation`);
  const request = structuredClone(f.request);
  request.headers = Object.fromEntries(Object.entries(request.headers).map(([key, value]) => [key.toLowerCase(), value]));
  const req = validate(requestSchema(entry.operation, entry.url), request);
  const requestValid = req.valid && requestInvariants(f.operationId, request);
  assert.equal(requestValid, f.requestValid, `${name}: request ${JSON.stringify(req.errors)}`);
  assert.ok(Buffer.byteLength(JSON.stringify(request.body ?? {})) <= 128 * 1024, `${name}: body limit`);
  const responseDef = resolve(entry.operation.responses[String(f.response.status)] ?? {});
  assert.ok(responseDef.content?.[f.response.mediaType], `${name}: undocumented response`);
  const res = validate(responseDef.content[f.response.mediaType].schema, f.response.body);
  if (res.valid && f.response.mediaType === 'text/csv') res.valid = csvValid(f.response.body);
  assert.equal(res.valid, f.responseValid, `${name}: response ${JSON.stringify(res.errors)}`);
  for (const [header, value] of Object.entries(f.response.headers)) {
    const headerDef = Object.entries(responseDef.headers ?? {}).find(([key]) => key.toLowerCase() === header.toLowerCase())?.[1];
    assert.ok(headerDef, `${name}: undocumented header ${header}`);
    assert.ok(validate(headerDef.schema, value).valid, `${name}: invalid response header ${header}`);
  }
  if (f.response.status >= 400 && f.responseValid) {
    const codes = { 400: ['invalid_request'], 401: ['unauthorized'], 404: ['not_found'],
      409: ['version_conflict', 'epoch_mismatch', 'idempotency_conflict', 'command_busy', 'intent_expired', 'presence_required', 'automation_not_allowed', 'push_not_registered'],
      429: ['rate_limited'], 503: ['dependency_unavailable'] };
    assert.ok(codes[f.response.status]?.includes(f.response.body.code), `${name}: error code/status mismatch`);
  }
  const row = coverage.get(f.operationId);
  if (f.response.status < 400 && f.requestValid && f.responseValid) row.success++;
  else row.abnormal++;
  if (!f.requestValid) rejectedRequests++;
  if (!f.responseValid) rejectedResponses++;
  count++;
}
for (const [id, row] of coverage) assert.ok(row.success && row.abnormal, `${id}: normal/abnormal fixture required`);
console.log(`PASS: ${schemaFiles.length} schema files; ${operations.size} operations; ${count} fixtures (${rejectedRequests} rejected requests, ${rejectedResponses} rejected responses).`);
console.log('Runtime state, intent expiry/idempotency, IR effects and Android integration require implementation tests.');
