import {
  COMMON_VARIABLES,
  type GraphDocument,
  type LayerKey,
  type RuleSet,
  type SchemaVocab,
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

export function getPropertiesForType(
  schemaType: string | undefined,
  vocab: SchemaVocab | null,
  rules: RuleSet | null,
  existingKeys: string[],
): PropertySuggestion[] {
  if (!schemaType || !vocab) return [];

  const existing = new Set(existingKeys);
  const ancestors = collectAncestors(schemaType, vocab);
  const typeRule = rules?.types[schemaType];
  const requiredSet = new Set(typeRule?.required ?? []);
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
        typeof nameField === 'string' && !nameField.includes('{{')
          ? ` · ${nameField}`
          : '';

      const layerLabel =
        layer === 'global' ? 'Global' : layer === 'template' ? 'Template' : 'Override';

      options.push({
        layer,
        nodeId: node.id,
        schemaType,
        atId: node['@id'],
        displayName: `[${layerLabel}] ${schemaType}${hint} (${node['@id']})`,
      });
    }
  }

  return options;
}

export function extractVariableKeys(variables: Record<string, unknown>): string[] {
  const keys = new Set<string>();
  for (const [k, v] of Object.entries(variables)) {
    keys.add(k);
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      for (const subKey of Object.keys(v as Record<string, unknown>)) {
        keys.add(`${k}.${subKey}`);
      }
    }
  }
  if (keys.size === 0) {
    for (const v of COMMON_VARIABLES) keys.add(v);
  }
  return Array.from(keys).sort();
}
