import { upsertMarkedScriptBlock } from '../domain/localProject';

export interface WpPushResult {
  ok: boolean;
  status: number | null;
  message: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Computes HMAC-SHA256("{timestamp}.{rawBody}") matching ASO_Security::verify_signature.
 */
export async function signWebhookHmacSha256(
  secret: string,
  timestamp: number,
  rawBody: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const data = encoder.encode(`${timestamp}.${rawBody}`);
  const signature = await crypto.subtle.sign('HMAC', key, data);
  return bytesToHex(new Uint8Array(signature));
}

export async function pushViaPluginWebhook(params: {
  webhookUrl: string;
  hmacSecret: string;
  projectId: string;
  sourceId: string;
  canonicalUrl: string;
  version: number;
  sha256: string;
  renderedScript: string;
}): Promise<WpPushResult> {
  const url = params.webhookUrl.trim();
  const secret = params.hmacSecret.trim();
  if (!url || !secret) {
    return { ok: false, status: null, message: 'Укажите Webhook URL и HMAC Secret.' };
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const bodyObj = {
    event: 'snapshot.upsert',
    project_id: params.projectId,
    timestamp,
    items: [
      {
        source_id: params.sourceId.trim() || 'wp:post:1',
        canonical_url: params.canonicalUrl.trim(),
        version: params.version,
        sha256: params.sha256,
        rendered_script: params.renderedScript,
      },
    ],
  };
  const rawBody = JSON.stringify(bodyObj);

  let signature: string;
  try {
    signature = await signWebhookHmacSha256(secret, timestamp, rawBody);
  } catch (err) {
    return {
      ok: false,
      status: null,
      message: `Ошибка вычисления HMAC в браузере: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-SchemaOps-Timestamp': String(timestamp),
        'X-SchemaOps-Signature': signature,
      },
      body: rawBody,
    });
    const text = await res.text();
    if (!res.ok) {
      let detail = text.slice(0, 200);
      try {
        const parsed = JSON.parse(text) as { error?: string; message?: string };
        if (parsed.error || parsed.message) detail = parsed.error || parsed.message || detail;
      } catch {
        // leave raw text snippet
      }
      return {
        ok: false,
        status: res.status,
        message: `Ошибка webhook (${res.status}): ${detail}`,
      };
    }
    return {
      ok: true,
      status: res.status,
      message: `Отправлено в WP-плагин (HTTP ${res.status}, версия v${params.version}).`,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      message: `Сетевая ошибка или CORS: ${err instanceof Error ? err.message : String(err)}. Проверьте URL и версию WP-плагина.`,
    };
  }
}

export async function pushViaWpRestApi(params: {
  siteUrl: string;
  username: string;
  appPassword: string;
  postType: string;
  postId: string;
  renderedScript: string;
}): Promise<WpPushResult> {
  const base = params.siteUrl.trim().replace(/\/+$/, '');
  const username = params.username.trim();
  const appPassword = params.appPassword.trim();
  const postType = params.postType.trim() || 'pages';
  const postId = params.postId.trim();

  if (!base || !username || !appPassword || !postId) {
    return {
      ok: false,
      status: null,
      message: 'Заполните Site URL, логин WP, Application Password и ID записи.',
    };
  }

  const endpoint = `${base}/wp-json/wp/v2/${encodeURIComponent(postType)}/${encodeURIComponent(postId)}`;
  const authHeader = `Basic ${btoa(`${username}:${appPassword}`)}`;

  try {
    const getRes = await fetch(`${endpoint}?context=edit`, {
      method: 'GET',
      headers: { Authorization: authHeader },
    });

    if (!getRes.ok) {
      return {
        ok: false,
        status: getRes.status,
        message: `Не удалось получить запись (${getRes.status}). Проверьте логин, Application Password, ID и CORS.`,
      };
    }

    const current = (await getRes.json()) as {
      content?: { raw?: string; rendered?: string };
    };
    if (typeof current.content?.raw !== 'string') {
      return {
        ok: false,
        status: getRes.status,
        message:
          'WordPress не вернул content.raw (проверьте права пользователя на редактирование записи). Отправка отменена, чтобы не перезаписать исходный контент готовым HTML.',
      };
    }
    const rawContent = current.content.raw;
    const updatedContent = upsertMarkedScriptBlock(rawContent, params.renderedScript);

    const postRes = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ content: updatedContent }),
    });

    if (!postRes.ok) {
      const errText = await postRes.text();
      return {
        ok: false,
        status: postRes.status,
        message: `Не удалось обновить запись (${postRes.status}): ${errText.slice(0, 180)}`,
      };
    }

    const saved = (await postRes.json()) as {
      content?: { raw?: string };
    };
    const savedRaw = saved.content?.raw;
    const hasJsonLdScript =
      typeof savedRaw === 'string' && /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>/i.test(savedRaw);

    if (!hasJsonLdScript) {
      // WordPress stripped the <script> tag (likely missing unfiltered_html capability) — roll back.
      await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ content: rawContent }),
      }).catch(() => undefined);
      return {
        ok: false,
        status: postRes.status,
        message:
          'WordPress вырезал тег <script type="application/ld+json"> (вероятно, у пользователя нет права unfiltered_html). Контент записи восстановлен.',
      };
    }

    return {
      ok: true,
      status: postRes.status,
      message: `Обновлён блок JSON-LD в ${postType}/${postId} (HTTP ${postRes.status}).`,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      message: `Сетевая ошибка или CORS: ${err instanceof Error ? err.message : String(err)}. Для запросов из браузера WP должен разрешать CORS и HTTPS для Application Password.`,
    };
  }
}
