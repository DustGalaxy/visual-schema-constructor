import type { Diagnostic, GraphDocument, LayerKey, NodeIr, RuleSet, SchemaVocab } from './types';

function hasRichResultsRule(
  schemaType: string,
  vocab: SchemaVocab | null,
  rules: RuleSet,
): boolean {
  const direct = rules.types[schemaType];
  if (direct) return direct.kind !== 'schema_structure';
  if (!vocab) return false;

  const visited = new Set<string>([schemaType]);
  const queue: string[] = [...(vocab.types[schemaType]?.parents ?? [])];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    const rule = rules.types[curr];
    if (rule) return rule.kind !== 'schema_structure';
    const def = vocab.types[curr];
    if (def) {
      for (const parent of def.parents) {
        if (!visited.has(parent)) queue.push(parent);
      }
    }
  }
  return false;
}

export type PathSegment =
  | { kind: 'field'; key: string }
  | { kind: 'repeat_template' }
  | { kind: 'array_item'; index: number };

export interface BlockPath {
  nodeId: string;
  segments: PathSegment[];
}

export type BlockKind = 'root' | 'object' | 'repeat' | 'id_ref';

export interface BlockTreeNode {
  key: string;
  path: BlockPath;
  label: string;
  fieldKey?: string;
  schemaType?: string;
  atId?: string;
  kind: BlockKind;
  targetIdRef?: string;
  disabled?: boolean;
  errorCount: number;
  warningCount: number;
  hasGoogleRules?: boolean;
  children: BlockTreeNode[];
}

export type BlockTarget =
  | {
      kind: 'root';
      node: NodeIr;
      schemaType?: string;
      allFieldKeys: string[];
      scalarFields: Record<string, unknown>;
    }
  | {
      kind: 'object';
      fieldKey: string;
      schemaType?: string;
      condIf?: string;
      allFieldKeys: string[];
      scalarFields: Record<string, unknown>;
    }
  | {
      kind: 'repeat';
      fieldKey: string;
      source: string;
      onInvalid: 'skip_warn' | 'fail';
      templateType?: string;
      allFieldKeys: string[];
      scalarFields: Record<string, unknown>;
    }
  | {
      kind: 'id_ref';
      fieldKey: string;
      targetId: string;
    };

export interface NestedBlockSuggestion {
  label: string;
  fieldKey: string;
  value: Record<string, unknown>;
}

export function pathKey(path: BlockPath): string {
  const segs = path.segments
    .map((s) => {
      if (s.kind === 'field') return `f:${s.key}`;
      if (s.kind === 'repeat_template') return 'rt';
      return `i:${s.index}`;
    })
    .join('/');
  return segs ? `${path.nodeId}/${segs}` : path.nodeId;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isDirectiveOnlyObject(obj: Record<string, unknown>): boolean {
  return obj.$unset === true || typeof obj.$merge === 'string';
}

function isPureIdRef(obj: Record<string, unknown>): boolean {
  return (
    typeof obj['@id'] === 'string' &&
    typeof obj['@type'] !== 'string' &&
    !Array.isArray(obj['@type']) &&
    !('$repeat' in obj) &&
    Object.keys(obj).every((k) => k === '@id')
  );
}

function isRepeatSpecObject(obj: Record<string, unknown>): boolean {
  return isPlainRecord(obj.$repeat);
}

export function isNestedBlockValue(val: unknown): boolean {
  if (isPlainRecord(val)) {
    return !isDirectiveOnlyObject(val);
  }
  if (Array.isArray(val)) {
    return val.some((item) => isPlainRecord(item));
  }
  return false;
}

function extractSchemaType(val: unknown): string | undefined {
  if (typeof val === 'string') return val;
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  return undefined;
}

function extractScalarFields(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k.startsWith('@') || k.startsWith('$')) continue;
    if (!isNestedBlockValue(v)) {
      out[k] = v;
    }
  }
  return out;
}

function countNodeDiagnostics(
  node: NodeIr,
  diagnostics: Diagnostic[],
): { errorCount: number; warningCount: number } {
  const nodeAtId = node['@id'] ?? '';
  const fragment = nodeAtId.includes('#') ? `#${nodeAtId.split('#').pop()}` : '';
  const nodeType = extractSchemaType(node['@type']);

  let errorCount = 0;
  let warningCount = 0;

  for (const d of diagnostics) {
    let matches = false;
    if (d.node_id) {
      matches =
        d.node_id === node.id ||
        (nodeAtId !== '' && d.node_id === nodeAtId) ||
        (fragment !== '' && d.node_id.endsWith(fragment));
    } else if (nodeAtId === '' && nodeType) {
      const typeMatch = d.message.match(/for type '([^']+)'/);
      if (typeMatch && typeMatch[1] === nodeType) {
        matches = true;
      }
    }

    if (matches) {
      if (d.severity === 'error') errorCount += 1;
      else warningCount += 1;
    }
  }
  return { errorCount, warningCount };
}

function buildChildrenFromObject(
  nodeId: string,
  baseSegments: PathSegment[],
  obj: Record<string, unknown>,
): BlockTreeNode[] {
  const children: BlockTreeNode[] = [];

  for (const [key, val] of Object.entries(obj)) {
    if (key.startsWith('@') || key.startsWith('$')) continue;
    if (!isNestedBlockValue(val)) continue;

    const fieldPath: BlockPath = {
      nodeId,
      segments: [...baseSegments, { kind: 'field', key }],
    };

    if (isPlainRecord(val)) {
      if (isPureIdRef(val)) {
        children.push({
          key: pathKey(fieldPath),
          path: fieldPath,
          label: key,
          fieldKey: key,
          kind: 'id_ref',
          targetIdRef: String(val['@id']),
          errorCount: 0,
          warningCount: 0,
          children: [],
        });
        continue;
      }

      if (isRepeatSpecObject(val)) {
        const repeatSpec = val.$repeat as Record<string, unknown>;
        const tpl = isPlainRecord(repeatSpec.template) ? repeatSpec.template : {};
        const tplType = extractSchemaType(tpl['@type']);
        const nestedFromTpl = buildChildrenFromObject(
          nodeId,
          [...fieldPath.segments, { kind: 'repeat_template' }],
          tpl,
        );
        children.push({
          key: pathKey(fieldPath),
          path: fieldPath,
          label: key,
          fieldKey: key,
          schemaType: tplType ? `$repeat → ${tplType}` : '$repeat',
          kind: 'repeat',
          errorCount: 0,
          warningCount: 0,
          children: nestedFromTpl,
        });
        continue;
      }

      const objType = extractSchemaType(val['@type']);
      children.push({
        key: pathKey(fieldPath),
        path: fieldPath,
        label: key,
        fieldKey: key,
        schemaType: objType,
        kind: 'object',
        errorCount: 0,
        warningCount: 0,
        children: buildChildrenFromObject(nodeId, fieldPath.segments, val),
      });
    } else if (Array.isArray(val)) {
      val.forEach((item, index) => {
        if (!isPlainRecord(item)) return;
        const itemPath: BlockPath = {
          nodeId,
          segments: [...fieldPath.segments, { kind: 'array_item', index }],
        };
        if (isPureIdRef(item)) {
          children.push({
            key: pathKey(itemPath),
            path: itemPath,
            label: `${key}[${index}]`,
            fieldKey: `${key}[${index}]`,
            kind: 'id_ref',
            targetIdRef: String(item['@id']),
            errorCount: 0,
            warningCount: 0,
            children: [],
          });
        } else {
          const itemType = extractSchemaType(item['@type']);
          children.push({
            key: pathKey(itemPath),
            path: itemPath,
            label: `${key}[${index}]`,
            fieldKey: `${key}[${index}]`,
            schemaType: itemType,
            kind: 'object',
            errorCount: 0,
            warningCount: 0,
            children: buildChildrenFromObject(nodeId, itemPath.segments, item),
          });
        }
      });
    }
  }

  return children;
}

function findParentType(
  node: NodeIr,
  parentDocs: GraphDocument[],
): string | undefined {
  for (let i = parentDocs.length - 1; i >= 0; i -= 1) {
    const found = parentDocs[i].nodes.find(
      (p) =>
        p.id === node.id ||
        (p['@id'] !== undefined && node['@id'] !== undefined && p['@id'] === node['@id']),
    );
    if (found) {
      const ty = extractSchemaType(found['@type']);
      if (ty) return ty;
    }
  }
  return undefined;
}

function findParentAtId(node: NodeIr, parentDocs: GraphDocument[]): string | undefined {
  for (let i = parentDocs.length - 1; i >= 0; i -= 1) {
    const found = parentDocs[i].nodes.find((p) => p.id === node.id);
    if (found?.['@id']) return found['@id'];
  }
  return undefined;
}

export function buildLayerBlockTree(
  doc: GraphDocument,
  diagnostics: Diagnostic[],
  parentDocs: GraphDocument[] = [],
  vocab: SchemaVocab | null = null,
  rules: RuleSet | null = null,
): BlockTreeNode[] {
  return doc.nodes.map((node) => {
    const ownType = extractSchemaType(node['@type']);
    const inheritedType = !ownType ? findParentType(node, parentDocs) : undefined;
    const label = ownType
      ? ownType
      : inheritedType
        ? `Override → ${inheritedType}`
        : 'Override / Fragment';
    const schemaType = ownType ?? inheritedType;
    const atId = node['@id'] ?? findParentAtId(node, parentDocs);
    const { errorCount, warningCount } = countNodeDiagnostics(node, diagnostics);
    const rootPath: BlockPath = { nodeId: node.id, segments: [] };

    let hasGoogleRules: boolean | undefined;
    if (rules) {
      const types = Array.isArray(node['@type'])
        ? node['@type'].filter((t): t is string => typeof t === 'string')
        : schemaType
          ? [schemaType]
          : [];
      hasGoogleRules = types.some((t) => hasRichResultsRule(t, vocab, rules));
    }

    return {
      key: pathKey(rootPath),
      path: rootPath,
      label,
      schemaType,
      atId,
      kind: 'root',
      disabled: node.disabled,
      errorCount,
      warningCount,
      hasGoogleRules,
      children: buildChildrenFromObject(node.id, [], node.fields),
    };
  });
}

export function findRepeatSourceForPath(
  doc: GraphDocument,
  path: BlockPath | null,
): string | null {
  if (!path) return null;
  const node = doc.nodes.find((n) => n.id === path.nodeId);
  if (!node) return null;

  let curr: unknown = node.fields;
  let lastSource: string | null = null;

  for (const seg of path.segments) {
    if (seg.kind === 'field') {
      if (!isPlainRecord(curr)) break;
      curr = curr[seg.key];
      if (isPlainRecord(curr) && isRepeatSpecObject(curr)) {
        const spec = curr.$repeat as Record<string, unknown>;
        if (typeof spec.source === 'string') {
          lastSource = spec.source;
        }
      }
    } else if (seg.kind === 'repeat_template') {
      if (!isPlainRecord(curr) || !isRepeatSpecObject(curr)) break;
      curr = (curr.$repeat as Record<string, unknown>).template;
    } else if (seg.kind === 'array_item') {
      if (!Array.isArray(curr)) break;
      curr = curr[seg.index];
    }
  }

  return lastSource;
}

function resolveObjectAtSegments(
  node: NodeIr,
  segments: PathSegment[],
): { container: Record<string, unknown>; lastKey?: string } | null {
  if (segments.length === 0) {
    return { container: node.fields };
  }

  let curr: unknown = node.fields;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg.kind === 'field') {
      if (!isPlainRecord(curr)) return null;
      if (
        isRepeatSpecObject(curr) &&
        !(seg.key in curr) &&
        isPlainRecord((curr.$repeat as Record<string, unknown>).template)
      ) {
        curr = ((curr.$repeat as Record<string, unknown>).template as Record<string, unknown>)[
          seg.key
        ];
      } else {
        curr = curr[seg.key];
      }
    } else if (seg.kind === 'repeat_template') {
      if (!isPlainRecord(curr) || !isPlainRecord(curr.$repeat)) return null;
      curr = curr.$repeat.template;
    } else if (seg.kind === 'array_item') {
      if (!Array.isArray(curr)) return null;
      curr = curr[seg.index];
    }
  }

  if (!isPlainRecord(curr)) return null;
  const last = segments[segments.length - 1];
  return {
    container: curr,
    lastKey: last?.kind === 'field' ? last.key : last?.kind === 'array_item' ? `[${last.index}]` : 'template',
  };
}

export function getBlockTarget(doc: GraphDocument, path: BlockPath | null): BlockTarget | null {
  if (!path) return null;
  const node = doc.nodes.find((n) => n.id === path.nodeId);
  if (!node) return null;

  if (path.segments.length === 0) {
    return {
      kind: 'root',
      node,
      schemaType: extractSchemaType(node['@type']),
      allFieldKeys: Object.keys(node.fields),
      scalarFields: extractScalarFields(node.fields),
    };
  }

  const resolved = resolveObjectAtSegments(node, path.segments);
  if (!resolved) return null;
  const obj = resolved.container;
  const fieldKey = resolved.lastKey ?? 'block';

  if (isPureIdRef(obj)) {
    return {
      kind: 'id_ref',
      fieldKey,
      targetId: String(obj['@id']),
    };
  }

  if (isRepeatSpecObject(obj)) {
    const spec = obj.$repeat as Record<string, unknown>;
    const tpl = isPlainRecord(spec.template) ? spec.template : {};
    return {
      kind: 'repeat',
      fieldKey,
      source: typeof spec.source === 'string' ? spec.source : '',
      onInvalid: spec.on_invalid === 'fail' ? 'fail' : 'skip_warn',
      templateType: extractSchemaType(tpl['@type']),
      allFieldKeys: Object.keys(tpl),
      scalarFields: extractScalarFields(tpl),
    };
  }

  return {
    kind: 'object',
    fieldKey,
    schemaType: extractSchemaType(obj['@type']),
    condIf: typeof obj.$if === 'string' ? obj.$if : undefined,
    allFieldKeys: Object.keys(obj),
    scalarFields: extractScalarFields(obj),
  };
}

function cloneDoc(doc: GraphDocument): GraphDocument {
  return JSON.parse(JSON.stringify(doc)) as GraphDocument;
}

function getEditableMap(node: NodeIr, segments: PathSegment[]): Record<string, unknown> | null {
  if (segments.length === 0) return node.fields;
  const resolved = resolveObjectAtSegments(node, segments);
  if (!resolved) return null;
  const obj = resolved.container;
  if (isRepeatSpecObject(obj)) {
    const spec = obj.$repeat as Record<string, unknown>;
    if (!isPlainRecord(spec.template)) {
      spec.template = {};
    }
    return spec.template as Record<string, unknown>;
  }
  return obj;
}

export function updateBlockScalarField(
  doc: GraphDocument,
  path: BlockPath,
  key: string,
  value: unknown,
): GraphDocument {
  const next = cloneDoc(doc);
  const node = next.nodes.find((n) => n.id === path.nodeId);
  if (!node) return doc;
  const map = getEditableMap(node, path.segments);
  if (!map) return doc;
  map[key] = value;
  return next;
}

export function deleteBlockScalarField(
  doc: GraphDocument,
  path: BlockPath,
  key: string,
): GraphDocument {
  const next = cloneDoc(doc);
  const node = next.nodes.find((n) => n.id === path.nodeId);
  if (!node) return doc;
  const map = getEditableMap(node, path.segments);
  if (!map) return doc;
  delete map[key];
  return next;
}

export function updateBlockMeta(
  doc: GraphDocument,
  path: BlockPath,
  patch: {
    '@type'?: string;
    '@id'?: string;
    disabled?: boolean;
    $if?: string;
    source?: string;
    onInvalid?: 'skip_warn' | 'fail';
    targetId?: string;
  },
): GraphDocument {
  const next = cloneDoc(doc);
  const node = next.nodes.find((n) => n.id === path.nodeId);
  if (!node) return doc;

  if (path.segments.length === 0) {
    if ('@type' in patch) node['@type'] = patch['@type'] || undefined;
    if ('@id' in patch) node['@id'] = patch['@id'] || undefined;
    if ('disabled' in patch) node.disabled = patch.disabled ? true : undefined;
    if ('$if' in patch) node.$if = patch.$if || undefined;
    return next;
  }

  const resolved = resolveObjectAtSegments(node, path.segments);
  if (!resolved) return doc;
  const obj = resolved.container;

  if (isRepeatSpecObject(obj)) {
    const spec = obj.$repeat as Record<string, unknown>;
    if (patch.source !== undefined) spec.source = patch.source;
    if (patch.onInvalid !== undefined) spec.on_invalid = patch.onInvalid;
    if ('@type' in patch && isPlainRecord(spec.template)) {
      if (patch['@type']) spec.template['@type'] = patch['@type'];
      else delete spec.template['@type'];
    }
    return next;
  }

  if (patch.targetId !== undefined && isPureIdRef(obj)) {
    obj['@id'] = patch.targetId;
    return next;
  }

  if ('@type' in patch) {
    if (patch['@type']) obj['@type'] = patch['@type'];
    else delete obj['@type'];
  }
  if ('$if' in patch) {
    if (patch.$if) obj.$if = patch.$if;
    else delete obj.$if;
  }

  return next;
}

export function addNestedBlockAtPath(
  doc: GraphDocument,
  path: BlockPath,
  fieldKey: string,
  initialValue: Record<string, unknown>,
): { doc: GraphDocument; childPath: BlockPath } {
  const next = cloneDoc(doc);
  const node = next.nodes.find((n) => n.id === path.nodeId);
  if (!node) return { doc, childPath: path };
  const map = getEditableMap(node, path.segments);
  if (!map) return { doc, childPath: path };

  let uniqueKey = fieldKey;
  let counter = 2;
  while (uniqueKey in map) {
    uniqueKey = `${fieldKey}_${counter}`;
    counter += 1;
  }

  map[uniqueKey] = initialValue;

  const isRepeat = isRepeatSpecObject(map);
  const childSegments: PathSegment[] = isRepeat
    ? [...path.segments, { kind: 'repeat_template' }, { kind: 'field', key: uniqueKey }]
    : [...path.segments, { kind: 'field', key: uniqueKey }];

  return {
    doc: next,
    childPath: { nodeId: path.nodeId, segments: childSegments },
  };
}

export function deleteBlockAtPath(doc: GraphDocument, path: BlockPath): GraphDocument {
  const next = cloneDoc(doc);
  if (path.segments.length === 0) {
    next.nodes = next.nodes.filter((n) => n.id !== path.nodeId);
    return next;
  }

  const node = next.nodes.find((n) => n.id === path.nodeId);
  if (!node) return doc;

  const parentSegments = path.segments.slice(0, -1);
  const lastSeg = path.segments[path.segments.length - 1];

  if (lastSeg.kind === 'field') {
    const parentMap = getEditableMap(node, parentSegments);
    if (parentMap) {
      delete parentMap[lastSeg.key];
    }
  } else if (lastSeg.kind === 'array_item') {
    const resolved = resolveObjectAtSegments(node, parentSegments);
    const parentField = parentSegments[parentSegments.length - 1];
    if (resolved && parentField?.kind === 'field') {
      const parentOfArr = getEditableMap(node, parentSegments.slice(0, -1));
      const arr = parentOfArr?.[parentField.key];
      if (Array.isArray(arr)) {
        arr.splice(lastSeg.index, 1);
      }
    }
  }

  return next;
}

export function findTargetNodeByIdRef(
  layers: Record<LayerKey, GraphDocument>,
  idRef: string,
): { layer: LayerKey; nodeId: string } | null {
  const fragment = idRef.includes('#') ? `#${idRef.split('#').pop()}` : idRef;
  const order: LayerKey[] = ['global', 'template', 'override'];

  for (const layer of order) {
    for (const node of layers[layer].nodes) {
      const atId = node['@id'] ?? '';
      if (atId === idRef || (fragment.startsWith('#') && atId.endsWith(fragment))) {
        return { layer, nodeId: node.id };
      }
    }
  }
  return null;
}

export function getNestedBlockSuggestions(parentType?: string): NestedBlockSuggestion[] {
  switch (parentType) {
    case 'Product':
      return [
        {
          label: 'offers → Offer',
          fieldKey: 'offers',
          value: { '@type': 'Offer', price: '{{wc.price}}', priceCurrency: 'USD' },
        },
        {
          label: 'brand → Brand',
          fieldKey: 'brand',
          value: { '@type': 'Brand', name: '{{global.brand_name}}' },
        },
        {
          label: 'aggregateRating → AggregateRating',
          fieldKey: 'aggregateRating',
          value: { '@type': 'AggregateRating', ratingValue: '5', reviewCount: '1' },
        },
        {
          label: 'brand → @id ссылка',
          fieldKey: 'brand',
          value: { '@id': '{{site.url}}/#organization' },
        },
      ];
    case 'Organization':
    case 'LocalBusiness':
      return [
        {
          label: 'address → PostalAddress',
          fieldKey: 'address',
          value: {
            '@type': 'PostalAddress',
            streetAddress: '',
            addressLocality: '',
            addressCountry: 'UA',
          },
        },
        {
          label: 'contactPoint → ContactPoint',
          fieldKey: 'contactPoint',
          value: { '@type': 'ContactPoint', telephone: '{{global.phone}}', contactType: 'sales' },
        },
        {
          label: 'geo → GeoCoordinates',
          fieldKey: 'geo',
          value: { '@type': 'GeoCoordinates', latitude: '', longitude: '' },
        },
      ];
    case 'Article':
    case 'BlogPosting':
      return [
        {
          label: 'author → Person',
          fieldKey: 'author',
          value: { '@type': 'Person', name: '{{wp.author_name}}' },
        },
        {
          label: 'publisher → @id ссылка',
          fieldKey: 'publisher',
          value: { '@id': '{{site.url}}/#organization' },
        },
      ];
    case 'FAQPage':
      return [
        {
          label: 'mainEntity → $repeat (Question)',
          fieldKey: 'mainEntity',
          value: {
            $repeat: {
              source: 'acf.faq_items',
              on_invalid: 'skip_warn',
              template: {
                '@type': 'Question',
                name: '{{item.question}}',
                acceptedAnswer: {
                  '@type': 'Answer',
                  text: '{{item.answer}}',
                },
              },
            },
          },
        },
      ];
    case 'Question':
      return [
        {
          label: 'acceptedAnswer → Answer',
          fieldKey: 'acceptedAnswer',
          value: { '@type': 'Answer', text: '{{item.answer}}' },
        },
      ];
    default:
      return [
        {
          label: 'Вложенный объект (Thing)',
          fieldKey: 'nestedItem',
          value: { '@type': 'Thing', name: '' },
        },
        {
          label: 'Ссылка @id',
          fieldKey: 'reference',
          value: { '@id': '{{site.url}}/#organization' },
        },
      ];
  }
}
