import type { EditorTab } from './types';

export interface LayerMeta {
  id: EditorTab;
  step: number | null;
  color: 'sky' | 'indigo' | 'amber' | 'emerald';
  title: string;
  subtitle: string;
  shortHint: string;
  detailedDesc: string;
  example: string;
  badgeClass: string;
  activeTabClass: string;
  dotClass: string;
  cardBorderClass: string;
}

export const LAYER_META: Record<EditorTab, LayerMeta> = {
  global: {
    id: 'global',
    step: 1,
    color: 'sky',
    title: 'Global',
    subtitle: 'Весь сайт',
    shortHint: 'База бренда для всех страниц сайта (Organization, WebSite, контакты).',
    detailedDesc:
      'Общие сущности всего проекта с постоянными @id. Наследуются на все страницы и не дублируются — шаблоны просто ссылаются на них по @id.',
    example: 'Organization с телефоном и логотипом — задаётся один раз и подключается по @id.',
    badgeClass: 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/35',
    activeTabClass: 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40',
    dotClass: 'bg-sky-400',
    cardBorderClass: 'border-sky-500/30 bg-sky-500/5',
  },
  template: {
    id: 'template',
    step: 2,
    color: 'indigo',
    title: 'Template',
    subtitle: 'Тип страниц',
    shortHint: 'Каркас для всех страниц одного типа с переменными {{...}} и циклами.',
    detailedDesc:
      'Переиспользуемая структура разметки для всех товаров, статей или услуг. Правка шаблона обновляет сразу все привязанные URL, не затирая ручные Override-поля.',
    example: 'Product + Offer с {{wc.price}} — правка обновляет все товары сразу.',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/35',
    activeTabClass: 'bg-indigo-600/20 text-indigo-200 ring-1 ring-indigo-500/40',
    dotClass: 'bg-indigo-400',
    cardBorderClass: 'border-indigo-500/30 bg-indigo-500/5',
  },
  override: {
    id: 'override',
    step: 3,
    color: 'amber',
    title: 'Override',
    subtitle: 'Этот URL',
    shortHint: 'Точечные правки только для одной страницы поверх Global и Template.',
    detailedDesc:
      'Локальное переопределение полей, добавление узлов (например, FAQPage) или отключение/удаление поля ($unset) на конкретном URL без изменения общего шаблона.',
    example: 'Добавить FAQPage, поменять поле или скрыть его через $unset, не ломая шаблон.',
    badgeClass: 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/35',
    activeTabClass: 'bg-amber-500/15 text-amber-200 ring-1 ring-amber-500/40',
    dotClass: 'bg-amber-400',
    cardBorderClass: 'border-amber-500/30 bg-amber-500/5',
  },
  variables: {
    id: 'variables',
    step: null,
    color: 'emerald',
    title: 'Variables',
    subtitle: 'Данные URL',
    shortHint: 'Тестовые поля с сайта (WP/WC/ACF) для проверки подстановки до публикации.',
    detailedDesc:
      'Симуляция реальных данных страницы, которые в продакшене приходят от коннектора (WordPress, WooCommerce, ACF или Edge). Используется для Live Variable Preview.',
    example: 'wp.post_title, wc.price, acf.faq_items — в проде приходят от коннектора.',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35',
    activeTabClass: 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/40',
    dotClass: 'bg-emerald-400',
    cardBorderClass: 'border-emerald-500/30 bg-emerald-500/5',
  },
};
