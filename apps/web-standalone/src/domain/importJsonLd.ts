import type { NodeIr } from './types';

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
  const generatedAtId = `{{page.url | site.url}}#${sanitizedLabel}${index > 0 ? `_${index + 1}` : ''}`;

  return {
    id: `imported_${sanitizedLabel}_${index + 1}`,
    '@id': typeof obj['@id'] === 'string' && obj['@id'].trim() ? obj['@id'] : generatedAtId,
    ...(typeof rawType === 'string' || Array.isArray(rawType)
      ? { '@type': rawType as string | string[] }
      : {}),
    fields,
  };
}

function extractNodesFromJsonValue(
  parsed: unknown,
  startIndex: number,
): { nodes: NodeIr[]; error?: string } {
  if (Array.isArray(parsed)) {
    const objs = parsed.filter(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null && !Array.isArray(item),
    );
    return { nodes: objs.map((obj, idx) => toNodeIr(obj, startIndex + idx)) };
  }

  if (typeof parsed === 'object' && parsed !== null) {
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record['@graph'])) {
      const objs = record['@graph'].filter(
        (item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null && !Array.isArray(item),
      );
      return { nodes: objs.map((obj, idx) => toNodeIr(obj, startIndex + idx)) };
    }
    return { nodes: [toNodeIr(record, startIndex)] };
  }

  return { nodes: [], error: 'ожидается JSON-объект или массив узлов @graph.' };
}

function isLdJsonScriptAttrs(attrs: string): boolean {
  const typeMatch = attrs.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  if (!typeMatch) return true;
  const rawType = (typeMatch[1] ?? typeMatch[2] ?? typeMatch[3] ?? '').trim().toLowerCase();
  return rawType === 'application/ld+json';
}

export function importJsonLdToNodes(rawInput: string): {
  nodes: NodeIr[];
  error?: string;
  warnings?: string[];
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { nodes: [], error: 'Вставьте JSON-LD или <script type="application/ld+json">.' };
  }

  const scriptMatches = Array.from(trimmed.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi));
  if (scriptMatches.length === 0) {
    if (/<script\b/i.test(trimmed)) {
      return { nodes: [], error: 'Незакрытый тег <script>.' };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return {
        nodes: [],
        error: `Ошибка парсинга JSON: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    const res = extractNodesFromJsonValue(parsed, 0);
    if (res.error) {
      return { nodes: [], error: `Ожидается JSON-объект или массив узлов @graph.` };
    }
    return { nodes: res.nodes };
  }

  const nodes: NodeIr[] = [];
  const errors: string[] = [];

  scriptMatches.forEach((match, idx) => {
    const tagNumber = idx + 1;
    const attrs = match[1] ?? '';
    if (!isLdJsonScriptAttrs(attrs)) {
      return;
    }

    const body = (match[2] ?? '').trim();
    if (!body) {
      errors.push(`Тег <script> #${tagNumber}: пустое содержимое.`);
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch (err) {
      errors.push(
        `Тег <script> #${tagNumber}: ошибка парсинга JSON — ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }

    const res = extractNodesFromJsonValue(parsed, nodes.length);
    if (res.error) {
      errors.push(`Тег <script> #${tagNumber}: ${res.error}`);
      return;
    }
    nodes.push(...res.nodes);
  });

  if (nodes.length === 0) {
    return {
      nodes: [],
      error:
        errors.length > 0
          ? errors.join('\n')
          : 'Не найдены теги <script type="application/ld+json">.',
    };
  }

  if (errors.length > 0) {
    return { nodes, warnings: errors };
  }

  return { nodes };
}
