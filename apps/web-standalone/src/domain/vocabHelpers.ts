import type { BlockPath } from './blockTree';
import {
  COMMON_VARIABLES,
  type ConnectorDiscovery,
  type DiscoveredField,
  type GraphDocument,
  type LayerKey,
  type NodeIr,
  type RuleSet,
  type SchemaVocab,
  type TypeRule,
} from './types';

export interface PropertySuggestion {
  name: string;
  group: 'required' | 'recommended' | 'optional';
  ranges: string[];
  isNestedObject: boolean;
}

export interface EntityRefOption {
  layer: LayerKey;
  nodeId: string;
  schemaType: string;
  atId: string;
  displayName: string;
}

const PRIMITIVE_RANGES = new Set([
  'Text',
  'URL',
  'Number',
  'Integer',
  'Float',
  'Date',
  'DateTime',
  'Time',
  'Boolean',
]);

function collectAncestors(schemaType: string, vocab: SchemaVocab): Set<string> {
  const result = new Set<string>();
  const queue: string[] = [schemaType];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (result.has(curr)) continue;
    result.add(curr);
    const def = vocab.types[curr];
    if (def) {
      for (const parent of def.parents) {
        if (!result.has(parent)) queue.push(parent);
      }
    }
  }
  return result;
}

export function findNearestTypeRule(
  schemaType: string | undefined,
  vocab: SchemaVocab | null,
  rules: RuleSet | null,
): TypeRule | undefined {
  if (!schemaType || !rules) return undefined;
  const direct = rules.types[schemaType];
  if (direct) return direct;
  if (!vocab) return undefined;

  const visited = new Set<string>([schemaType]);
  const queue: string[] = [...(vocab.types[schemaType]?.parents ?? [])];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    const rule = rules.types[curr];
    if (rule) return rule;
    const def = vocab.types[curr];
    if (def) {
      for (const parent of def.parents) {
        if (!visited.has(parent)) queue.push(parent);
      }
    }
  }
  return undefined;
}

export function getPropertiesForType(
  schemaType: string | undefined,
  vocab: SchemaVocab | null,
  rules: RuleSet | null,
  existingKeys: string[],
): PropertySuggestion[] {
  if (!schemaType || !vocab) return [];

  const existing = new Set(existingKeys);
  const ancestors = collectAncestors(schemaType, vocab);
  const typeRule = findNearestTypeRule(schemaType, vocab, rules);
  const requiredSet = new Set(typeRule?.required ?? []);
  for (const group of typeRule?.required_any_of ?? []) {
    if (group.length > 0 && !group.some((field) => existing.has(field))) {
      for (const field of group) {
        requiredSet.add(field);
      }
    }
  }
  const recommendedSet = new Set(typeRule?.recommended ?? []);

  const suggestions: PropertySuggestion[] = [];

  for (const [propName, propDef] of Object.entries(vocab.properties)) {
    if (existing.has(propName)) continue;
    const matchesDomain = propDef.domains.some((d) => ancestors.has(d));
    if (!matchesDomain) continue;

    const group: PropertySuggestion['group'] = requiredSet.has(propName)
      ? 'required'
      : recommendedSet.has(propName)
        ? 'recommended'
        : 'optional';

    const isNestedObject =
      propDef.ranges.length > 0 && propDef.ranges.every((r) => !PRIMITIVE_RANGES.has(r));

    suggestions.push({
      name: propName,
      group,
      ranges: propDef.ranges,
      isNestedObject,
    });
  }

  const groupWeight = { required: 0, recommended: 1, optional: 2 };
  suggestions.sort((a, b) => {
    const diff = groupWeight[a.group] - groupWeight[b.group];
    return diff !== 0 ? diff : a.name.localeCompare(b.name);
  });

  return suggestions;
}

export function listAllLinkableEntities(
  layers: Record<LayerKey, GraphDocument>,
): EntityRefOption[] {
  const order: LayerKey[] = ['global', 'template', 'override'];
  const options: EntityRefOption[] = [];

  for (const layer of order) {
    for (const node of layers[layer].nodes) {
      if (!node['@id']) continue;
      const schemaType = Array.isArray(node['@type'])
        ? node['@type'][0] ?? 'Thing'
        : node['@type'] ?? 'Fragment';

      const nameField = node.fields.name ?? node.fields.headline;
      const hint =
        typeof nameField === 'string' && nameField.trim() !== '' && !nameField.includes('{{')
          ? ` · ${nameField.trim()}`
          : '';

      const layerLabel =
        layer === 'global' ? 'Global' : layer === 'template' ? 'Template' : 'Override';

      options.push({
        layer,
        nodeId: node.id,
        schemaType,
        atId: node['@id'],
        displayName: `${schemaType}${hint} · ${layerLabel} (${node['@id']})`,
      });
    }
  }

  return options;
}

export function extractVariableKeys(variables: Record<string, unknown>): string[] {
  const keys = new Set<string>();
  const walk = (obj: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${k}` : k;
      if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
        if (Object.keys(v as Record<string, unknown>).length > 0) {
          walk(v as Record<string, unknown>, fullKey);
        }
      } else {
        keys.add(fullKey);
      }
    }
  };
  walk(variables, '');
  if (keys.size === 0) {
    for (const v of COMMON_VARIABLES) keys.add(v);
  }
  return Array.from(keys).sort();
}

export interface ArrayVariableInfo {
  key: string;
  count: number;
  itemKeys: string[];
}

export function extractArrayVariables(
  variables: Record<string, unknown>,
): ArrayVariableInfo[] {
  const list: ArrayVariableInfo[] = [];
  for (const [k, v] of Object.entries(variables)) {
    if (!Array.isArray(v)) continue;
    const itemKeysSet = new Set<string>(['position', 'index']);
    for (const elem of v) {
      if (typeof elem === 'object' && elem !== null && !Array.isArray(elem)) {
        for (const prop of Object.keys(elem as Record<string, unknown>)) {
          itemKeysSet.add(prop);
        }
      }
    }
    list.push({
      key: k,
      count: v.length,
      itemKeys: Array.from(itemKeysSet),
    });
  }
  return list.sort((a, b) => a.key.localeCompare(b.key));
}

export interface DiscoveryVariableGroup {
  source: string;
  label: string;
  fields: DiscoveredField[];
}

const DISCOVERY_SOURCE_META: Record<string, { label: string; order: number }> = {
  wordpress: { label: 'WordPress', order: 0 },
  woocommerce: { label: 'WooCommerce', order: 1 },
  acf: { label: 'ACF', order: 2 },
};

export function buildDiscoveryVariableGroups(
  discovery: ConnectorDiscovery | null,
): DiscoveryVariableGroup[] {
  if (!discovery || discovery.fields.length === 0) return [];

  const groups = new Map<string, DiscoveredField[]>();
  const seenKeys = new Map<string, Set<string>>();

  for (const field of discovery.fields) {
    const source = (field.source || 'custom').trim().toLowerCase() || 'custom';
    let list = groups.get(source);
    let keys = seenKeys.get(source);
    if (!list || !keys) {
      list = [];
      keys = new Set<string>();
      groups.set(source, list);
      seenKeys.set(source, keys);
    }
    if (keys.has(field.key)) continue;
    keys.add(field.key);
    list.push(field);
  }

  return Array.from(groups.entries())
    .sort(([a], [b]) => {
      const orderA = DISCOVERY_SOURCE_META[a]?.order ?? 99;
      const orderB = DISCOVERY_SOURCE_META[b]?.order ?? 99;
      if (orderA !== orderB) return orderA - orderB;
      return a.localeCompare(b);
    })
    .map(([source, fields]) => ({
      source,
      label:
        DISCOVERY_SOURCE_META[source]?.label ??
        `${source.charAt(0).toUpperCase()}${source.slice(1)}`,
      fields,
    }));
}

export function mergeArrayVariablesWithDiscovery(
  base: ArrayVariableInfo[],
  discovery: ConnectorDiscovery | null,
): ArrayVariableInfo[] {
  const byKey = new Map<string, ArrayVariableInfo>();
  for (const item of base) {
    byKey.set(item.key, item);
  }

  for (const field of discovery?.fields ?? []) {
    if (field.value_type !== 'array') continue;
    if (!byKey.has(field.key)) {
      byKey.set(field.key, {
        key: field.key,
        count: 0,
        itemKeys: ['position', 'index'],
      });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => a.key.localeCompare(b.key));
}

export interface MatchRuleSuggestion {
  rule: string;
  label: string;
  kind: 'post_type' | 'taxonomy';
  hasArchive?: boolean;
}

export function buildMatchRuleSuggestions(
  discovery: ConnectorDiscovery | null,
): MatchRuleSuggestion[] {
  if (!discovery) return [];

  const result: MatchRuleSuggestion[] = [];
  const seen = new Set<string>();

  for (const pt of discovery.post_types ?? []) {
    if (pt.slug === 'attachment') continue;
    const rule = `post_type = ${pt.slug}`;
    if (seen.has(rule)) continue;
    seen.add(rule);
    result.push({
      rule,
      label: pt.label || pt.slug,
      kind: 'post_type',
      hasArchive: pt.has_archive,
    });
  }

  for (const tax of discovery.taxonomies ?? []) {
    const rule = `taxonomy = ${tax.slug}`;
    if (seen.has(rule)) continue;
    seen.add(rule);
    result.push({
      rule,
      label: tax.label || tax.slug,
      kind: 'taxonomy',
    });
  }

  return result;
}

export function lookupCompiledFieldValue(
  compiledJsonLd: Record<string, unknown> | undefined,
  rootNode: NodeIr | undefined,
  rootSchemaType: string | undefined,
  path: BlockPath,
  fieldKey: string,
): string | null {
  if (!compiledJsonLd || !Array.isArray(compiledJsonLd['@graph'])) return null;
  const graph = compiledJsonLd['@graph'] as Array<Record<string, unknown>>;

  const atId = rootNode?.['@id'] ?? '';
  const frag = atId.includes('#') ? `#${atId.split('#').pop()}` : '';

  const matched =
    graph.find((g) => {
      const gId = typeof g['@id'] === 'string' ? g['@id'] : '';
      if (frag && gId.endsWith(frag)) return true;
      if (rootSchemaType) {
        const gType = Array.isArray(g['@type']) ? g['@type'][0] : g['@type'];
        if (gType === rootSchemaType) return true;
      }
      return false;
    }) ?? null;

  if (!matched) return null;

  let curr: unknown = matched;
  for (const seg of path.segments) {
    if (seg.kind === 'field') {
      if (Array.isArray(curr)) curr = curr[0];
      if (typeof curr !== 'object' || curr === null || Array.isArray(curr)) return null;
      curr = (curr as Record<string, unknown>)[seg.key];
    } else if (seg.kind === 'repeat_template') {
      if (Array.isArray(curr)) curr = curr[0];
      else return null;
    } else if (seg.kind === 'array_item') {
      if (Array.isArray(curr)) curr = curr[seg.index];
      else return null;
    }
  }

  // If currently on a $repeat block itself, preview item[0]
  if (Array.isArray(curr)) {
    curr = curr[0];
  }

  if (typeof curr !== 'object' || curr === null || Array.isArray(curr)) return null;
  const val = (curr as Record<string, unknown>)[fieldKey];
  if (val === undefined || val === null) return null;
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  return null;
}

const URL_FIELD_KEYS = new Set([
  'url',
  'logo',
  'image',
  'embedUrl',
  'contentUrl',
  'thumbnailUrl',
  'sameAs',
  'itemCondition',
]);

export const VALID_ITEM_AVAILABILITY = new Set([
  'BackOrder',
  'Discontinued',
  'InStock',
  'InStoreOnly',
  'LimitedAvailability',
  'MadeToOrder',
  'OnlineOnly',
  'OutOfStock',
  'PreOrder',
  'PreSale',
  'Reserved',
  'SoldOut',
]);

export function isValidItemAvailability(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const candidate = trimmed.replace(/^https?:\/\/schema\.org\//i, '');
  return VALID_ITEM_AVAILABILITY.has(candidate);
}
const NUMBER_FIELD_KEYS = new Set([
  'price',
  'ratingValue',
  'reviewCount',
  'ratingCount',
  'bestRating',
  'worstRating',
  'position',
]);
const DATE_FIELD_KEYS = new Set([
  'datePublished',
  'dateModified',
  'validFrom',
  'priceValidUntil',
]);

/**
 * Lightweight inline format validation for resolved scalar field values.
 * Returns a concise Russian error message or null when valid / empty.
 */
export function validateFieldValue(
  fieldKey: string,
  value: string | null | undefined,
  ranges?: string[],
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const isUrl =
    URL_FIELD_KEYS.has(fieldKey) ||
    (ranges && ranges.length > 0 && ranges.every((r) => r === 'URL'));
  if (isUrl) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'Ожидается корректный URL (https://...)';
      }
      if (!parsed.hostname) {
        return 'Ожидается корректный URL (https://...)';
      }
    } catch {
      return 'Ожидается корректный URL (https://...)';
    }
    return null;
  }

  if (fieldKey === 'email') {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
      ? null
      : 'Ожидается корректный email (name@domain.com)';
  }

  if (fieldKey === 'telephone' || fieldKey === 'faxNumber') {
    const digits = trimmed.replace(/\D/g, '');
    return /^[+\d\s()./-]+$/.test(trimmed) && digits.length >= 5
      ? null
      : 'Ожидается номер телефона (например, +380...)';
  }

  if (fieldKey === 'availability') {
    return isValidItemAvailability(trimmed)
      ? null
      : 'Ожидается статус Schema.org (например, InStock или https://schema.org/InStock)';
  }

  if (fieldKey === 'priceCurrency') {
    return /^[A-Z]{3}$/.test(trimmed)
      ? null
      : 'Ожидается код валюты ISO 4217 (USD, EUR, UAH)';
  }

  const isNumeric =
    NUMBER_FIELD_KEYS.has(fieldKey) ||
    (ranges &&
      ranges.length > 0 &&
      ranges.every((r) => r === 'Number' || r === 'Integer' || r === 'Float'));
  if (isNumeric) {
    const normalized = trimmed.replace(',', '.');
    return Number.isFinite(Number(normalized)) && /^-?\d+(?:\.\d+)?$/.test(normalized)
      ? null
      : 'Ожидается числовое значение';
  }

  const isDate =
    DATE_FIELD_KEYS.has(fieldKey) ||
    (ranges && ranges.length > 0 && ranges.every((r) => r === 'Date' || r === 'DateTime'));
  if (isDate) {
    if (fieldKey === 'datePublished' || fieldKey === 'dateModified') {
      return /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(trimmed)
        ? null
        : 'Ожидается дата в формате YYYY-MM-DD';
    }
    return /^\d{4}(?:-\d{2}(?:-\d{2}(?:[T\s].*)?)?)?$/.test(trimmed)
      ? null
      : 'Ожидается дата в формате YYYY, YYYY-MM или YYYY-MM-DD';
  }

  return null;
}
