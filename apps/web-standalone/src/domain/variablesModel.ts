export interface ScalarVariableEntry {
  key: string;
  value: string;
  label: string;
  group: string;
}

export interface ArrayVariableSummary {
  key: string;
  count: number;
}

export interface VariablesModel {
  scalars: ScalarVariableEntry[];
  arrays: ArrayVariableSummary[];
  parseError: string | null;
}

const KNOWN_LABELS: Record<string, string> = {
  'site.url': 'Адрес сайта',
  'page.url': 'Адрес текущей страницы',
  'global.brand_name': 'Название бренда / компании',
  'global.phone': 'Телефон компании',
  'global.email': 'Email компании',
  'global.currency': 'Валюта',
  'global.logo': 'Ссылка на логотип',
  'wp.post_title': 'Заголовок записи (WP)',
  'wp.post_excerpt': 'Краткое описание (WP)',
  'wp.featured_image': 'Изображение записи (WP)',
  'wp.author_name': 'Имя автора (WP)',
  'wp.post_date': 'Дата публикации (WP)',
  'wp.post_modified': 'Дата обновления (WP)',
  'wc.title': 'Название товара (WC)',
  'wc.price': 'Цена товара (WC)',
  'wc.sale_price': 'Цена со скидкой (WC)',
  'wc.sku': 'Артикул SKU (WC)',
  'wc.currency': 'Валюта (WC)',
};

const GROUP_LABELS: Record<string, string> = {
  site: 'Сайт',
  page: 'Страница',
  global: 'Компания / бренд',
  wp: 'WordPress',
  wc: 'WooCommerce',
  acf: 'ACF',
};

function labelForKey(dotKey: string): string {
  if (KNOWN_LABELS[dotKey]) return KNOWN_LABELS[dotKey];
  const parts = dotKey.split('.');
  return parts[parts.length - 1] ?? dotKey;
}

function groupForKey(dotKey: string): string {
  const prefix = dotKey.split('.')[0] ?? '';
  return GROUP_LABELS[prefix] ?? 'Другие';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRootObject(variablesText: string): {
  root: Record<string, unknown> | null;
  parseError: string | null;
} {
  try {
    const parsed: unknown = JSON.parse(variablesText || '{}');
    if (!isPlainObject(parsed)) {
      return { root: null, parseError: 'Корневое значение переменных должно быть JSON-объектом' };
    }
    return { root: parsed, parseError: null };
  } catch (err) {
    return {
      root: null,
      parseError: err instanceof Error ? err.message : 'Некорректный JSON',
    };
  }
}

export function parseVariablesModel(variablesText: string): VariablesModel {
  const { root, parseError } = parseRootObject(variablesText);
  if (!root) {
    return { scalars: [], arrays: [], parseError };
  }

  const scalars: ScalarVariableEntry[] = [];
  const arrays: ArrayVariableSummary[] = [];

  const walk = (obj: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${k}` : k;
      if (Array.isArray(v)) {
        arrays.push({ key: fullKey, count: v.length });
      } else if (isPlainObject(v)) {
        walk(v, fullKey);
      } else {
        scalars.push({
          key: fullKey,
          value: v === null || v === undefined ? '' : String(v),
          label: labelForKey(fullKey),
          group: groupForKey(fullKey),
        });
      }
    }
  };

  walk(root, '');
  return { scalars, arrays, parseError: null };
}

export function setVariableValue(
  variablesText: string,
  dotKey: string,
  nextValue: string,
): string {
  const cleanKey = dotKey.trim();
  if (!cleanKey) return variablesText;

  const { root } = parseRootObject(variablesText);
  const next: Record<string, unknown> = root ? structuredClone(root) : {};

  // Preserve flat dotted key if it already exists directly at root level.
  if (cleanKey in next && !isPlainObject(next[cleanKey])) {
    next[cleanKey] = nextValue;
    return JSON.stringify(next, null, 2);
  }

  const parts = cleanKey
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return variablesText;

  let cursor: Record<string, unknown> = next;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const seg = parts[i];
    const existing = cursor[seg];
    if (!isPlainObject(existing)) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as Record<string, unknown>;
  }
  cursor[parts[parts.length - 1]] = nextValue;

  return JSON.stringify(next, null, 2);
}

export function deleteVariableKey(variablesText: string, dotKey: string): string {
  const cleanKey = dotKey.trim();
  if (!cleanKey) return variablesText;

  const { root } = parseRootObject(variablesText);
  if (!root) return variablesText;

  const next: Record<string, unknown> = structuredClone(root);

  if (cleanKey in next) {
    delete next[cleanKey];
    return JSON.stringify(next, null, 2);
  }

  const parts = cleanKey
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return variablesText;

  const stack: Array<{ parent: Record<string, unknown>; key: string }> = [];
  let cursor: Record<string, unknown> = next;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const seg = parts[i];
    const child = cursor[seg];
    if (!isPlainObject(child)) return JSON.stringify(next, null, 2);
    stack.push({ parent: cursor, key: seg });
    cursor = child;
  }

  delete cursor[parts[parts.length - 1]];

  // Clean up now-empty nested container objects
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const { parent, key } = stack[i];
    const child = parent[key];
    if (isPlainObject(child) && Object.keys(child).length === 0) {
      delete parent[key];
    } else {
      break;
    }
  }

  return JSON.stringify(next, null, 2);
}
