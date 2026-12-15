import { describe, expect, it } from 'vitest';
import { buildLayerBlockTree } from '../domain/blockTree';
import { getFieldHint } from '../domain/fieldHints';
import { importJsonLdToNodes } from '../domain/importJsonLd';
import { BLUEPRINT_PRESETS } from '../domain/presets';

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
});
