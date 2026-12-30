export interface FieldHint {
  description: string;
  format?: string;
  example?: string;
  seoNote?: string;
}

const TYPE_SPECIFIC_HINTS: Record<string, FieldHint> = {
  'Product.name': {
    description: 'Название товара, которое отображается в карточке и расширенных сниппетах Google.',
    format: 'Текст (до 150 символов)',
    example: '{{wc.title | wp.post_title}}',
    seoNote: 'Обязательное поле (Required) для Google Rich Results по товарам.',
  },
  'Product.description': {
    description: 'Краткое описание товара: характеристики, преимущества или состав.',
    format: 'Обычный текст без HTML-тегов',
    example: '{{wp.post_excerpt}}',
    seoNote: 'Рекомендуется Google; повышает релевантность товарного сниппета.',
  },
  'Product.url': {
    description: 'Канонический URL страницы товара.',
    format: 'Абсолютный URL (https://...)',
    example: '{{page.url}}',
  },
  'Offer.price': {
    description: 'Текущая цена товара (без символа валюты).',
    format: 'Число (автонормализация запятой в точку)',
    example: '{{wc.sale_price | wc.price | "0"}}',
    seoNote: 'Обязательно для показа цены в поиске; защита от цены <= 0 и резких скачков.',
  },
  'Offer.priceCurrency': {
    description: 'Валюта цены по стандарту ISO 4217 (3 заглавные буквы).',
    format: 'ISO 4217 (USD, EUR, UAH, RUB)',
    example: '{{wc.currency | global.currency | "USD"}}',
    seoNote: 'Нормализуется в верхний регистр автоматически.',
  },
  'Offer.url': {
    description: 'Прямая ссылка на страницу оформления или покупки этого предложения.',
    format: 'Абсолютный URL',
    example: '{{page.url}}',
  },
  'Organization.name': {
    description: 'Официальное название компании или бренда.',
    format: 'Текст',
    example: '{{global.brand_name}}',
    seoNote: 'Обязательно для Knowledge Graph и связи с брендом товаров/статей.',
  },
  'Organization.url': {
    description: 'Главная страница сайта компании.',
    format: 'Абсолютный URL (https://...)',
    example: '{{site.url}}/',
  },
  'LocalBusiness.name': {
    description: 'Название локальной компании, офиса или точки продаж.',
    format: 'Текст',
    example: '{{global.brand_name}}',
  },
  'Question.name': {
    description: 'Формулировка вопроса в блоке FAQ (как его видит пользователь на странице).',
    format: 'Текст вопроса',
    example: '{{item.question}}',
    seoNote: 'Должен совпадать с видимым текстом вопроса на странице.',
  },
  'BlogPosting.headline': {
    description: 'Заголовок статьи (H1).',
    format: 'Текст (рекомендуется до 110 символов)',
    example: '{{wp.post_title}}',
    seoNote: 'Обязательное поле для расширенных результатов Article / BlogPosting.',
  },
  'ListItem.name': {
    description: 'Текст пункта в хлебных крошках.',
    format: 'Текст',
    example: '{{item.name}}',
  },
  'ListItem.item': {
    description: 'URL страницы, на которую ведёт пункт хлебных крошек.',
    format: 'Абсолютный URL',
    example: '{{item.url}}',
  },
};

const GENERIC_HINTS: Record<string, FieldHint> = {
  name: {
    description: 'Название или заголовок сущности.',
    format: 'Текст',
  },
  description: {
    description: 'Текстовое описание сущности без HTML-разметки.',
    format: 'Текст',
  },
  url: {
    description: 'Канонический веб-адрес сущности. Относительные пути нормализуются от домена проекта.',
    format: 'Абсолютный URL',
    example: '{{page.url}}',
  },
  image: {
    description: 'Основное изображение (фото товара, обложка статьи или ImageObject).',
    format: 'Абсолютный URL изображения (WebP, JPG, PNG)',
    example: '{{wp.featured_image}}',
    seoNote: 'Рекомендуется Google для карточек товаров и статей.',
  },
  sameAs: {
    description: 'Ссылки на официальные профили бренда в соцсетях, мессенджерах, Wikipedia/Wikidata.',
    format: 'Массив URL (в Override удобно дополнять через $merge)',
    example: 'https://t.me/agency_shop',
  },
  mainEntityOfPage: {
    description: 'Ссылка на главную веб-страницу (WebPage/URL), которой посвящена эта сущность.',
    format: 'URL или ссылка @id',
    example: '{{page.url}}',
  },
  potentialAction: {
    description: 'Возможное действие на сайте (например SearchAction для строки поиска в Google).',
    format: 'Вложенный объект Action / SearchAction',
  },
  logo: {
    description: 'Логотип бренда или компании.',
    format: 'Абсолютный URL изображения',
    example: '{{site.url}}/assets/logo.png',
    seoNote: 'Используется Google в карточке компании и сниппетах издателя.',
  },
  telephone: {
    description: 'Контактный телефон компании или точки.',
    format: 'Строка телефона (автонормализация в E.164)',
    example: '{{global.phone}}',
    seoNote: 'Приводится к международному формату +380501234567 до публикации.',
  },
  email: {
    description: 'Контактный адрес электронной почты.',
    format: 'Email',
    example: 'info@example.com',
  },
  address: {
    description: 'Почтовый или физический адрес компании.',
    format: 'Вложенный блок PostalAddress или строка',
  },
  contactPoint: {
    description: 'Контактный канал поддержки, продаж или горячей линии.',
    format: 'Вложенный блок ContactPoint (telephone, contactType)',
    seoNote: 'Рекомендуется Google для типа Organization.',
  },
  contactType: {
    description: 'Назначение контактного канала.',
    format: 'Текст (customer support, sales, technical support)',
    example: 'customer support',
  },
  streetAddress: {
    description: 'Улица, номер дома и офиса.',
    format: 'Текст',
    example: 'ул. Крещатик, 22',
  },
  addressLocality: {
    description: 'Город или населённый пункт.',
    format: 'Текст',
    example: 'Киев',
  },
  addressRegion: {
    description: 'Область, штат или регион.',
    format: 'Текст',
  },
  postalCode: {
    description: 'Почтовый индекс.',
    format: 'Текст',
    example: '01001',
  },
  addressCountry: {
    description: 'Страна (код ISO 3166-1 alpha-2 или название).',
    format: 'Код страны (UA, US, DE)',
    example: 'UA',
  },
  geo: {
    description: 'Географические координаты точки на карте.',
    format: 'Вложенный блок GeoCoordinates (latitude, longitude)',
  },
  latitude: {
    description: 'Географическая широта.',
    format: 'Число или текст',
    example: '50.4501',
  },
  longitude: {
    description: 'Географическая долгота.',
    format: 'Число или текст',
    example: '30.5234',
  },
  openingHoursSpecification: {
    description: 'График работы компании по дням недели.',
    format: 'Вложенный блок OpeningHoursSpecification',
  },
  priceRange: {
    description: 'Условный ценовой диапазон заведения или услуг.',
    format: 'Текст ($, $$, $$$ или диапазон)',
    example: '$$',
  },
  sku: {
    description: 'Уникальный артикул товара (Stock Keeping Unit) в магазине.',
    format: 'Строка артикула',
    example: 'SKU-{{wc.sku}}',
    seoNote: 'Рекомендуется Google для идентификации товарных позиций.',
  },
  brand: {
    description: 'Бренд или производитель товара. Обычно связывается по @id с Organization в Global.',
    format: 'Ссылка @id на Organization/Brand или вложенный объект',
    example: '{{site.url}}/#organization',
    seoNote: 'Позволяет не дублировать данные бренда на каждой странице товара.',
  },
  offers: {
    description: 'Коммерческое предложение: цена, валюта, наличие и ссылка на покупку.',
    format: 'Вложенный блок Offer',
    seoNote: 'Обязателен для отображения цены и статуса «В наличии» в Google.',
  },
  availability: {
    description: 'Статус наличия товара на складе по словарю Schema.org.',
    format: 'URL статуса Schema.org',
    example: 'https://schema.org/InStock',
    seoNote: 'Основные значения: InStock, OutOfStock, PreOrder.',
  },
  aggregateRating: {
    description: 'Сводный рейтинг на основе отзывов пользователей.',
    format: 'Вложенный блок AggregateRating (ratingValue, reviewCount)',
    seoNote: 'Включает звёздочки рейтинга в поисковой выдаче Google.',
  },
  ratingValue: {
    description: 'Средняя оценка товара или услуги (обычно от 1 до 5).',
    format: 'Число',
    example: '4.8',
  },
  reviewCount: {
    description: 'Общее количество отзывов, на которых основан рейтинг.',
    format: 'Целое число',
    example: '24',
  },
  headline: {
    description: 'Главный заголовок статьи или публикации.',
    format: 'Текст',
    example: '{{wp.post_title}}',
  },
  datePublished: {
    description: 'Дата и время первой публикации материала.',
    format: 'ISO 8601 (YYYY-MM-DD или с временем/часовым поясом)',
    example: '{{wp.post_date}}',
    seoNote: 'Автоматически нормализуется в формат ISO 8601.',
  },
  dateModified: {
    description: 'Дата и время последнего существенного обновления.',
    format: 'ISO 8601',
    example: '{{wp.post_modified}}',
    seoNote: 'Помогает поисковикам учитывать актуальность статьи.',
  },
  author: {
    description: 'Автор статьи (персона или организация).',
    format: 'Вложенный блок Person или ссылка @id',
    example: '{{wp.author_name}}',
    seoNote: 'Обязательно для Article / BlogPosting и сигналов E-E-A-T.',
  },
  publisher: {
    description: 'Издатель материала. Обычно ссылается по @id на Organization в слое Global.',
    format: 'Ссылка @id на Organization',
    example: '{{site.url}}/#organization',
  },
  text: {
    description: 'Основной текст ответа или творческой работы.',
    format: 'Текст',
    example: '{{item.answer}}',
  },
  inLanguage: {
    description: 'Язык контента страницы или сайта.',
    format: 'Код языка BCP 47 (ru, en, uk)',
    example: 'ru',
  },
  target: {
    description: 'Шаблон URL поиска для SearchAction.',
    format: 'URL с параметром запроса',
    example: 'https://example.com/?s={search_term_string}',
  },
  'query-input': {
    description: 'Описание обязательного параметра поискового запроса в SearchAction.',
    format: 'required name=search_term_string',
    example: 'required name=search_term_string',
  },
  embedUrl: {
    description: 'URL встраиваемого плеера видео или медиаобъекта.',
    format: 'Абсолютный URL',
  },
  provider: {
    description: 'Компания или специалист, оказывающий услугу.',
    format: 'Ссылка @id или вложенный блок Organization / LocalBusiness / Person',
    example: '{{site.url}}/#localbusiness',
  },
  serviceType: {
    description: 'Категория или тип оказываемой услуги.',
    format: 'Текст',
    example: 'Technical SEO & Schema Ops',
  },
  areaServed: {
    description: 'География оказания услуги или работы службы поддержки.',
    format: 'Текст (страна/город) или Place',
    example: 'UA',
  },
  mainEntity: {
    description: 'Главная сущность страницы (в FAQPage — список вопросов Question через $repeat).',
    format: 'Цикл $repeat по массиву или вложенный узел',
    seoNote: 'Для FAQPage каждый элемент должен содержать Question и acceptedAnswer.',
  },
  acceptedAnswer: {
    description: 'Принятый ответ на вопрос внутри блока Question.',
    format: 'Вложенный блок Answer с полем text',
  },
  itemListElement: {
    description: 'Список элементов (в BreadcrumbList — шаги хлебных крошек ListItem через $repeat).',
    format: 'Цикл $repeat по массиву или список ListItem',
  },
  position: {
    description: 'Порядковый номер элемента в списке (начиная с 1).',
    format: 'Целое число (в $repeat можно {{item.position}})',
    example: '{{item.position}}',
  },
  item: {
    description: 'Ссылка или объект, на который указывает элемент списка ListItem.',
    format: 'Абсолютный URL или объект Thing',
    example: '{{item.url}}',
  },
};

export function getFieldHint(
  fieldName: string,
  schemaType?: string,
  ranges?: string[],
): FieldHint {
  if (schemaType) {
    const specific = TYPE_SPECIFIC_HINTS[`${schemaType}.${fieldName}`];
    if (specific) return specific;
  }

  const generic = GENERIC_HINTS[fieldName];
  if (generic) return generic;

  const rangeStr = ranges && ranges.length > 0 ? ranges.join(' | ') : 'Text';
  return {
    description: `Свойство Schema.org «${fieldName}»${schemaType ? ` для типа ${schemaType}` : ''}.`,
    format: `Ожидаемый тип: ${rangeStr}`,
  };
}
