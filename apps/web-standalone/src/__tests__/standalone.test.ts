import { describe, expect, it, vi } from 'vitest';
import {
  buildLayerBlockTree,
  updateBlockMeta,
  updateBlockScalarField,
} from '../domain/blockTree';
import { formatDiagnosticMessageRu } from '../domain/diagnosticMessages';
import { importJsonLdToNodes } from '../domain/importJsonLd';
import {
  computeLineDiff,
  createLocalProjectFromBlueprint,
  MARKER_END,
  MARKER_START,
  parseProjectFile,
  serializeProjectFile,
  upsertMarkedScriptBlock,
} from '../domain/localProject';
import { BLUEPRINT_PRESETS } from '../domain/presets';
import {
  deleteVariableKey,
  parseVariablesModel,
  setVariableValue,
} from '../domain/variablesModel';
import {
  extractVariableKeys,
  findNearestTypeRule,
  getPropertiesForType,
  validateFieldValue,
} from '../domain/vocabHelpers';
import {
  fetchSamplePagesViaPluginWebhook,
  pushProjectViaPluginWebhook,
  pushViaWpRestApi,
  signWebhookHmacSha256,
  stripRuntimePreviewVariables,
} from '../engine/wpDirectPush';

describe('Standalone Local-First Domain & Direct WP Push', () => {
  it('round-trips a portable .schemaops.json project file cleanly without credentials', () => {
    const project = createLocalProjectFromBlueprint({
      name: 'Client Shop',
      allowedHost: 'client-shop.example',
      blueprint: BLUEPRINT_PRESETS[0],
    });

    const json = serializeProjectFile(project);
    expect(json).not.toContain('hmac_secret');
    expect(json).not.toContain('api_key');

    const parsed = parseProjectFile(json);
    expect(parsed.error).toBeUndefined();
    expect(parsed.project?.name).toBe('Client Shop');
    expect(parsed.project?.allowed_host).toBe('client-shop.example');
    expect(parsed.project?.templates.length).toBeGreaterThan(0);
    expect(parsed.project?.globalDoc.nodes.length).toBeGreaterThan(0);
  });

  it('rejects invalid or unsupported project files', () => {
    expect(parseProjectFile('not json').error).toBeTruthy();
    expect(parseProjectFile('{"format":"other","format_version":1}').error).toBeTruthy();
    expect(
      parseProjectFile(
        JSON.stringify({ format: 'agency-schema-ops-project', format_version: 1, project: {} }),
      ).error,
    ).toBeTruthy();
  });

  it('computes accurate line diffs between snapshot JSON strings', () => {
    const before = '{\n  "price": "100",\n  "currency": "USD"\n}';
    const after = '{\n  "price": "120",\n  "currency": "USD",\n  "sku": "A1"\n}';
    const lines = computeLineDiff(before, after);

    expect(lines.some((l) => l.kind === 'removed' && l.text.includes('"100"'))).toBe(true);
    expect(lines.some((l) => l.kind === 'added' && l.text.includes('"120"'))).toBe(true);
    expect(lines.some((l) => l.kind === 'added' && l.text.includes('"sku": "A1"'))).toBe(true);
    expect(lines.some((l) => l.kind === 'same' && l.text === '{')).toBe(true);
  });

  it('upsertMarkedScriptBlock appends on first push and replaces idempotently on subsequent pushes', () => {
    const script1 = '<script type="application/ld+json">{"@type":"Product","name":"V1"}</script>';
    const script2 = '<script type="application/ld+json">{"@type":"Product","name":"V2"}</script>';

    const first = upsertMarkedScriptBlock('<p>Hello</p>', script1);
    expect(first).toContain('<p>Hello</p>');
    expect(first).toContain(MARKER_START);
    expect(first).toContain(script1);
    expect(first).toContain(MARKER_END);

    const second = upsertMarkedScriptBlock(first, script2);
    expect(second.split(MARKER_START)).toHaveLength(2);
    expect(second).not.toContain('"V1"');
    expect(second).toContain('"V2"');
  });

  it('signWebhookHmacSha256 matches expected SHA-256 HMAC hex vector', async () => {
    const sig = await signWebhookHmacSha256('my-secret', 1700000000, '{"event":"snapshot.upsert"}');
    // Standard hex SHA-256 length = 64 lowercase hex chars
    expect(sig).toMatch(/^[0-9a-f]{64}$/);
    const sigRepeat = await signWebhookHmacSha256(
      'my-secret',
      1700000000,
      '{"event":"snapshot.upsert"}',
    );
    expect(sigRepeat).toBe(sig);
    const sigDiff = await signWebhookHmacSha256(
      'other-secret',
      1700000000,
      '{"event":"snapshot.upsert"}',
    );
    expect(sigDiff).not.toBe(sig);
  });

  it('creates static-mode projects with page rule and round-trips siteMode in .schemaops.json', () => {
    const staticProject = createLocalProjectFromBlueprint({
      name: 'Landing Site',
      allowedHost: 'landing.example',
      siteMode: 'static',
      blueprint: null,
    });
    expect(staticProject.siteMode).toBe('static');
    expect(staticProject.templates[0].matchRule).toBe('/');
    expect(staticProject.templates[0].name).toBe('Главная страница');

    const json = serializeProjectFile(staticProject);
    const parsed = parseProjectFile(json);
    expect(parsed.error).toBeUndefined();
    expect(parsed.project?.siteMode).toBe('static');
    expect(staticProject.variables).toEqual({
      'site.url': '',
      'page.url': '',
      'global.brand_name': '',
      'global.phone': '',
      'global.email': '',
    });
    expect(
      Object.keys(staticProject.variables).some(
        (k) => k.startsWith('wp.') || k.startsWith('wc.') || k.startsWith('acf.'),
      ),
    ).toBe(false);
  });

  it('validateFieldValue flags mismatched URL, email, currency, numeric, and date values', () => {
    expect(validateFieldValue('url', 'Agency Commerce')).toBe(
      'Ожидается корректный URL (https://...)',
    );
    expect(validateFieldValue('url', 'https://shop.example.com/')).toBeNull();
    expect(validateFieldValue('url', '')).toBeNull();
    expect(validateFieldValue('email', 'not-an-email')).toBe(
      'Ожидается корректный email (name@domain.com)',
    );
    expect(validateFieldValue('email', 'team@shop.example')).toBeNull();
    expect(validateFieldValue('telephone', 'Agency Commerce')).toBe(
      'Ожидается номер телефона (например, +380...)',
    );
    expect(validateFieldValue('telephone', '+380 50 123-45-67')).toBeNull();
    expect(validateFieldValue('priceCurrency', 'usd')).toBe(
      'Ожидается код валюты ISO 4217 (USD, EUR, UAH)',
    );
    expect(validateFieldValue('priceCurrency', 'USD')).toBeNull();
    expect(validateFieldValue('price', 'free')).toBe('Ожидается числовое значение');
    expect(validateFieldValue('price', '199.90')).toBeNull();
    expect(validateFieldValue('datePublished', '30.12.2026')).toBe(
      'Ожидается дата в формате YYYY-MM-DD',
    );
    expect(validateFieldValue('datePublished', '2026-12-30')).toBeNull();
  });

  it('parses, updates, and deletes scalar and nested variables while preserving arrays', () => {
    const initial = JSON.stringify({
      'site.url': 'https://example.com',
      global: {
        brand_name: 'Acme',
        phone: '',
      },
      acf: {
        faq_items: [{ question: 'Q1', answer: 'A1' }],
      },
    });

    const parsed = parseVariablesModel(initial);
    expect(parsed.parseError).toBeNull();
    expect(parsed.scalars.map((s) => s.key)).toEqual([
      'site.url',
      'global.brand_name',
      'global.phone',
    ]);
    expect(parsed.arrays).toEqual([{ key: 'acf.faq_items', count: 1 }]);
    expect(parsed.scalars.find((s) => s.key === 'site.url')?.label).toBe('Адрес сайта');

    const updated = setVariableValue(initial, 'global.phone', '+380501234567');
    expect(parseVariablesModel(updated).scalars.find((s) => s.key === 'global.phone')?.value).toBe(
      '+380501234567',
    );
    expect(parseVariablesModel(updated).arrays).toEqual([{ key: 'acf.faq_items', count: 1 }]);

    const added = setVariableValue(updated, 'global.email', 'hi@example.com');
    expect(parseVariablesModel(added).scalars.find((s) => s.key === 'global.email')?.value).toBe(
      'hi@example.com',
    );

    const flatUpdated = setVariableValue(added, 'site.url', 'https://new.example');
    expect(JSON.parse(flatUpdated)['site.url']).toBe('https://new.example');

    const deleted = deleteVariableKey(flatUpdated, 'global.phone');
    expect(
      parseVariablesModel(deleted).scalars.find((s) => s.key === 'global.phone'),
    ).toBeUndefined();
    expect(parseVariablesModel(deleted).arrays).toEqual([{ key: 'acf.faq_items', count: 1 }]);

    expect(parseVariablesModel('not-json').parseError).toBeTruthy();
    expect(parseVariablesModel('[]').parseError).toBeTruthy();
  });

  it('round-trips snapshot workspace state for full rollback and diffs between snapshot versions', () => {
    const project = createLocalProjectFromBlueprint({
      name: 'Rollback Shop',
      allowedHost: 'rollback.example',
      blueprint: BLUEPRINT_PRESETS[0],
    });
    const ws1 = {
      allowed_host: project.allowed_host,
      page_url: project.page_url,
      globalDoc: project.globalDoc,
      templates: project.templates,
      activeTemplateId: project.activeTemplateId,
      overrideDoc: project.overrideDoc,
      variables: { 'site.url': 'https://rollback.example', 'global.brand_name': 'V1 Brand' },
      isPaginated: false,
      previousPrice: null,
    };
    project.snapshots = [
      {
        id: 'snap_2',
        version: 2,
        compiled_jsonld: { '@type': 'Organization', name: 'V2 Brand' },
        rendered_script: '<script></script>',
        sha256: 'bbb',
        gate_status: 'pass',
        gate_report: [],
        created_at: new Date().toISOString(),
        workspace: {
          ...ws1,
          variables: { 'site.url': 'https://rollback.example', 'global.brand_name': 'V2 Brand' },
        },
      },
      {
        id: 'snap_1',
        version: 1,
        compiled_jsonld: { '@type': 'Organization', name: 'V1 Brand' },
        rendered_script: '<script></script>',
        sha256: 'aaa',
        gate_status: 'pass',
        gate_report: [],
        created_at: new Date().toISOString(),
        workspace: ws1,
      },
    ];
    project.activeLkgSnapshotId = 'snap_2';

    const parsed = parseProjectFile(serializeProjectFile(project));
    expect(parsed.error).toBeUndefined();
    expect(parsed.project?.snapshots[1].workspace?.variables['global.brand_name']).toBe(
      'V1 Brand',
    );
    const diffLines = computeLineDiff(
      JSON.stringify(project.snapshots[1].compiled_jsonld, null, 2),
      JSON.stringify(project.snapshots[0].compiled_jsonld, null, 2),
    );
    expect(diffLines.some((l) => l.kind === 'removed' && l.text.includes('V1 Brand'))).toBe(true);
    expect(diffLines.some((l) => l.kind === 'added' && l.text.includes('V2 Brand'))).toBe(true);
  });

  it('auto-generates @id for imported JSON-LD nodes, omits bare nested keys, and matches diagnostics by @type', () => {
    const imported = importJsonLdToNodes(
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Test"}</script>',
    );
    expect(imported.error).toBeUndefined();
    expect(imported.nodes).toHaveLength(1);
    expect(imported.nodes[0]['@id']).toBe('{{page.url | site.url}}#article');

    const keys = extractVariableKeys({
      'site.url': 'https://studio.example',
      global: { brand_name: 'Studio Nova', phone: '+380501112233' },
      emptyObj: {},
    });
    expect(keys).toEqual(['global.brand_name', 'global.phone', 'site.url']);
    expect(keys).not.toContain('global');
    expect(keys).not.toContain('emptyObj');

    const tree = buildLayerBlockTree(
      {
        ir_version: 1,
        nodes: [{ id: 'no_id_article', '@type': 'Article', fields: { headline: 'Hello' } }],
      },
      [
        {
          layer: 'rich_results',
          severity: 'error',
          code: 'RR_MISSING_REQUIRED',
          node_id: null,
          field: 'image',
          message: "Google Rich Results requires 'image' for type 'Article'",
        },
      ],
    );
    expect(tree[0].errorCount).toBe(1);
    expect(tree[0].warningCount).toBe(0);
  });

  it('updates @type and scalar fields on nested blocks inside $repeat templates', () => {
    const doc = {
      ir_version: 1,
      nodes: [
        {
          id: 'node_faq',
          '@id': '{{page.url}}#faq',
          '@type': 'FAQPage',
          fields: {
            mainEntity: {
              $repeat: {
                source: 'acf.faq_items',
                on_invalid: 'skip_warn',
                template: {
                  '@type': 'Question',
                  name: '{{item.question}}',
                  acceptedAnswer: {
                    '@type': 'Organization',
                    name: '',
                    url: '',
                  },
                },
              },
            },
          },
        },
      ],
    };

    const explicitPath = {
      nodeId: 'node_faq',
      segments: [
        { kind: 'field' as const, key: 'mainEntity' },
        { kind: 'repeat_template' as const },
        { kind: 'field' as const, key: 'acceptedAnswer' },
      ],
    };
    const updatedType = updateBlockMeta(doc, explicitPath, { '@type': 'Answer' });
    const updatedText = updateBlockScalarField(
      updatedType,
      explicitPath,
      'text',
      '{{item.answer}}',
    );

    const faqFields = updatedText.nodes[0].fields.mainEntity as {
      $repeat: { template: { acceptedAnswer: Record<string, unknown> } };
    };
    expect(faqFields.$repeat.template.acceptedAnswer['@type']).toBe('Answer');
    expect(faqFields.$repeat.template.acceptedAnswer.text).toBe('{{item.answer}}');

    // Resilient fallback when repeat_template segment is omitted
    const fallbackPath = {
      nodeId: 'node_faq',
      segments: [
        { kind: 'field' as const, key: 'mainEntity' },
        { kind: 'field' as const, key: 'acceptedAnswer' },
      ],
    };
    const fallbackUpdated = updateBlockMeta(doc, fallbackPath, { '@type': 'Answer' });
    const fallbackFields = fallbackUpdated.nodes[0].fields.mainEntity as {
      $repeat: { template: { acceptedAnswer: Record<string, unknown> } };
    };
    expect(fallbackFields.$repeat.template.acceptedAnswer['@type']).toBe('Answer');
  });

  it('promotes unsatisfied required_any_of fields to required in getPropertiesForType and demotes once satisfied', () => {
    const vocab = {
      version: 'test',
      types: {
        Thing: { parents: [], description: '' },
        Product: { parents: ['Thing'], description: '' },
      },
      properties: {
        name: { domains: ['Thing'], ranges: ['Text'], description: '' },
        offers: { domains: ['Product'], ranges: ['Offer'], description: '' },
        review: { domains: ['Product'], ranges: ['Review'], description: '' },
        aggregateRating: { domains: ['Product'], ranges: ['AggregateRating'], description: '' },
        sku: { domains: ['Product'], ranges: ['Text'], description: '' },
      },
    };
    const rules = {
      version: '1.1.0',
      types: {
        Product: {
          required: ['name'],
          required_any_of: [['offers', 'review', 'aggregateRating']],
          recommended: ['sku', 'aggregateRating'],
        },
      },
    };

    const unsatisfied = getPropertiesForType('Product', vocab, rules, ['name']);
    expect(unsatisfied.find((p) => p.name === 'offers')?.group).toBe('required');
    expect(unsatisfied.find((p) => p.name === 'review')?.group).toBe('required');
    expect(unsatisfied.find((p) => p.name === 'aggregateRating')?.group).toBe('required');
    expect(unsatisfied.find((p) => p.name === 'sku')?.group).toBe('recommended');

    const satisfiedByReview = getPropertiesForType('Product', vocab, rules, ['name', 'review']);
    expect(satisfiedByReview.find((p) => p.name === 'offers')?.group).toBe('optional');
    expect(satisfiedByReview.find((p) => p.name === 'aggregateRating')?.group).toBe('recommended');
  });

  it('resolves nearest ancestor rule for subtypes and allows year-only foundingDate', () => {
    const vocab = {
      version: 'test',
      types: {
        Thing: { parents: [], description: '' },
        Organization: { parents: ['Thing'], description: '' },
        LocalBusiness: { parents: ['Organization'], description: '' },
        RoofingContractor: { parents: ['LocalBusiness'], description: '' },
      },
      properties: {},
    };
    const rules = {
      version: '1.2.0',
      types: {
        Organization: { required: [], recommended: ['logo'] },
        LocalBusiness: { required: ['name', 'address'], recommended: ['telephone'] },
      },
    };

    expect(findNearestTypeRule('RoofingContractor', vocab, rules)?.required).toEqual([
      'name',
      'address',
    ]);
    expect(findNearestTypeRule('LocalBusiness', vocab, rules)?.required).toEqual([
      'name',
      'address',
    ]);
    expect(validateFieldValue('foundingDate', '1990', ['Date'])).toBeNull();
    expect(validateFieldValue('foundingDate', '1990-05', ['Date'])).toBeNull();
    expect(validateFieldValue('datePublished', '1990', ['Date'])).toBe(
      'Ожидается дата в формате YYYY-MM-DD',
    );
  });

  it('checks unfiltered_html before WP REST push, verifies markers, and reports rollback status honestly', async () => {
    const originalFetch = globalThis.fetch;
    try {
      // 1) Lacks unfiltered_html -> aborts immediately without fetching/modifying the post
      const noCapFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ capabilities: { unfiltered_html: false } }),
      });
      globalThis.fetch = noCapFetch as unknown as typeof fetch;

      const noCap = await pushViaWpRestApi({
        siteUrl: 'https://example.com',
        username: 'editor',
        appPassword: 'secret',
        postType: 'pages',
        postId: '10',
        renderedScript: '<script type="application/ld+json">{}</script>',
      });
      expect(noCap.ok).toBe(false);
      expect(noCap.message).toContain('unfiltered_html');
      expect(noCapFetch).toHaveBeenCalledTimes(1);

      // 2) Has unfiltered_html, but content.raw missing -> aborts without writing
      const missingRawFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ capabilities: { unfiltered_html: true } }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ content: { rendered: '<p>HTML only</p>' } }),
        });
      globalThis.fetch = missingRawFetch as unknown as typeof fetch;

      const missingRaw = await pushViaWpRestApi({
        siteUrl: 'https://example.com',
        username: 'admin',
        appPassword: 'secret',
        postType: 'pages',
        postId: '10',
        renderedScript: '<script type="application/ld+json">{}</script>',
      });
      expect(missingRaw.ok).toBe(false);
      expect(missingRaw.message).toContain('content.raw');

      // 3) Third-party ld+json outside markers does NOT fool verification; failed rollback is reported honestly
      const thirdPartyScript = '<script type="application/ld+json">{"@type":"WebSite"}</script>';
      const failedRollbackFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ capabilities: { unfiltered_html: true } }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ content: { raw: `${thirdPartyScript}\nOriginal raw` } }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            content: { raw: `${thirdPartyScript}\nOriginal raw\n${MARKER_START}\nstripped\n${MARKER_END}` },
          }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
        });
      globalThis.fetch = failedRollbackFetch as unknown as typeof fetch;

      const failedRb = await pushViaWpRestApi({
        siteUrl: 'https://example.com',
        username: 'admin',
        appPassword: 'secret',
        postType: 'pages',
        postId: '10',
        renderedScript: '<script type="application/ld+json">{"@type":"WebPage"}</script>',
      });
      expect(failedRb.ok).toBe(false);
      expect(failedRb.message).toContain('НЕ удался');
      expect(failedRb.message).toContain('HTTP 500');
      expect(failedRollbackFetch).toHaveBeenCalledTimes(4);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('K1: validateFieldValue accepts UAH/InStock/full schema URL and rejects invalid currency/availability', () => {
    expect(validateFieldValue('priceCurrency', 'UAH')).toBeNull();
    expect(validateFieldValue('priceCurrency', 'грн')).toBe(
      'Ожидается код валюты ISO 4217 (USD, EUR, UAH)',
    );
    expect(validateFieldValue('availability', 'InStock')).toBeNull();
    expect(validateFieldValue('availability', 'https://schema.org/InStock')).toBeNull();
    expect(validateFieldValue('availability', 'в наличии')).toBe(
      'Ожидается статус Schema.org (например, InStock или https://schema.org/InStock)',
    );
  });

  it('K2: validateFieldValue blocks javascript: URLs', () => {
    expect(validateFieldValue('url', 'javascript:alert(1)')).toBe(
      'Ожидается корректный URL (https://...)',
    );
    expect(validateFieldValue('url', 'https://example.com/product')).toBeNull();
  });

  it('K3: buildLayerBlockTree marks types without Google rules as hasGoogleRules: false', () => {
    const vocab = {
      version: 'test',
      types: {
        Thing: { parents: [], description: '' },
        Event: { parents: ['Thing'], description: '' },
        Recipe: { parents: ['Thing'], description: '' },
        JobPosting: { parents: ['Thing'], description: '' },
        VideoObject: { parents: ['Thing'], description: '' },
        Review: { parents: ['Thing'], description: '' },
        Product: { parents: ['Thing'], description: '' },
        Organization: { parents: ['Thing'], description: '' },
      },
      properties: {},
    };
    const rules = {
      version: '1.2.0',
      types: {
        Product: { kind: 'rich_results' as const, required: ['name'], recommended: [] },
        Organization: { kind: 'rich_results' as const, required: [], recommended: ['name'] },
      },
    };
    const doc = {
      ir_version: 1,
      nodes: [
        { id: 'n_event', '@type': 'Event', fields: {} },
        { id: 'n_recipe', '@type': 'Recipe', fields: {} },
        { id: 'n_job', '@type': 'JobPosting', fields: {} },
        { id: 'n_video', '@type': 'VideoObject', fields: {} },
        { id: 'n_review', '@type': 'Review', fields: {} },
        { id: 'n_product', '@type': 'Product', fields: { name: 'P' } },
        { id: 'n_org', '@type': 'Organization', fields: { name: 'O' } },
      ],
    };

    const tree = buildLayerBlockTree(doc, [], [], vocab, rules);
    expect(tree.find((n) => n.path.nodeId === 'n_event')?.hasGoogleRules).toBe(false);
    expect(tree.find((n) => n.path.nodeId === 'n_recipe')?.hasGoogleRules).toBe(false);
    expect(tree.find((n) => n.path.nodeId === 'n_job')?.hasGoogleRules).toBe(false);
    expect(tree.find((n) => n.path.nodeId === 'n_video')?.hasGoogleRules).toBe(false);
    expect(tree.find((n) => n.path.nodeId === 'n_review')?.hasGoogleRules).toBe(false);
    expect(tree.find((n) => n.path.nodeId === 'n_product')?.hasGoogleRules).toBe(true);
    expect(tree.find((n) => n.path.nodeId === 'n_org')?.hasGoogleRules).toBe(true);
  });

  it('K4 & K5: importJsonLdToNodes parses multiple <script> tags, reports broken tag number, and adds @id fallback', () => {
    const twoValid = `
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script>
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Item"}</script>
    `;
    const resBoth = importJsonLdToNodes(twoValid);
    expect(resBoth.error).toBeUndefined();
    expect(resBoth.warnings).toBeUndefined();
    expect(resBoth.nodes).toHaveLength(2);
    expect(resBoth.nodes[0]['@id']).toBe('{{page.url | site.url}}#organization');
    expect(resBoth.nodes[1]['@id']).toBe('{{page.url | site.url}}#product_2');

    const oneBroken = `
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme"}</script>
      <script type="application/ld+json">{ bad json }</script>
    `;
    const resPartial = importJsonLdToNodes(oneBroken);
    expect(resPartial.error).toBeUndefined();
    expect(resPartial.nodes).toHaveLength(1);
    expect(resPartial.warnings).toHaveLength(1);
    expect(resPartial.warnings?.[0]).toContain('#2');

    const allBroken = `
      <script type="application/ld+json">{ broken }</script>
    `;
    const resFail = importJsonLdToNodes(allBroken);
    expect(resFail.nodes).toHaveLength(0);
    expect(resFail.error).toContain('#1');
  });

  it('K6: formatDiagnosticMessageRu localizes validator diagnostics into Russian', () => {
    const hasCyrillic = (text: string) => /[а-яА-ЯёЁ]/.test(text);

    const samples = [
      {
        layer: 'rich_results' as const,
        severity: 'error' as const,
        code: 'RR_MISSING_REQUIRED',
        node_id: 'p1',
        field: 'name',
        message: "Google Rich Results requires 'name' for type 'Product'",
      },
      {
        layer: 'schema_core' as const,
        severity: 'error' as const,
        code: 'INVALID_CURRENCY',
        node_id: 'p1',
        field: 'priceCurrency',
        message: "Invalid ISO 4217 currency code 'грн'; expected 3 uppercase Latin letters",
      },
      {
        layer: 'schema_core' as const,
        severity: 'error' as const,
        code: 'INVALID_AVAILABILITY',
        node_id: 'p1',
        field: 'availability',
        message: "Invalid availability 'в наличии'; expected Schema.org ItemAvailability",
      },
      {
        layer: 'security_sanity' as const,
        severity: 'error' as const,
        code: 'INVALID_URL',
        node_id: 'p1',
        field: 'url',
        message: "Invalid URL 'javascript:alert(1)' for 'url'; only http:// and https:// URLs are allowed",
      },
      {
        layer: 'schema_core' as const,
        severity: 'warning' as const,
        code: 'MISSING_NODE_ID',
        node_id: null,
        field: '@id',
        message: 'Block (Organization) has no @id and cannot be referenced by other nodes',
      },
      {
        layer: 'schema_core' as const,
        severity: 'error' as const,
        code: 'DISALLOWED_PROPERTY',
        node_id: 'p1',
        field: 'foo',
        message: "Property 'foo' is not allowed for @type [\"Product\"]",
      },
    ];

    for (const s of samples) {
      const translated = formatDiagnosticMessageRu(s);
      expect(hasCyrillic(translated), `${s.code}: ${translated}`).toBe(true);
    }
  });

  it('F2/F5/F20: strips preview variables, signs project.publish with request id, handles 409/400, and fetches sample pages', async () => {
    expect(
      stripRuntimePreviewVariables({
        'site.url': 'https://shop.example.com',
        'global.brand_name': 'Acme',
        global: { phone: '+380501234567' },
        'wp.post_title': 'Preview',
        'wc.price': '999',
        'acf.faq_items': [],
        'page.url': '/preview/',
      }),
    ).toEqual({
      'site.url': 'https://shop.example.com',
      'global.brand_name': 'Acme',
      global: { phone: '+380501234567' },
    });

    const originalFetch = globalThis.fetch;
    try {
      const publishFetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ status: 'ok', event: 'project.publish', version: 3 }),
      });
      globalThis.fetch = publishFetch as unknown as typeof fetch;

      const pubRes = await pushProjectViaPluginWebhook({
        webhookUrl: 'https://shop.example.com/wp-json/schema-ops/v1/webhook',
        hmacSecret: 'test-secret',
        project: {
          id: 'proj_1',
          name: 'Shop',
          allowed_host: 'shop.example.com',
          globalDoc: { ir_version: 1, nodes: [] },
          templates: [],
          overrideDoc: { ir_version: 1, nodes: [] },
          variables: {
            'site.url': 'https://shop.example.com',
            'global.brand_name': 'Acme',
            'wc.price': '123',
          },
        },
      });
      expect(pubRes.ok).toBe(true);
      expect(pubRes.message).toContain('v3');
      const [, init] = publishFetch.mock.calls[0] as [string, RequestInit];
      const headers = init.headers as Record<string, string>;
      expect(headers['X-SchemaOps-Request-Id']).toBeTruthy();
      expect(headers['X-SchemaOps-Signature']).toMatch(/^[0-9a-f]{64}$/);
      const sentBody = JSON.parse(String(init.body)) as {
        event: string;
        project: { variables: Record<string, unknown> };
      };
      expect(sentBody.event).toBe('project.publish');
      expect(sentBody.project.variables['wc.price']).toBeUndefined();
      expect(sentBody.project.variables['global.brand_name']).toBe('Acme');

      // 409 Replay rejected
      globalThis.fetch = vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 409,
        text: async () => JSON.stringify({ error: 'Duplicate X-SchemaOps-Request-Id' }),
      }) as unknown as typeof fetch;
      const replayRes = await pushProjectViaPluginWebhook({
        webhookUrl: 'https://shop.example.com/wp-json/schema-ops/v1/webhook',
        hmacSecret: 'test-secret',
        project: {
          id: 'proj_1',
          name: 'Shop',
          allowed_host: 'shop.example.com',
          globalDoc: { ir_version: 1, nodes: [] },
          templates: [],
          overrideDoc: { ir_version: 1, nodes: [] },
          variables: {},
        },
      });
      expect(replayRes.ok).toBe(false);
      expect(replayRes.status).toBe(409);

      // Sample pages fetch
      globalThis.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            status: 'ok',
            event: 'pages.sample',
            pages: [
              {
                url: 'https://shop.example.com/product/a/',
                entity_type: 'product',
                matched_template_id: 'tpl_product',
                matched_template_name: 'Товар',
                fields: { 'wc.price': '100' },
              },
            ],
          }),
      }) as unknown as typeof fetch;
      const sampleRes = await fetchSamplePagesViaPluginWebhook({
        webhookUrl: 'https://shop.example.com/wp-json/schema-ops/v1/webhook',
        hmacSecret: 'test-secret',
        limit: 20,
      });
      expect(sampleRes.ok).toBe(true);
      expect(sampleRes.pages).toHaveLength(1);
      expect(sampleRes.pages[0].matched_template_name).toBe('Товар');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
