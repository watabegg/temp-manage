import { basename } from "node:path";
import fs from "node:fs";
import YAML from "yaml";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import standalone from "ajv/dist/standalone/index.js";
import { _ } from "ajv/dist/compile/codegen/index.js";
const root = new URL("../contracts/schemas/", import.meta.url);
const out = new URL("../workers/climate/src/generated/", import.meta.url);
const files = fs
  .readdirSync(root, { recursive: true })
  .filter((f) => f.endsWith(".json"))
  .sort();
const schemas = Object.fromEntries(
  files.map((f) => [f, JSON.parse(fs.readFileSync(new URL(f, root), "utf8"))]),
);
const name = (s) =>
  s.replace(/(^|[-_.])([a-z])/g, (_, a, b) => b.toUpperCase());
const refType = (r) => {
  const [f, p] = r.split("#");
  return (
    name(basename(f, ".json")) + (p?.startsWith("/$defs/") ? p.slice(7) : "")
  );
};
function type(d) {
  if (d.$ref) return refType(d.$ref);
  if (d.enum) return d.enum.map((v) => JSON.stringify(v)).join(" | ");
  if (d.const !== undefined) return JSON.stringify(d.const);
  if (d.oneOf || d.anyOf)
    return (d.oneOf || d.anyOf)
      .map(type)
      .map((v) => "(" + v + ")")
      .join(" | ");
  if (d.type === "object")
    return (
      "{ " +
      Object.entries(d.properties ?? {})
        .map(
          ([k, v]) =>
            `${JSON.stringify(k)}${d.required?.includes(k) ? "" : "?"}: ${type(v)}`,
        )
        .join("; ") +
      " }"
    );
  if (d.type === "array") return `Array<${type(d.items)}>`;
  if (d.type === "integer" || d.type === "number") return "number";
  return d.type ?? "unknown";
}
let ts =
  "// Generated from contracts/schemas; run pnpm generate. Do not edit.\n";
const refs = {};
for (const [f, d] of Object.entries(schemas)) {
  const prefix = name(basename(f, ".json"));
  if (d.$defs)
    for (const [k, v] of Object.entries(d.$defs)) {
      ts += `export type ${prefix + k} = ${type(v)};\n`;
      refs[prefix + k] = f + "#/$defs/" + k;
    }
  else {
    ts += `export type ${prefix} = ${type(d)};\n`;
    refs[prefix] = f;
  }
}
fs.writeFileSync(new URL("contracts.ts", out), ts);
const ajv = new Ajv2020({
  strict: true,
  strictTypes: false,
  multipleOfPrecision: 9,
  code: { source: true, esm: true, formats: _`formats.fullFormats` },
});
addFormats(ajv);
for (const [f, d] of Object.entries(schemas)) ajv.addSchema(d, f);
const api = YAML.parse(
  fs.readFileSync(
    new URL("../contracts/openapi.yaml", import.meta.url),
    "utf8",
  ),
);
const normalize = (node) =>
  JSON.parse(JSON.stringify(node).replaceAll("./schemas/", ""));
const obj = (properties = {}, required = []) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
function resolve(node) {
  if (!node.$ref || !node.$ref.startsWith("#/")) return node;
  let value = api;
  for (const key of node.$ref.slice(2).split("/")) value = value[key];
  return resolve(value);
}
for (const [url, methods] of Object.entries(api.paths))
  for (const [method, op] of Object.entries(methods)) {
    if (!["get", "post", "put"].includes(method)) continue;
    const headers = {},
      headerRequired = [],
      query = {},
      queryRequired = [],
      params = {},
      paramRequired = [];
    if (url != "/healthz") {
      headers.authorization = {
        type: "string",
        pattern: "^Bearer [A-Za-z0-9._~-]{16,512}$",
        maxLength: 519,
      };
      headerRequired.push("authorization");
    }
    for (const parameter of op.parameters ?? []) {
      const p = resolve(parameter),
        [props, required, key] =
          p.in === "header"
            ? [headers, headerRequired, p.name.toLowerCase()]
            : p.in === "query"
              ? [query, queryRequired, p.name]
              : [params, paramRequired, p.name];
      props[key] = normalize(p.schema);
      if (p.required) required.push(key);
    }
    const props = {
        headers: obj(headers, headerRequired),
        query: obj(query, queryRequired),
        path: obj(params, paramRequired),
      },
      required = ["headers", "query", "path"];
    if (op.requestBody) {
      headers["content-type"] = { type: "string", enum: ["application/json"] };
      headerRequired.push("content-type");
      props.body = normalize(op.requestBody.content["application/json"].schema);
      required.push("body");
    }
    const key = op.operationId + "_request";
    ajv.addSchema(obj(props, required), key);
    refs[key] = key;
    for (const [status, response] of Object.entries(op.responses)) {
      const schema = resolve(response).content?.["application/json"]?.schema;
      if (!schema) continue;
      const key = op.operationId + "_response_" + status;
      ajv.addSchema(normalize(schema), key);
      refs[key] = key;
    }
  }
// Standalone code uses imported format implementations, never eval in workerd.
const jsImports = [];
let js = standalone(ajv, refs).replace(
  '"use strict";',
  'import formats from "ajv-formats/dist/formats.js";\n"use strict";',
);
// ajv-formats exports a namespace in ESM; target fullFormats explicitly.
let importId = 0;
js = js.replace(/require\("([^"]+)"\)\.default/g, (_, path) => {
  const id = "runtime" + importId++;
  // CJS interop differs between Node (vitest) and the workerd bundle: the default
  // import may be the function itself or a { default: fn } wrapper.
  jsImports.push(
    `import ${id}Module from '${path}.js';`,
    `const ${id} = typeof ${id}Module === "function" ? ${id}Module : ${id}Module.default;`,
  );
  return id;
});
fs.writeFileSync(
  new URL("validators.js", out),
  jsImports.join("\n") + "\n" + js,
);
fs.writeFileSync(
  new URL("validators.d.ts", out),
  Object.keys(refs)
    .map((k) =>
      k.includes("_request") || k.includes("_response_")
        ? `export function ${k}(data: unknown): boolean;`
        : `export function ${k}(data: unknown): data is import('./contracts').${k};`,
    )
    .join("\n") + "\n",
);
