import { describe, expect, it } from 'vitest';
import { buildLayerBlockTree } from '../domain/blockTree';
import { getFieldHint } from '../domain/fieldHints';
import { importJsonLdToNodes } from '../domain/importJsonLd';
import { BLUEPRINT_PRESETS, replaceHostDeep } from '../domain/presets';
import type { ConnectorDiscovery } from '../domain/types';
import {
  buildDiscoveryVariableGroups,
  buildMatchRuleSuggestions,
  mergeArrayVariablesWithDiscovery,
} from '../domain/vocabHelpers';

describe('User Scenarios — Frontend Domain Logic', () => {
  it('validates all BLUEPRINT_PRESETS have valid global/template structures and variables', () => {
    expect(BLUEPRINT_PRESETS.length).toBeGreaterThanOrEqual(3);

    for (const preset of BLUEPRINT_PRESETS) {
      expect(preset.id.trim().length).toBeGreaterThan(0);
      expect(preset.name.trim().length).toBeGreaterThan(0);
      expect(preset.baseHost.trim().length).toBeGreaterThan(0);

      expect(preset.global.ir_version).toBe(1);
      expect(preset.global.nodes.length).toBeGreaterThan(0);
      for (const node of preset.global.nodes) {
        expect(node.id.trim().length).toBeGreaterThan(0);
        expect(node['@type']).toBeDefined();
        expect(typeof node.fields).toBe('object');
      }

      expect(preset.template.ir_version).toBe(1);
      expect(preset.template.nodes.length).toBeGreaterThan(0);
      for (const node of preset.template.nodes) {
        expect(node.id.trim().length).toBeGreaterThan(0);
        expect(node['@type']).toBeDefined();
        expect(typeof node.fields).toBe('object');
      }

      expect(preset.overrideDoc.ir_version).toBe(1);
      expect(Array.isArray(preset.overrideDoc.nodes)).toBe(true);

      expect(preset.templates).toBeDefined();
      if (preset.templates) {
        expect(preset.templates.length).toBeGreaterThan(0);
        for (const tpl of preset.templates) {
          expect(tpl.id.trim().length).toBeGreaterThan(0);
          expect(tpl.matchRule.trim().length).toBeGreaterThan(0);
          expect(tpl.doc.ir_version).toBe(1);
          expect(tpl.doc.nodes.length).toBeGreaterThan(0);
        }
      }

      expect(typeof preset.variables['site.url']).toBe('string');
      expect(typeof preset.variables['page.url']).toBe('string');
      expect(typeof preset.variables['global.brand_name']).toBe('string');
    }
  });

  it('buildBlockTree builds nested Product -> offers, FAQPage -> $repeat mainEntity -> acceptedAnswer, and @id link badges', () => {
    const ecommercePreset = BLUEPRINT_PRESETS.find((p) => p.id === 'ecommerce-product-faq');
    expect(ecommercePreset).toBeDefined();
    if (!ecommercePreset) return;

    const tree = buildLayerBlockTree(ecommercePreset.template, [], [ecommercePreset.global]);
    expect(tree).toHaveLength(2);

    const productNode = tree.find((n) => n.schemaType === 'Product');
    expect(productNode).toBeDefined();
    expect(productNode?.kind).toBe('root');

    const brandChild = productNode?.children.find((c) => c.fieldKey === 'brand');
    expect(brandChild).toBeDefined();
    expect(brandChild?.kind).toBe('id_ref');
    expect(brandChild?.targetIdRef).toBe('{{site.url}}/#organization');

    const offersChild = productNode?.children.find((c) => c.fieldKey === 'offers');
    expect(offersChild).toBeDefined();
    expect(offersChild?.kind).toBe('object');
    expect(offersChild?.schemaType).toBe('Offer');

    const faqNode = tree.find((n) => n.schemaType === 'FAQPage');
    expect(faqNode).toBeDefined();
    expect(faqNode?.kind).toBe('root');

    const mainEntityChild = faqNode?.children.find((c) => c.fieldKey === 'mainEntity');
    expect(mainEntityChild).toBeDefined();
    expect(mainEntityChild?.kind).toBe('repeat');
    expect(mainEntityChild?.schemaType).toBe('$repeat → Question');

    const acceptedAnswerChild = mainEntityChild?.children.find(
      (c) => c.fieldKey === 'acceptedAnswer',
    );
    expect(acceptedAnswerChild).toBeDefined();
    expect(acceptedAnswerChild?.kind).toBe('object');
    expect(acceptedAnswerChild?.schemaType).toBe('Answer');
  });

  it('importJsonLdToNodes converts a real @graph JSON-LD document into IR nodes', () => {
    const rawHtml = `
      <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "Organization",
            "@id": "https://shop.example.com/#organization",
            "name": "Agency Commerce",
            "url": "https://shop.example.com/"
          },
          {
            "@type": "Product",
            "@id": "https://shop.example.com/products/audit/#product",
            "name": "SEO Audit Pro",
            "brand": { "@id": "https://shop.example.com/#organization" },
            "offers": {
              "@type": "Offer",
              "price": "450",
              "priceCurrency": "USD"
            }
          }
        ]
      }
      </script>
    `;

    const result = importJsonLdToNodes(rawHtml);
    expect(result.error).toBeUndefined();
    expect(result.nodes).toHaveLength(2);

    const [orgNode, productNode] = result.nodes;
    expect(orgNode.id).toBe('imported_organization_1');
    expect(orgNode['@type']).toBe('Organization');
    expect(orgNode['@id']).toBe('https://shop.example.com/#organization');
    expect(orgNode.fields.name).toBe('Agency Commerce');
    expect(orgNode.fields['@context']).toBeUndefined();

    expect(productNode.id).toBe('imported_product_2');
    expect(productNode['@type']).toBe('Product');
    expect(productNode['@id']).toBe('https://shop.example.com/products/audit/#product');
    expect(productNode.fields.name).toBe('SEO Audit Pro');
    expect(productNode.fields.offers).toEqual({
      '@type': 'Offer',
      price: '450',
      priceCurrency: 'USD',
    });
  });

  it('fieldHints returns Russian hints for core schema properties (name, price, headline, telephone, etc.)', () => {
    const hasCyrillic = (text: string) => /[а-яА-ЯёЁ]/.test(text);

    const productName = getFieldHint('name', 'Product');
    expect(hasCyrillic(productName.description)).toBe(true);
    expect(productName.seoNote).toBeDefined();

    const offerPrice = getFieldHint('price', 'Offer');
    expect(hasCyrillic(offerPrice.description)).toBe(true);
    expect(offerPrice.format).toBeDefined();

    const blogHeadline = getFieldHint('headline', 'BlogPosting');
    expect(hasCyrillic(blogHeadline.description)).toBe(true);
    expect(blogHeadline.seoNote).toBeDefined();

    const telephone = getFieldHint('telephone', 'Organization');
    expect(hasCyrillic(telephone.description)).toBe(true);
    expect(telephone.format).toContain('E.164');
    expect(hasCyrillic(telephone.seoNote ?? '')).toBe(true);

    const genericHeadline = getFieldHint('headline');
    expect(hasCyrillic(genericHeadline.description)).toBe(true);

    const customFallback = getFieldHint('customProperty', 'Thing', ['Text']);
    expect(hasCyrillic(customFallback.description)).toBe(true);
  });

  it('replaceHostDeep replaces all blueprint host occurrences across global, templates, overrideDoc, and variables', () => {
    const ecommercePreset = BLUEPRINT_PRESETS.find((p) => p.id === 'ecommerce-product-faq');
    expect(ecommercePreset).toBeDefined();
    if (!ecommercePreset) return;

    const targetHost = 'client-shop.ua';
    const clonedGlobal = replaceHostDeep(ecommercePreset.global, ecommercePreset.baseHost, targetHost);
    const clonedTemplates = replaceHostDeep(
      ecommercePreset.templates ?? [],
      ecommercePreset.baseHost,
      targetHost,
    );
    const clonedOverride = replaceHostDeep(
      ecommercePreset.overrideDoc,
      ecommercePreset.baseHost,
      targetHost,
    );
    const clonedVars = replaceHostDeep(
      ecommercePreset.variables,
      ecommercePreset.baseHost,
      targetHost,
    );

    const serialized = JSON.stringify({
      clonedGlobal,
      clonedTemplates,
      clonedOverride,
      clonedVars,
    });
    expect(serialized).not.toContain('shop.example.com');
    expect(clonedTemplates[0].doc.nodes[0].fields.url).toBe(
      'https://client-shop.ua/products/seo-audit-pro/',
    );
    expect(clonedTemplates[1].doc.nodes[0].fields.email).toBe('team@client-shop.ua');
    expect(clonedVars['wp.featured_image']).toBe('https://client-shop.ua/uploads/audit-pro.webp');
    expect(clonedVars['site.url']).toBe('https://client-shop.ua');
    expect(clonedGlobal.nodes[0]['@id']).toBe('{{site.url}}/#organization');
  });

  it('buildDiscoveryVariableGroups groups WordPress, WooCommerce, and ACF fields and deduplicates keys', () => {
    const discovery: ConnectorDiscovery = {
      site_url: 'http://127.0.0.1:8090/',
      wp_version: '6.7',
      env_type: 'local',
      post_types: [],
      taxonomies: [],
      updated_at: '2026-12-22T10:00:00Z',
      fields: [
        { key: 'acf.faq_items', label: 'FAQ', source: 'acf', value_type: 'array' },
        { key: 'wc.price', label: 'Цена товара (WC)', source: 'woocommerce', value_type: 'number' },
        { key: 'wp.post_title', label: 'Заголовок', source: 'wordpress', value_type: 'string' },
        { key: 'wp.post_title', label: 'Дубликат', source: 'wordpress', value_type: 'string' },
        { key: 'custom.badge', label: 'Бейдж', source: 'yoast', value_type: 'string' },
      ],
    };

    const groups = buildDiscoveryVariableGroups(discovery);
    expect(groups.map((g) => g.source)).toEqual(['wordpress', 'woocommerce', 'acf', 'yoast']);
    expect(groups.map((g) => g.label)).toEqual(['WordPress', 'WooCommerce', 'ACF', 'Yoast']);
    expect(groups[0].fields).toHaveLength(1);
    expect(groups[0].fields[0].label).toBe('Заголовок');
    expect(buildDiscoveryVariableGroups(null)).toEqual([]);
  });

  it('mergeArrayVariablesWithDiscovery appends discovered array fields while preserving existing metadata', () => {
    const base = [{ key: 'wc.variations', count: 3, itemKeys: ['position', 'index', 'sku'] }];
    const discovery: ConnectorDiscovery = {
      site_url: 'http://127.0.0.1:8090/',
      wp_version: '6.7',
      env_type: 'local',
      post_types: [],
      taxonomies: [],
      updated_at: '2026-12-22T10:00:00Z',
      fields: [
        { key: 'wc.variations', label: 'Вариации', source: 'woocommerce', value_type: 'array' },
        { key: 'acf.faq_items', label: 'FAQ', source: 'acf', value_type: 'array' },
        { key: 'wp.post_title', label: 'Заголовок', source: 'wordpress', value_type: 'string' },
      ],
    };

    const merged = mergeArrayVariablesWithDiscovery(base, discovery);
    expect(merged).toEqual([
      { key: 'acf.faq_items', count: 0, itemKeys: ['position', 'index'] },
      { key: 'wc.variations', count: 3, itemKeys: ['position', 'index', 'sku'] },
    ]);
  });

  it('buildMatchRuleSuggestions excludes attachment post type and emits post_type/taxonomy rules', () => {
    const discovery: ConnectorDiscovery = {
      site_url: 'http://127.0.0.1:8090/',
      wp_version: '6.7',
      env_type: 'local',
      updated_at: '2026-12-22T10:00:00Z',
      post_types: [
        { slug: 'post', label: 'Записи', has_archive: false },
        { slug: 'attachment', label: 'Медиафайлы', has_archive: false },
        { slug: 'product', label: 'Товары', has_archive: true },
        { slug: 'product', label: 'Товары дубль', has_archive: true },
      ],
      taxonomies: [
        { slug: 'category', label: 'Рубрики', object_types: ['post'] },
        { slug: 'product_cat', label: 'Категории товаров', object_types: ['product'] },
      ],
      fields: [],
    };

    expect(buildMatchRuleSuggestions(discovery)).toEqual([
      { rule: 'post_type = post', label: 'Записи', kind: 'post_type', hasArchive: false },
      { rule: 'post_type = product', label: 'Товары', kind: 'post_type', hasArchive: true },
      { rule: 'taxonomy = category', label: 'Рубрики', kind: 'taxonomy' },
      { rule: 'taxonomy = product_cat', label: 'Категории товаров', kind: 'taxonomy' },
    ]);
    expect(buildMatchRuleSuggestions(null)).toEqual([]);
  });
});
