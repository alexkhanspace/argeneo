/**
 * Conversion JSON Schema → schéma « OpenAPI » de Gemini (`generationConfig.responseSchema`).
 *
 * Le client REST essaie d'abord `responseJsonSchema` (JSON Schema standard). Si l'API le
 * refuse, il se replie sur `responseSchema`, qui n'accepte qu'un sous-ensemble d'OpenAPI 3 :
 *   - types en MAJUSCULES (STRING, NUMBER, INTEGER, BOOLEAN, ARRAY, OBJECT) ;
 *   - `nullable: true` au lieu de `type: ['x', 'null']` ;
 *   - `enum` uniquement pour les chaînes ; `format` limité (enum/date-time, int32/int64, float/double) ;
 *   - pas de `$ref`, `additionalProperties`, `oneOf`, `allOf`, `const`, `$schema`…
 *
 * La conversion est défensive : les références locales (`#/$defs/…`, `#/definitions/…`)
 * sont résolues, `oneOf` devient `anyOf`, `allOf` est fusionné, et les contraintes perdues
 * (format date, énumérations numériques, `const`) sont reportées dans la description pour
 * guider le modèle. La validation finale reste faite côté serveur (`opts.validate`).
 */
import type { JsonSchema } from './index';

export type GeminiSchemaType = 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'ARRAY' | 'OBJECT';

export interface GeminiSchema {
  type?: GeminiSchemaType;
  format?: string;
  title?: string;
  description?: string;
  nullable?: boolean;
  enum?: string[];
  items?: GeminiSchema;
  minItems?: number;
  maxItems?: number;
  properties?: Record<string, GeminiSchema>;
  required?: string[];
  propertyOrdering?: string[];
  minProperties?: number;
  maxProperties?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  minimum?: number;
  maximum?: number;
  anyOf?: GeminiSchema[];
}

const TYPE_MAP: Record<string, GeminiSchemaType> = {
  string: 'STRING',
  number: 'NUMBER',
  integer: 'INTEGER',
  boolean: 'BOOLEAN',
  array: 'ARRAY',
  object: 'OBJECT',
};

/** Formats acceptés par Gemini selon le type (les autres sont retirés). */
const ALLOWED_FORMATS: Partial<Record<GeminiSchemaType, string[]>> = {
  STRING: ['enum', 'date-time'],
  NUMBER: ['float', 'double'],
  INTEGER: ['int32', 'int64'],
};

/** Indications ajoutées à la description quand un format JSON Schema n'est pas transmissible. */
const FORMAT_HINTS: Record<string, string> = {
  date: 'date au format AAAA-MM-JJ',
  time: 'heure au format HH:MM',
  email: 'adresse e-mail',
  uri: 'URL',
  uuid: 'identifiant UUID',
};

const MAX_DEPTH = 24;

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function appendDescription(target: GeminiSchema, hint: string): void {
  if (!hint) return;
  if (!target.description) target.description = hint;
  else if (!target.description.includes(hint)) target.description = `${target.description} (${hint})`;
}

function formatLiteral(v: unknown): string {
  return typeof v === 'string' ? `« ${v} »` : JSON.stringify(v);
}

interface Ctx {
  root: Obj;
  /** Références en cours de résolution (détection des cycles). */
  resolving: string[];
}

function resolveRef(ref: string, ctx: Ctx): Obj | null {
  if (!ref.startsWith('#/')) return null;
  const path = ref
    .slice(2)
    .split('/')
    .map((seg) => decodeURIComponent(seg.replace(/~1/g, '/').replace(/~0/g, '~')));
  let node: unknown = ctx.root;
  for (const seg of path) {
    if (!isObj(node)) return null;
    node = node[seg];
  }
  return isObj(node) ? node : null;
}

/** Fusion simple d'un `allOf` (propriétés, requis, et premières valeurs scalaires). */
function mergeAllOf(base: Obj, parts: unknown[], ctx: Ctx): Obj {
  const merged: Obj = { ...base };
  delete merged.allOf;
  const properties: Obj = isObj(merged.properties) ? { ...merged.properties } : {};
  const required = new Set<string>(Array.isArray(merged.required) ? (merged.required as unknown[]).filter((r): r is string => typeof r === 'string') : []);
  for (const raw of parts) {
    let part = isObj(raw) ? raw : null;
    if (part && typeof part.$ref === 'string') part = resolveRef(part.$ref, ctx);
    if (!part) continue;
    if (isObj(part.properties)) Object.assign(properties, part.properties);
    if (Array.isArray(part.required)) for (const r of part.required) if (typeof r === 'string') required.add(r);
    for (const [k, v] of Object.entries(part)) {
      if (k === 'properties' || k === 'required') continue;
      if (merged[k] === undefined) merged[k] = v;
    }
  }
  if (Object.keys(properties).length) merged.properties = properties;
  if (required.size) merged.required = [...required];
  return merged;
}

function convertNode(input: unknown, ctx: Ctx, depth: number): GeminiSchema {
  if (!isObj(input) || depth > MAX_DEPTH) return {};
  let node: Obj = input;

  // $ref local -> schéma résolu (les autres mots-clés à côté du $ref sont conservés).
  if (typeof node.$ref === 'string') {
    const ref = node.$ref;
    const target = ctx.resolving.includes(ref) ? null : resolveRef(ref, ctx);
    const { $ref: _ignored, ...rest } = node;
    if (!target) {
      // Référence externe ou récursive : non transmissible, on laisse le modèle libre.
      const out = convertNode(rest, ctx, depth + 1);
      appendDescription(out, 'structure libre');
      return out;
    }
    ctx.resolving.push(ref);
    try {
      return convertNode({ ...target, ...rest }, ctx, depth + 1);
    } finally {
      ctx.resolving.pop();
    }
  }

  if (Array.isArray(node.allOf) && node.allOf.length) node = mergeAllOf(node, node.allOf, ctx);

  const out: GeminiSchema = {};
  if (typeof node.title === 'string' && node.title) out.title = node.title;
  if (typeof node.description === 'string' && node.description) out.description = node.description;
  if (node.nullable === true) out.nullable = true;

  // --- anyOf / oneOf ----------------------------------------------------------
  const alternatives = Array.isArray(node.anyOf) ? node.anyOf : Array.isArray(node.oneOf) ? node.oneOf : null;
  if (alternatives) {
    const nonNull = alternatives.filter((a) => !(isObj(a) && a.type === 'null'));
    const hasNull = nonNull.length !== alternatives.length;
    const converted = nonNull.map((a) => convertNode(a, ctx, depth + 1)).filter((s) => Object.keys(s).length > 0);
    if (converted.length === 1) {
      const single = { ...converted[0] };
      if (out.title && !single.title) single.title = out.title;
      if (out.description) appendDescription(single, out.description);
      if (hasNull || out.nullable) single.nullable = true;
      return single;
    }
    if (converted.length > 1) out.anyOf = converted;
    if (hasNull) out.nullable = true;
    return out;
  }

  // --- type -------------------------------------------------------------------
  let rawTypes: string[] = [];
  if (typeof node.type === 'string') rawTypes = [node.type];
  else if (Array.isArray(node.type)) rawTypes = node.type.filter((t): t is string => typeof t === 'string');
  if (rawTypes.includes('null')) out.nullable = true;
  const types = rawTypes.filter((t) => t !== 'null' && TYPE_MAP[t]);

  if (types.length > 1) {
    // Plusieurs types non nuls : anyOf d'un schéma par type.
    out.anyOf = types.map((t) => convertNode({ ...node, type: t, title: undefined, description: undefined, nullable: undefined }, ctx, depth + 1));
    return out;
  }

  let type: GeminiSchemaType | undefined = types.length === 1 ? TYPE_MAP[types[0]] : undefined;
  if (!type) {
    // Type implicite : déduit des mots-clés présents.
    if (isObj(node.properties)) type = 'OBJECT';
    else if (node.items !== undefined || node.prefixItems !== undefined) type = 'ARRAY';
    else if (Array.isArray(node.enum) || typeof node.const === 'string') type = 'STRING';
    else if (rawTypes.length === 1 && rawTypes[0] === 'null') type = 'STRING';
  }
  if (type) out.type = type;

  // --- const / enum -----------------------------------------------------------
  let enumValues: unknown[] | null = Array.isArray(node.enum) ? [...node.enum] : null;
  if (node.const !== undefined) enumValues = [node.const];
  if (enumValues) {
    if (enumValues.includes(null)) {
      out.nullable = true;
      enumValues = enumValues.filter((v) => v !== null);
    }
    if (enumValues.length) {
      if ((type === undefined || type === 'STRING') && enumValues.every((v) => typeof v === 'string')) {
        out.type = 'STRING';
        out.enum = enumValues as string[];
        out.format = 'enum';
      } else {
        appendDescription(out, `valeurs possibles : ${enumValues.map(formatLiteral).join(', ')}`);
      }
    }
  }

  // --- format -----------------------------------------------------------------
  if (typeof node.format === 'string' && out.format !== 'enum') {
    const allowed = out.type ? ALLOWED_FORMATS[out.type] ?? [] : [];
    if (allowed.includes(node.format)) out.format = node.format;
    else if (FORMAT_HINTS[node.format]) appendDescription(out, FORMAT_HINTS[node.format]);
  }

  // --- chaînes ----------------------------------------------------------------
  if (out.type === 'STRING') {
    if (isNum(node.minLength)) out.minLength = node.minLength;
    if (isNum(node.maxLength)) out.maxLength = node.maxLength;
    if (typeof node.pattern === 'string' && !out.enum) out.pattern = node.pattern;
  }

  // --- nombres ----------------------------------------------------------------
  if (out.type === 'NUMBER' || out.type === 'INTEGER') {
    if (isNum(node.minimum)) out.minimum = node.minimum;
    else if (isNum(node.exclusiveMinimum)) out.minimum = node.exclusiveMinimum;
    if (isNum(node.maximum)) out.maximum = node.maximum;
    else if (isNum(node.exclusiveMaximum)) out.maximum = node.exclusiveMaximum;
  }

  // --- tableaux ---------------------------------------------------------------
  if (out.type === 'ARRAY') {
    let items: unknown = node.items;
    if (Array.isArray(node.prefixItems) && items === undefined) items = { anyOf: node.prefixItems };
    if (Array.isArray(items)) items = items.length === 1 ? items[0] : { anyOf: items };
    if (isObj(items)) out.items = convertNode(items, ctx, depth + 1);
    if (isNum(node.minItems)) out.minItems = node.minItems;
    if (isNum(node.maxItems)) out.maxItems = node.maxItems;
  }

  // --- objets -----------------------------------------------------------------
  if (out.type === 'OBJECT') {
    if (isObj(node.properties)) {
      const props: Record<string, GeminiSchema> = {};
      for (const [key, value] of Object.entries(node.properties)) props[key] = convertNode(value, ctx, depth + 1);
      const keys = Object.keys(props);
      if (keys.length) {
        out.properties = props;
        out.propertyOrdering = keys;
        if (Array.isArray(node.required)) {
          const required = node.required.filter((r): r is string => typeof r === 'string' && keys.includes(r));
          if (required.length) out.required = [...new Set(required)];
        }
      }
    }
    if (isNum(node.minProperties)) out.minProperties = node.minProperties;
    if (isNum(node.maxProperties)) out.maxProperties = node.maxProperties;
  }

  return out;
}

/** Convertit un JSON Schema en schéma `responseSchema` accepté par Gemini. */
export function toGeminiSchema(schema: JsonSchema): GeminiSchema {
  return convertNode(schema, { root: schema, resolving: [] }, 0);
}

/**
 * JSON Schema à transmettre tel quel via `responseJsonSchema` : seuls les mots-clés de
 * méta-données de premier niveau (`$schema`, `$id`, `$comment`) sont retirés.
 */
export function toResponseJsonSchema(schema: JsonSchema): JsonSchema {
  const { $schema: _s, $id: _i, $comment: _c, ...rest } = schema as Obj;
  return rest;
}

/**
 * Copie d'un schéma sans limites de longueur (minLength, maxLength, minItems, maxItems) : Vertex AI
 * refuse ces mots-clés (« Request contains an invalid argument. », 400). Les limites restent
 * vérifiées par la validation de la réponse (zod). Les noms de propriétés ne sont jamais touchés.
 */
export function withoutLengthLimits<T>(schema: T): T {
  const strip = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(strip);
    if (!x || typeof x !== 'object') return x;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) {
      if (LENGTH_KEYWORDS.has(k) && typeof v === 'number') continue;
      out[k] = strip(v);
    }
    return out;
  };
  return strip(schema) as T;
}
const LENGTH_KEYWORDS = new Set(['minLength', 'maxLength', 'minItems', 'maxItems']);

/** Rendu compact du schéma pour le décrire dans le texte du prompt (mode sans schéma). */
export function describeSchemaForPrompt(schema: JsonSchema): string {
  return JSON.stringify(toResponseJsonSchema(schema));
}
