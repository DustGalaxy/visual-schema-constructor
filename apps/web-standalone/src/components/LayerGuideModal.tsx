import {
  ArrowDown,
  ArrowRight,
  BookOpen,
  Code2,
  Compass,
  FileCode,
  Globe,
  HardDrive,
  Layers,
  Lock,
  Save,
  Send,
  Settings2,
  ShieldCheck,
  Sliders,
  Variable,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { LAYER_META } from '../domain/layerMeta';
import type { SiteMode } from '../domain/localProject';
import type { EditorTab } from '../domain/types';

interface LayerGuideModalProps {
  open: boolean;
  activeTab: EditorTab;
  siteMode?: SiteMode;
  onClose: () => void;
  onSelectTab: (tab: EditorTab) => void;
}

type GuideTab = 'overview' | 'syntax' | 'workflow' | 'tour';

const TOUR_STEPS: Array<{
  tab: EditorTab | null;
  badge: string;
  title: string;
  body: string;
  tip: string;
}> = [
  {
    tab: 'global',
    badge: 'Шаг 1 из 5 · Уровень 1',
    title: 'Global — база бренда для всего сайта',
    body: 'Здесь задаются общие сущности: Organization, WebSite, LocalBusiness с постоянным @id (например {{site.url}}/#organization). Если Global пуст, добавьте Organization или WebSite кнопками в левой панели.',
    tip: 'В шаблонах не дублируйте контакты и логотип компании — просто ссылайтесь на этот узел по @id через поля brand или publisher.',
  },
  {
    tab: 'template',
    badge: 'Шаг 2 из 5 · Уровень 2',
    title: 'Template — каркас для типа страниц',
    body: 'Шаблон задаёт разметку для целой группы страниц: товаров (Product), статей (BlogPosting), услуг (Service) или сотрудников (Person). В полях можно смешивать обычный текст, чипы переменных {{...}} и циклы $repeat.',
    tip: 'Если у переменной возможен пропуск, добавьте запасное значение через «|»: {{wc.sale_price | wc.price | "0"}}.',
  },
  {
    tab: 'override',
    badge: 'Шаг 3 из 5 · Уровень 3',
    title: 'URL Override — точечные правки одной страницы',
    body: 'Если одному конкретному URL нужен особый заголовок, дополнительный блок (например FAQPage) или удаление поля шаблона ($unset) — вносите правку здесь. Приоритет всегда у конкретного URL.',
    tip: 'Переопределение шаблона никогда не затирает ваши ручные правки в Override.',
  },
  {
    tab: 'variables',
    badge: 'Шаг 4 из 5 · Тестовые данные',
    title: 'Переменные — проверка подстановки',
    body: 'В разделе «Переменные» можно задать тестовый домен (base_host), флаг пагинации, предыдущую цену и JSON с данными страницы. Все изменения мгновенно отображаются в JSON-LD справа.',
    tip: 'Эти значения нужны для предпросмотра и проверки Pre-publish Gate до выгрузки разметки на сайт.',
  },
  {
    tab: null,
    badge: 'Шаг 5 из 5 · Релиз и выгрузка',
    title: 'Сохранить релиз (LKG) и отправить на сайт',
    body: 'Нажмите «Сохранить релиз», чтобы зафиксировать проверенную версию LKG в истории браузера. Чтобы не потерять проект и историю релизов, регулярно сохраняйте его через «Файл ▾ → Сохранить .schemaops.json».',
    tip: 'На сайт разметку можно перенести вручную (Copy / .html) или опционально отправить напрямую в WordPress (данные доступа живут в памяти не более 15 минут).',
  },
];

function LayerIcon({ tab, className }: { tab: EditorTab; className?: string }) {
  switch (tab) {
    case 'global':
      return <Globe className={className} />;
    case 'template':
      return <FileCode className={className} />;
    case 'override':
      return <Sliders className={className} />;
    case 'variables':
      return <Variable className={className} />;
  }
}

export function LayerGuideModal({
  open,
  activeTab,
  siteMode = 'cms',
  onClose,
  onSelectTab,
}: LayerGuideModalProps) {
  const [mode, setMode] = useState<GuideTab>('overview');
  const [tourStep, setTourStep] = useState(0);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const pipelineLayers: EditorTab[] = ['global', 'template', 'override'];
  const currentTour = TOUR_STEPS[tourStep];
  const currentTourMeta = currentTour.tab ? LAYER_META[currentTour.tab] : null;

  const jumpTo = (tab: EditorTab) => {
    onSelectTab(tab);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Справка по Visual Schema Constructor (VSC)"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-notion-border-strong bg-notion-elevated shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-notion-border px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Layers className="h-4 w-4 shrink-0 text-notion-purple" />
            <div>
              <h2 className="text-sm font-semibold text-notion-text">
                Справка по Visual Schema Constructor (VSC)
              </h2>
              <p className="text-[0.6875rem] text-notion-secondary">
                {siteMode === 'static'
                  ? 'Как устроены блоки, переменные и сохранение файлов проекта'
                  : 'Слои разметки, синтаксис формул, файлы проектов и публикация в WordPress'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть справку"
            className="rounded p-1 text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex gap-1 overflow-x-auto border-b border-notion-border bg-notion-bg/60 px-4 py-1.5 text-xs">
          {[
            { id: 'overview' as const, label: 'Схема слоёв', icon: BookOpen },
            { id: 'syntax' as const, label: 'Настройки и синтаксис', icon: Code2 },
            { id: 'workflow' as const, label: 'Файлы, LKG и WordPress', icon: Save },
            { id: 'tour' as const, label: 'Быстрый тур · 5 шагов', icon: Compass },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setMode(id)}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 py-1 font-medium transition ${
                mode === id
                  ? 'bg-notion-purple-bg text-notion-purple'
                  : 'text-notion-secondary hover:bg-notion-hover hover:text-notion-text'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {mode === 'overview' && (
            <>
              <div className="space-y-2">
                {pipelineLayers.map((tab, idx) => {
                  const meta = LAYER_META[tab];
                  const isCurrent = activeTab === tab;
                  return (
                    <div key={tab}>
                      <div
                        className={`rounded-lg border p-3 transition ${meta.cardBorderClass} ${
                          isCurrent ? 'ring-1 ring-notion-border-strong' : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[0.625rem] font-semibold ${meta.badgeClass}`}
                              >
                                <LayerIcon tab={tab} className="h-3 w-3" />
                                {meta.step}. {meta.title}
                              </span>
                              <span className="text-[0.6875rem] font-medium text-notion-text">
                                {meta.subtitle}
                              </span>
                              {isCurrent && (
                                <span className="rounded bg-notion-subtle px-1.5 py-0.5 text-[0.625rem] text-notion-secondary">
                                  вы здесь
                                </span>
                              )}
                            </div>
                            <p className="leading-relaxed text-notion-secondary">
                              {meta.detailedDesc}
                            </p>
                            <p className="font-mono text-[0.6875rem] text-notion-secondary">
                              Пример: {meta.example}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => jumpTo(tab)}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-notion-border-strong bg-notion-subtle px-2.5 py-1 text-[0.6875rem] font-medium text-notion-text hover:bg-notion-active"
                          >
                            Открыть
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {idx < pipelineLayers.length - 1 && (
                        <div className="flex items-center justify-center py-1 text-[0.625rem] text-notion-muted">
                          <ArrowDown className="mr-1 h-3 w-3" />
                          наследуется и дополняется
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className={`rounded-lg border p-3 ${LAYER_META.variables.cardBorderClass}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[0.625rem] font-semibold ${LAYER_META.variables.badgeClass}`}
                      >
                        <Variable className="h-3 w-3" />
                        {LAYER_META.variables.title}
                      </span>
                      <span className="text-[0.6875rem] font-medium text-notion-text">
                        {LAYER_META.variables.subtitle}
                      </span>
                    </div>
                    <p className="leading-relaxed text-notion-secondary">
                      {LAYER_META.variables.detailedDesc}
                    </p>
                    <p className="font-mono text-[0.6875rem] text-notion-secondary">
                      Пример: {LAYER_META.variables.example}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => jumpTo('variables')}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-notion-border-strong bg-notion-subtle px-2.5 py-1 text-[0.6875rem] font-medium text-notion-text hover:bg-notion-active"
                  >
                    Открыть
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-notion-border bg-notion-bg p-3">
                <div className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-notion-secondary">
                  <ShieldCheck className="h-3.5 w-3.5 text-notion-green" />
                  Статусы и обозначения в интерфейсе
                </div>
                <ul className="space-y-1.5 text-[0.6875rem] text-notion-secondary">
                  <li className="flex items-center gap-2">
                    <span className="h-3 w-[3px] shrink-0 rounded-full bg-notion-red" />
                    <span>
                      <strong>Обязательное поле</strong> — левая красная полоска показывает, что
                      поле пустое или заполнено с ошибкой. После правильного заполнения она исчезает.
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="h-3 w-[3px] shrink-0 rounded-full bg-notion-amber" />
                    <span>
                      <strong>Рекомендуемое поле</strong> — левая жёлтая полоска. Не блокирует
                      сохранение релиза, но помогает Google показать более полный сниппет.
                    </span>
                  </li>
                  <li className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-notion-green-bg px-1.5 py-px text-[0.625rem] font-medium text-notion-green">
                      Ошибок нет
                    </span>
                    <span className="rounded bg-notion-amber-bg px-1.5 py-px text-[0.625rem] font-medium text-notion-amber">
                      Есть рекомендации
                    </span>
                    <span className="rounded bg-notion-red-bg px-1.5 py-px text-[0.625rem] font-medium text-notion-red">
                      Есть ошибки
                    </span>
                    <span>— статус проверки справа. При ошибках сохранение релиза и экспорт закрыты.</span>
                  </li>
                </ul>
              </div>
            </>
          )}

          {mode === 'syntax' && (
            <div className="space-y-3">
              <div className="space-y-2 rounded-lg border border-notion-border bg-notion-bg p-3">
                <div className="flex items-center gap-1.5 font-semibold text-notion-text">
                  <Settings2 className="h-3.5 w-3.5 text-notion-purple" />
                  Настройки элемента (кнопка «Настройки» вверху редактора)
                </div>
                <div className="grid grid-cols-1 gap-2 text-[0.6875rem] sm:grid-cols-2">
                  <div className="rounded border border-notion-border bg-notion-elevated p-2">
                    <div className="font-mono font-semibold text-notion-text">@type</div>
                    <p className="mt-0.5 text-notion-secondary">
                      Что это за блок (услуга, компания, товар, статья и т. д.). От выбора зависит,
                      какие поля предложит редактор и что проверит Google.
                    </p>
                  </div>
                  <div className="rounded border border-notion-border bg-notion-elevated p-2">
                    <div className="font-mono font-semibold text-notion-text">@id</div>
                    <p className="mt-0.5 text-notion-secondary">
                      Постоянный адрес-метка блока (например{' '}
                      <code>{'{{site.url}}/#organization'}</code>). По нему другие блоки ссылаются на
                      вашу компанию или автора, чтобы не вводить одни и те же данные заново.
                    </p>
                  </div>
                  <div className="rounded border border-notion-border bg-notion-elevated p-2">
                    <div className="font-mono font-semibold text-notion-text">$if (условие)</div>
                    <p className="mt-0.5 text-notion-secondary">
                      Показывать этот блок на странице, только если заполнено нужное поле. Например, с
                      условием <code>acf.faq_items</code> блок FAQ появится лишь на страницах с
                      вопросами и ответами, а на остальных тихо скроется без ошибок. Если блок нужен
                      всегда — оставьте поле пустым.
                    </p>
                  </div>
                  <div className="rounded border border-notion-border bg-notion-elevated p-2">
                    <div className="font-semibold text-notion-text">
                      Отключён (<code>disabled</code>)
                    </div>
                    <p className="mt-0.5 text-notion-secondary">
                      Временно прячет блок из готовой разметки, но сохраняет все заполненные поля.
                      Удобно для черновиков или чтобы скрыть общий блок только на одной конкретной
                      странице.
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-1 text-[0.6875rem] font-semibold uppercase tracking-wider text-notion-muted">
                Продвинутый режим (JSON-DSL и CMS)
              </div>

              <div className="space-y-1.5 rounded-lg border border-notion-border bg-notion-bg p-3">
                <h3 className="font-semibold text-notion-text">
                  1. Переменные и fallback (<code className="font-mono text-notion-purple">|</code>)
                </h3>
                <p className="text-notion-secondary">
                  Оборачивайте ключ переменной в двойные фигурные скобки. Можно перечислить несколько
                  источников через <code>|</code> — возьмётся первое непустое значение (или строка в
                  кавычках в конце).
                </p>
                <div className="space-y-1 rounded border border-notion-border bg-notion-elevated p-2 font-mono text-[0.6875rem] text-notion-purple">
                  <div>{'{{wc.title | wp.post_title}} — {{global.brand_name}}'}</div>
                  <div>{'{{wc.sale_price | wc.price | "0"}}'}</div>
                  <div>{'SKU-{{wc.sku}}'}</div>
                </div>
              </div>

              <div className="space-y-1.5 rounded-lg border border-notion-border bg-notion-bg p-3">
                <h3 className="font-semibold text-notion-text">
                  2. Связи между узлами (<code className="font-mono text-notion-blue">@id</code>)
                </h3>
                <p className="text-notion-secondary">
                  Не копируйте один и тот же объект <code>Organization</code> в каждый товар или статью.
                  Укажите постоянный <code>@id</code> в слое Global и ссылайтесь на него из шаблона.
                </p>
                <div className="rounded border border-notion-border bg-notion-elevated p-2 font-mono text-[0.6875rem] text-notion-blue">
                  {'"brand": { "@id": "{{site.url}}/#organization" }'}
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-notion-border bg-notion-bg p-3">
                <h3 className="font-semibold text-notion-text">
                  3. Циклы (<code className="font-mono text-notion-amber">$repeat</code>) — как
                  вывести список вопросов, отзывов или крошек
                </h3>
                <p className="text-notion-secondary">
                  Цикл берёт список (массив) из раздела <strong>Переменные</strong> и повторяет
                  один и тот же блок-шаблон для каждого элемента. Удобно для{' '}
                  <code>FAQPage → mainEntity</code> и хлебных крошек (<code>BreadcrumbList</code>).
                </p>

                <ol className="space-y-1.5 text-[0.6875rem] text-notion-secondary">
                  <li>
                    <strong className="text-notion-text">Шаг 1.</strong> Добавьте список во вкладке{' '}
                    <strong>Переменные → JSON</strong> (например <code>acf.faq_items</code> для FAQ
                    или <code>page.breadcrumbs</code> для крошек):
                  </li>
                </ol>
                <pre className="overflow-x-auto rounded border border-notion-border bg-notion-elevated p-2 font-mono text-[0.6875rem] text-notion-amber">
{`"acf.faq_items": [
  { "question": "Сколько длится работа?", "answer": "От 5 рабочих дней." },
  { "question": "Есть ли гарантия?", "answer": "Да, 12 месяцев." }
]`}
                </pre>

                <ol start={2} className="space-y-1.5 text-[0.6875rem] text-notion-secondary">
                  <li>
                    <strong className="text-notion-text">Шаг 2.</strong> В карточке цикла выберите
                    это имя в поле <strong>«Источник массива»</strong> (на WordPress — имя
                    Repeater-поля ACF, на обычном сайте — ключ из «Переменных»).
                  </li>
                  <li>
                    <strong className="text-notion-text">Шаг 3.</strong> Внутри шаблона
                    используйте жёлтые переменные <code>{'{{item.*}}'}</code> — они подставят поля
                    каждого элемента по очереди:
                    <ul className="mt-1 space-y-0.5 pl-4">
                      <li>
                        • <code>{'{{item.question}}'}</code> и <code>{'{{item.answer}}'}</code> —
                        значения из текущего объекта списка;
                      </li>
                      <li>
                        • <code>{'{{item.position}}'}</code> — автоматический номер элемента (1, 2,
                        3…), полезно для хлебных крошек;
                      </li>
                      <li>
                        • <code>{'{{item.index}}'}</code> — номер с нуля (0, 1, 2…).
                      </li>
                    </ul>
                  </li>
                </ol>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5 rounded-lg border border-notion-border bg-notion-bg p-3">
                  <h3 className="font-semibold text-notion-text">
                    4. Условия (<code className="font-mono text-notion-text">$if</code>)
                  </h3>
                  <p className="text-notion-secondary">
                    Показывает блок на странице только тогда, когда заполнено указанное поле. Если
                    оставить пустым — блок выводится всегда.
                  </p>
                  <code className="block rounded border border-notion-border bg-notion-elevated p-2 font-mono text-[0.6875rem] text-notion-text">
                    {'"$if": "acf.faq_items"'}
                  </code>
                </div>

                <div className="space-y-1.5 rounded-lg border border-notion-border bg-notion-bg p-3">
                  <h3 className="font-semibold text-notion-text">
                    5. Удаление поля (<code className="font-mono text-notion-amber">$unset</code>)
                  </h3>
                  <p className="text-notion-secondary">
                    В слое <strong>URL Override</strong> можно скрыть отдельное поле шаблона только на
                    одном URL, не меняя сам шаблон.
                  </p>
                  <code className="block rounded border border-notion-border bg-notion-elevated p-2 font-mono text-[0.6875rem] text-notion-amber">
                    {'"sku": { "$unset": true }'}
                  </code>
                </div>
              </div>
            </div>
          )}

          {mode === 'workflow' && (
            <div className="space-y-3">
              <div className="space-y-1.5 rounded-lg border border-notion-border bg-notion-bg p-3">
                <div className="flex items-center gap-1.5 font-semibold text-notion-text">
                  <HardDrive className="h-3.5 w-3.5 text-notion-blue" />
                  Где хранятся проекты и история релизов
                </div>
                <ul className="space-y-1 text-[0.6875rem] leading-relaxed text-notion-secondary">
                  <li>
                    • Все проекты, слои, шаблоны, переменные и{' '}
                    <strong>
                      история релизов (<code>LKG</code>)
                    </strong>{' '}
                    автоматически сохраняются локально в <strong>localStorage этого браузера</strong>.
                  </li>
                  <li>
                    • Чтобы не потерять работу при очистке браузера или передать проект коллеге,
                    используйте <strong>«Файл ▾ → Сохранить .schemaops.json»</strong> — внутри файла
                    сохраняется весь проект вместе с историей релизов (без паролей и секретов).
                  </li>
                  <li>
                    • Во вкладке <strong>«Релизы»</strong> доступны: сохранение новой версии{' '}
                    <code>LKG</code>, сравнение любых двух версий (Diff) и откат в 1 клик.
                  </li>
                </ul>
              </div>

              <div className="space-y-2 rounded-lg border border-notion-border bg-notion-bg p-3">
                <div className="flex items-center gap-1.5 font-semibold text-notion-text">
                  <Send className="h-3.5 w-3.5 text-notion-purple" />
                  3 способа перенести разметку на сайт
                </div>
                <div className="space-y-2 text-[0.6875rem]">
                  <div className="rounded border border-notion-border bg-notion-elevated p-2">
                    <div className="font-semibold text-notion-text">1. Вручную (по умолчанию)</div>
                    <p className="mt-0.5 text-notion-secondary">
                      Нажмите <strong>Copy</strong> или <strong>«Файл ▾ → Скачать .html»</strong> и
                      вставьте готовый XSS-безопасный <code>&lt;script type=&quot;application/ld+json&quot;&gt;</code>{' '}
                      в <code>&lt;head&gt;</code> сайта.
                    </p>
                  </div>
                  <div className="rounded border border-notion-border bg-notion-elevated p-2">
                    <div className="font-semibold text-notion-text">
                      2. WordPress — через наш плагин (HMAC)
                    </div>
                    <p className="mt-0.5 text-notion-secondary">
                      Во вкладке <strong>«Релизы → Push в WordPress»</strong> введите Webhook URL и
                      HMAC Secret из плагина. Подпись HMAC-SHA256 вычисляется прямо в браузере; логин
                      админки не нужен, работает защита Staging Guard.
                    </p>
                  </div>
                  <div className="rounded border border-notion-border bg-notion-elevated p-2">
                    <div className="font-semibold text-notion-text">
                      3. WordPress — без плагина (WP REST API)
                    </div>
                    <p className="mt-0.5 text-notion-secondary">
                      Введите Site URL, логин WP, Application Password и ID записи. Приложение аккуратно
                      добавит или обновит блок{' '}
                      <code>&lt;!-- agency-schema-ops:start/end --&gt;</code> в контенте. Требует
                      HTTPS и разрешённый CORS на стороне сайта.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2 rounded-lg border border-notion-amber-border bg-notion-amber-bg p-3 text-[0.6875rem] leading-snug text-notion-amber">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <div>
                  <strong>Безопасность:</strong> любые данные доступа к WordPress (HMAC Secret, логин,
                  Application Password) хранятся <strong>только в оперативной памяти вкладки не более 15 минут</strong>,
                  автоматически удаляются по таймеру и никогда не попадают в <code>localStorage</code>{' '}
                  или файл <code>.schemaops.json</code>.
                </div>
              </div>

              <div className="space-y-1 rounded-lg border border-notion-border bg-notion-bg p-3">
                <div className="font-semibold text-notion-text">Удобства интерфейса</div>
                <ul className="space-y-1 text-[0.6875rem] text-notion-secondary">
                  <li>
                    • <strong>Aa</strong> в шапке — независимый размер текста для <em>интерфейса</em>{' '}
                    (12–18px) и <em>разметки/кода</em> (10–20px).
                  </li>
                  <li>
                    • <strong>Ресайз панелей</strong> — потяните за границу между панелями или над{' '}
                    <em>Pre-publish Gate</em>. Двойной клик сбрасывает размер по умолчанию.
                  </li>
                  <li>
                    • <strong>Узкий экран (&lt; 900px)</strong> — боковые панели автоматически
                    сворачиваются в выдвижные кнопки по краям.
                  </li>
                </ul>
              </div>
            </div>
          )}

          {mode === 'tour' && (
            <div className="space-y-4">
              <div className="flex items-center gap-1.5">
                {TOUR_STEPS.map((s, idx) => (
                  <button
                    key={s.badge}
                    type="button"
                    onClick={() => setTourStep(idx)}
                    className={`h-1.5 flex-1 rounded-full transition ${
                      idx <= tourStep ? 'bg-notion-accent' : 'bg-notion-subtle'
                    }`}
                    aria-label={s.badge}
                  />
                ))}
              </div>

              <div
                className={`space-y-3 rounded-xl border p-4 ${
                  currentTourMeta
                    ? currentTourMeta.cardBorderClass
                    : 'border-notion-border bg-notion-bg'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 font-mono text-[0.6875rem] font-semibold ${
                      currentTourMeta
                        ? currentTourMeta.badgeClass
                        : 'bg-notion-purple-bg text-notion-purple'
                    }`}
                  >
                    {currentTour.tab ? (
                      <LayerIcon tab={currentTour.tab} className="h-3.5 w-3.5" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {currentTour.badge}
                  </span>
                  {currentTourMeta && (
                    <span className="text-[0.6875rem] text-notion-secondary">
                      {currentTourMeta.subtitle}
                    </span>
                  )}
                </div>

                <h3 className="text-base font-semibold text-notion-text">{currentTour.title}</h3>
                <p className="text-xs leading-relaxed text-notion-secondary">{currentTour.body}</p>

                <div className="rounded-md border border-notion-border bg-notion-elevated px-3 py-2 text-[0.6875rem] text-notion-secondary">
                  <span className="font-semibold text-notion-purple">Совет: </span>
                  {currentTour.tip}
                </div>

                <div className="flex items-center justify-between pt-2">
                  {currentTour.tab && currentTourMeta ? (
                    <button
                      type="button"
                      onClick={() => jumpTo(currentTour.tab!)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-notion-border-strong bg-notion-subtle px-3 py-1.5 text-xs font-medium text-notion-text hover:bg-notion-active"
                    >
                      Перейти в {currentTourMeta.title}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <span />
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={tourStep === 0}
                      onClick={() => setTourStep((s) => Math.max(0, s - 1))}
                      className="rounded-md border border-notion-border-strong px-3 py-1.5 text-xs text-notion-secondary hover:bg-notion-hover disabled:opacity-40"
                    >
                      Назад
                    </button>
                    {tourStep < TOUR_STEPS.length - 1 ? (
                      <button
                        type="button"
                        onClick={() => setTourStep((s) => s + 1)}
                        className="rounded-md bg-notion-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-notion-accent-hover"
                      >
                        Далее
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onClose}
                        className="rounded-md bg-notion-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-notion-accent-hover"
                      >
                        Готово
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
