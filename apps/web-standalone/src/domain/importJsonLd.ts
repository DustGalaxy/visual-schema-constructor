import type { NodeIr } from './types';

function stripScriptTags(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
  return match ? match[1].trim() : trimmed;
}

function toNodeIr(obj: Record<string, unknown>, index: number): NodeIr {
  const fields: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (key === '@context' || key === '@id' || key === '@type') {
      continue;
    }
    fields[key] = val;
  }

  const rawType = obj['@type'];
  const typeLabel = Array.isArray(rawType)
    ? String(rawType[0] ?? 'node')
    : typeof rawType === 'string'
      ? rawType
      : 'node';

  const sanitizedLabel = typeLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const generatedAtId = `{{page.url}}#${sanitizedLabel}${index > 0 ? `_${index + 1}` : ''}`;

  return {
    id: `imported_${sanitizedLabel}_${index + 1}`,
    '@id': typeof obj['@id'] === 'string' && obj['@id'].trim() ? obj['@id'] : generatedAtId,
    ...(typeof rawType === 'string' || Array.isArray(rawType)
      ? { '@type': rawType as string | string[] }
      : {}),
    fields,
  };
}

export function importJsonLdToNodes(rawInput: string): {
  nodes: NodeIr[];
  error?: string;
} {
  const cleaned = stripScriptTags(rawInput);
  if (!cleaned) {
    return { nodes: [], error: 'Вставьте JSON-LD или <script type="application/ld+json">.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      nodes: [],
      error: `Ошибка парсинга JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (Array.isArray(parsed)) {
    const objs = parsed.filter(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null && !Array.isArray(item),
    );
    return { nodes: objs.map((obj, idx) => toNodeIr(obj, idx)) };
  }

  if (typeof parsed === 'object' && parsed !== null) {
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record['@graph'])) {
      const objs = record['@graph'].filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null && !Array.isArray(item),
      );
      return { nodes: objs.map((obj, idx) => toNodeIr(obj, idx)) };
    }
    return { nodes: [toNodeIr(record, 0)] };
  }

  return { nodes: [], error: 'Ожидается JSON-объект или массив узлов @graph.' };
}
