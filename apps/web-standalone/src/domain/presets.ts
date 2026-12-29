import type { BlueprintPreset } from './types';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function replaceHostDeep<T>(value: T, fromHost: string, toHost: string): T {
  const from = fromHost.trim();
  const to = toHost.trim();
  if (!from || !to || from.toLowerCase() === to.toLowerCase()) {
    return value;
  }

  const re = new RegExp(escapeRegExp(from), 'gi');

  const visit = (node: unknown): unknown => {
    if (typeof node === 'string') {
      return node.replace(re, to);
    }
    if (Array.isArray(node)) {
      return node.map(visit);
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        out[k] = visit(v);
      }
      return out;
    }
    return node;
  };

  return visit(value) as T;
}

export const BLUEPRINT_PRESETS: BlueprintPreset[] = [
  {
    id: 'ecommerce-product-faq',
    name: 'E-Commerce Product + FAQ',
    description: 'Organization (Global) → Product + FAQPage ($repeat) → URL Override',
    baseHost: 'shop.example.com',
    isPaginated: false,
    previousPrice: 480,
    global: {
      ir_version: 1,
      nodes: [
        {
          id: 'node_org',
          '@id': '{{site.url}}/#organization',
          '@type': 'Organization',
          fields: {
            name: '{{global.brand_name}}',
            url: '{{site.url}}/',
            telephone: '{{global.phone}}',
            logo: '{{site.url}}/assets/logo.png',
            sameAs: ['https://t.me/agency_shop'],
          },
        },
      ],
    },
    template: {
      ir_version: 1,
      nodes: [
        {
          id: 'node_product',
          '@id': '{{page.url}}#product',
          '@type': 'Product',
          fields: {
            name: '{{wc.title | wp.post_title}} — {{global.brand_name}}',
            description:
              'Закажите {{wp.post_title}}: {{wp.post_excerpt}} Гарантия качества от {{global.brand_name}}.',
            image: '{{wp.featured_image}}',
            sku: 'SKU-{{wc.sku}}',
            url: 'https://shop.example.com/products/seo-audit-pro/',
            brand: { '@id': '{{site.url}}/#organization' },
            offers: {
              '@type': 'Offer',
              price: '{{wc.sale_price | wc.price | "0"}}',
              priceCurrency: '{{wc.currency | global.currency | "USD"}}',
              availability: 'https://schema.org/InStock',
              url: '{{page.url}}',
            },
          },
        },
        {
          id: 'node_faq',
          '@id': '{{page.url}}#faq',
          '@type': 'FAQPage',
          $if: 'acf.faq_items',
          fields: {
            mainEntity: {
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
        },
      ],
    },
    overrideDoc: {
      ir_version: 1,
      nodes: [
        {
          id: 'node_org',
          fields: {
            sameAs: {
              $merge: 'append',
              items: ['https://www.linkedin.com/company/agency-shop'],
            },
          },
        },
      ],
    },
    templates: [
      {
        id: 'tpl_product',
        name: 'Товар',
        matchRule: 'post_type = product',
        doc: {
          ir_version: 1,
          nodes: [
            {
              id: 'node_product',
              '@id': '{{page.url}}#product',
              '@type': 'Product',
              fields: {
                name: '{{wc.title | wp.post_title}} — {{global.brand_name}}',
                description:
                  'Закажите {{wp.post_title}}: {{wp.post_excerpt}} Гарантия качества от {{global.brand_name}}.',
                image: '{{wp.featured_image}}',
                sku: 'SKU-{{wc.sku}}',
                url: 'https://shop.example.com/products/seo-audit-pro/',
                brand: { '@id': '{{site.url}}/#organization' },
                offers: {
                  '@type': 'Offer',
                  price: '{{wc.sale_price | wc.price | "0"}}',
                  priceCurrency: '{{wc.currency | global.currency | "USD"}}',
                  availability: 'https://schema.org/InStock',
                  url: '{{page.url}}',
                },
              },
            },
            {
              id: 'node_faq',
              '@id': '{{page.url}}#faq',
              '@type': 'FAQPage',
              $if: 'acf.faq_items',
              fields: {
                mainEntity: {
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
            },
          ],
        },
      },
      {
        id: 'tpl_employee',
        name: 'Сотрудник',
        matchRule: 'post_type = employee',
        doc: {
          ir_version: 1,
          nodes: [
            {
              id: 'node_person',
              '@id': '{{page.url}}#person',
              '@type': 'Person',
              fields: {
                name: '{{wp.author_name | wp.post_title}}',
                description: '{{wp.post_excerpt}}',
                url: '{{page.url}}',
                image: '{{wp.featured_image}}',
                email: 'team@shop.example.com',
                telephone: '{{global.phone}}',
              },
            },
          ],
        },
      },
    ],
    variables: {
      'site.url': 'https://shop.example.com',
      'page.url': '/products/seo-audit-pro/?utm_source=google',
      'global.brand_name': 'Agency Commerce',
      'global.phone': '+38 (050) 123-45-67',
      'global.currency': 'USD',
      'wp.post_title': 'Технический SEO-аудит Pro',
      'wp.post_excerpt': 'Полный аудит Core Web Vitals, индексации и Schema.org.',
      'wp.featured_image': 'https://shop.example.com/uploads/audit-pro.webp',
      'wc.sku': 'SEO-AUDIT-01',
      'wc.sale_price': '',
      'wc.price': '450,00',
      'wc.currency': 'usd',
      'wp.author_name': 'Алексей Коваленко',
      'acf.faq_items': [
        {
          question: 'Сколько длится аудит?',
          answer: 'От 5 до 7 рабочих дней в зависимости от размера сайта.',
        },
        {
          question: 'Что входит в отчёт?',
          answer: 'Чек-лист приоритетов, готовые ТЗ для разработчиков и валидация JSON-LD.',
        },
      ],
    },
  },
  {
    id: 'local-business-service',
    name: 'LocalBusiness + Service',
    description: 'Локальная компания + Услуга + Хлебные крошки',
    baseHost: 'studio.example.com',
    isPaginated: false,
    previousPrice: null,
    global: {
      ir_version: 1,
      nodes: [
        {
          id: 'node_local',
          '@id': '{{site.url}}/#localbusiness',
          '@type': 'LocalBusiness',
          fields: {
            name: '{{global.brand_name}}',
            url: '{{site.url}}/',
            telephone: '{{global.phone}}',
            priceRange: '$$',
            address: {
              '@type': 'PostalAddress',
              streetAddress: 'ул. Крещатик, 22',
              addressLocality: 'Киев',
              addressCountry: 'UA',
            },
          },
        },
      ],
    },
    template: {
      ir_version: 1,
      nodes: [
        {
          id: 'node_service',
          '@id': '{{page.url}}#service',
          '@type': 'Service',
          fields: {
            name: '{{wp.post_title}}',
            serviceType: 'Technical SEO & Schema Ops',
            provider: { '@id': '{{site.url}}/#localbusiness' },
            description: '{{wp.post_excerpt}}',
          },
        },
        {
          id: 'node_breadcrumbs',
          '@id': '{{page.url}}#breadcrumbs',
          '@type': 'BreadcrumbList',
          fields: {
            itemListElement: {
              $repeat: {
                source: 'wp.breadcrumbs',
                on_invalid: 'skip_warn',
                template: {
                  '@type': 'ListItem',
                  position: '{{item.position}}',
                  name: '{{item.name}}',
                  item: '{{item.url}}',
                },
              },
            },
          },
        },
      ],
    },
    overrideDoc: {
      ir_version: 1,
      nodes: [],
    },
    templates: [
      {
        id: 'tpl_service',
        name: 'Услуга',
        matchRule: 'post_type = service',
        doc: {
          ir_version: 1,
          nodes: [
            {
              id: 'node_service',
              '@id': '{{page.url}}#service',
              '@type': 'Service',
              fields: {
                name: '{{wp.post_title}}',
                serviceType: 'Technical SEO & Schema Ops',
                provider: { '@id': '{{site.url}}/#localbusiness' },
                description: '{{wp.post_excerpt}}',
              },
            },
            {
              id: 'node_breadcrumbs',
              '@id': '{{page.url}}#breadcrumbs',
              '@type': 'BreadcrumbList',
              fields: {
                itemListElement: {
                  $repeat: {
                    source: 'wp.breadcrumbs',
                    on_invalid: 'skip_warn',
                    template: {
                      '@type': 'ListItem',
                      position: '{{item.position}}',
                      name: '{{item.name}}',
                      item: '{{item.url}}',
                    },
                  },
                },
              },
            },
          ],
        },
      },
    ],
    variables: {
      'site.url': 'https://studio.example.com',
      'page.url': 'https://studio.example.com/services/schema-implementation/',
      'global.brand_name': 'Digital Studio Kyiv',
      'global.phone': '+38 044 555 01 99',
      'wp.post_title': 'Внедрение структурированных данных Schema.org',
      'wp.post_excerpt': 'Проектирование графа сущностей и контроль качества в проде.',
      'wp.breadcrumbs': [
        { name: 'Главная', url: 'https://studio.example.com/' },
        { name: 'Услуги', url: 'https://studio.example.com/services/' },
        { name: 'Schema.org', url: 'https://studio.example.com/services/schema-implementation/' },
      ],
    },
  },
  {
    id: 'blog-posting',
    name: 'BlogPosting + WebSite',
    description: 'Статья блога с автором, датой и поиском по сайту',
    baseHost: 'blog.example.com',
    isPaginated: false,
    previousPrice: null,
    global: {
      ir_version: 1,
      nodes: [
        {
          id: 'node_org',
          '@id': '{{site.url}}/#organization',
          '@type': 'Organization',
          fields: {
            name: '{{global.brand_name}}',
            url: '{{site.url}}/',
            logo: '{{site.url}}/logo.svg',
          },
        },
        {
          id: 'node_website',
          '@id': '{{site.url}}/#website',
          '@type': 'WebSite',
          fields: {
            name: '{{global.brand_name}}',
            url: '{{site.url}}/',
            inLanguage: 'ru',
          },
        },
      ],
    },
    template: {
      ir_version: 1,
      nodes: [
        {
          id: 'node_article',
          '@id': '{{page.url}}#article',
          '@type': 'BlogPosting',
          fields: {
            headline: '{{wp.post_title}}',
            image: '{{wp.featured_image}}',
            datePublished: '{{wp.post_date}}',
            dateModified: '{{wp.post_modified}}',
            author: {
              '@type': 'Person',
              name: '{{wp.author_name}}',
            },
            publisher: { '@id': '{{site.url}}/#organization' },
          },
        },
      ],
    },
    overrideDoc: {
      ir_version: 1,
      nodes: [],
    },
    templates: [
      {
        id: 'tpl_blog',
        name: 'Статья блога',
        matchRule: 'post_type = post',
        doc: {
          ir_version: 1,
          nodes: [
            {
              id: 'node_article',
              '@id': '{{page.url}}#article',
              '@type': 'BlogPosting',
              fields: {
                headline: '{{wp.post_title}}',
                image: '{{wp.featured_image}}',
                datePublished: '{{wp.post_date}}',
                dateModified: '{{wp.post_modified}}',
                author: {
                  '@type': 'Person',
                  name: '{{wp.author_name}}',
                },
                publisher: { '@id': '{{site.url}}/#organization' },
              },
            },
          ],
        },
      },
    ],
    variables: {
      'site.url': 'https://blog.example.com',
      'page.url': 'https://blog.example.com/guides/json-ld-architecture/',
      'global.brand_name': 'Schema Engineering Blog',
      'wp.post_title': 'Почему агентству нужен единый граф Schema.org',
      'wp.featured_image': 'https://blog.example.com/media/graph-cover.png',
      'wp.post_date': '2026-12-10 09:30:00Z',
      'wp.post_modified': '2026-12-11T12:00:00Z',
      'wp.author_name': 'Алексей Коваленко',
    },
  },
];
