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
    badgeClass: 'bg-notion-blue-bg text-notion-blue border border-notion-blue-border',
    activeTabClass: 'bg-notion-blue-bg text-notion-blue border border-notion-blue-border',
    dotClass: 'bg-notion-blue',
    cardBorderClass: 'border-notion-blue-border bg-notion-blue-bg/50',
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
    badgeClass: 'bg-notion-purple-bg text-notion-purple border border-notion-purple-border',
    activeTabClass: 'bg-notion-purple-bg text-notion-purple border border-notion-purple-border',
    dotClass: 'bg-notion-purple',
    cardBorderClass: 'border-notion-purple-border bg-notion-purple-bg/50',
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
    badgeClass: 'bg-notion-amber-bg text-notion-amber border border-notion-amber-border',
    activeTabClass: 'bg-notion-amber-bg text-notion-amber border border-notion-amber-border',
    dotClass: 'bg-notion-amber',
    cardBorderClass: 'border-notion-amber-border bg-notion-amber-bg/50',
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
    badgeClass: 'bg-notion-green-bg text-notion-green border border-notion-green-border',
    activeTabClass: 'bg-notion-green-bg text-notion-green border border-notion-green-border',
    dotClass: 'bg-notion-green',
    cardBorderClass: 'border-notion-green-border bg-notion-green-bg/50',
  },
};
