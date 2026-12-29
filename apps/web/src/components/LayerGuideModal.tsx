import {
  ArrowDown,
  ArrowRight,
  BookOpen,
  Compass,
  FileCode,
  Globe,
  Layers,
  ShieldCheck,
  Sliders,
  Variable,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { LAYER_META } from '../domain/layerMeta';
import type { EditorTab } from '../domain/types';

interface LayerGuideModalProps {
  open: boolean;
  activeTab: EditorTab;
  onClose: () => void;
  onSelectTab: (tab: EditorTab) => void;
}

const TOUR_STEPS: Array<{
  tab: EditorTab;
  badge: string;
  title: string;
  body: string;
  tip: string;
}> = [
  {
    tab: 'global',
    badge: 'Шаг 1 из 4 · Уровень 1',
    title: 'Global — общие сущности всего сайта',
    body: 'Здесь живут Organization, WebSite, LocalBusiness и контакты бренда с постоянным @id (например {{site.url}}/#organization). Задаются 1 раз для всего проекта.',
    tip: 'В шаблонах не дублируйте контакты компании — просто свяжите поле brand или publisher по @id.',
  },
  {
    tab: 'template',
    badge: 'Шаг 2 из 4 · Уровень 2',
    title: 'Template — каркас для типа страниц',
    body: 'Шаблон описывает структуру для всех товаров, статей или услуг сразу (Product, BlogPosting, Service). В полях используются чипы переменных {{wc.price}} и циклы $repeat.',
    tip: 'Если у переменной возможен пропуск, задайте fallback через «|»: {{wc.sale_price | wc.price | "0"}}.',
  },
  {
    tab: 'override',
    badge: 'Шаг 3 из 4 · Уровень 3',
    title: 'Override — точечные правки на конкретном URL',
    body: 'Если одной странице нужен особый заголовок, дополнительный блок (например FAQPage) или удаление поля шаблона ($unset) — делайте это здесь.',
    tip: 'Обновление Template не затирает ваши ручные правки в Override: приоритет всегда у конкретного URL.',
  },
  {
    tab: 'variables',
    badge: 'Шаг 4 из 4 · Проверка и релиз',
    title: 'Variables → Pre-publish Gate → LKG',
    body: 'Во вкладке Variables можно подставить тестовые поля (как из WordPress/ACF) и сразу увидеть готовый JSON-LD справа. Кнопка «Опубликовать» прогоняет Pre-publish Gate и сохраняет LKG.',
    tip: 'Если сборка заблокирована ошибкой, сайт продолжит отдавать последний валидный снапшот (Last Known Good).',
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
  onClose,
  onSelectTab,
}: LayerGuideModalProps) {
  const [mode, setMode] = useState<'overview' | 'tour'>('overview');
  const [tourStep, setTourStep] = useState(0);

  if (!open) return null;

  const pipelineLayers: EditorTab[] = ['global', 'template', 'override'];
  const currentTour = TOUR_STEPS[tourStep];
  const currentTourMeta = LAYER_META[currentTour.tab];

  const jumpTo = (tab: EditorTab) => {
    onSelectTab(tab);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-notion-bg p-4 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-notion-border-strong bg-notion-elevated shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-notion-border px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Layers className="h-4 w-4 text-notion-purple" />
            <div>
              <h2 className="text-sm font-semibold text-notion-text">
                Как устроены слои Schema.org
              </h2>
              <p className="text-[11px] text-notion-secondary">
                Наследование Global → Template → URL Override и работа с переменными
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-md border border-notion-border bg-notion-bg p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMode('overview')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition ${
                  mode === 'overview'
                    ? 'bg-notion-purple-bg text-notion-purple'
                    : 'text-notion-secondary hover:text-notion-text'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" />
                Схема слоёв
              </button>
              <button
                type="button"
                onClick={() => setMode('tour')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition ${
                  mode === 'tour'
                    ? 'bg-notion-purple-bg text-notion-purple'
                    : 'text-notion-secondary hover:text-notion-text'
                }`}
              >
                <Compass className="h-3.5 w-3.5" />
                Быстрый тур · 4 шага
              </button>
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
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {mode === 'overview' ? (
            <>
              {/* 3-level Inheritance Pipeline */}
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
                                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${meta.badgeClass}`}
                              >
                                <LayerIcon tab={tab} className="h-3 w-3" />
                                {meta.step}. {meta.title}
                              </span>
                              <span className="text-[11px] font-medium text-notion-text">
                                {meta.subtitle}
                              </span>
                              {isCurrent && (
                                <span className="rounded bg-notion-subtle px-1.5 py-0.5 text-[10px] text-notion-secondary">
                                  вы здесь
                                </span>
                              )}
                            </div>
                            <p className="text-notion-secondary leading-relaxed">{meta.detailedDesc}</p>
                            <p className="font-mono text-[11px] text-notion-secondary">
                              Пример: {meta.example}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => jumpTo(tab)}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-notion-border-strong bg-notion-subtle px-2.5 py-1 text-[11px] font-medium text-notion-text hover:bg-notion-active"
                          >
                            Открыть
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {idx < pipelineLayers.length - 1 && (
                        <div className="flex items-center justify-center py-1 text-[10px] text-notion-muted">
                          <ArrowDown className="mr-1 h-3 w-3" />
                          наследуется и дополняется
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Variables Layer Card */}
              <div className={`rounded-lg border p-3 ${LAYER_META.variables.cardBorderClass}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${LAYER_META.variables.badgeClass}`}
                      >
                        <Variable className="h-3 w-3" />
                        {LAYER_META.variables.title}
                      </span>
                      <span className="text-[11px] font-medium text-notion-text">
                        {LAYER_META.variables.subtitle}
                      </span>
                    </div>
                    <p className="text-notion-secondary leading-relaxed">
                      {LAYER_META.variables.detailedDesc}
                    </p>
                    <p className="font-mono text-[11px] text-notion-secondary">
                      Пример: {LAYER_META.variables.example}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => jumpTo('variables')}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-notion-border-strong bg-notion-subtle px-2.5 py-1 text-[11px] font-medium text-notion-text hover:bg-notion-active"
                  >
                    Открыть
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* Cheat-sheet */}
              <div className="rounded-lg border border-notion-border bg-notion-bg p-3 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-notion-secondary">
                  <ShieldCheck className="h-3.5 w-3.5 text-notion-green" />
                  Как читать интерфейс
                </div>
                <ul className="space-y-1 text-[11px] text-notion-secondary">
                  <li className="flex items-center gap-2">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-notion-red" />
                    <span>
                      Красная точка — <strong>Required</strong> (без поля Google не примет Rich Result);{' '}
                      <span className="text-notion-amber">янтарная</span> — <strong>Recommended</strong>.
                    </span>
                  </li>
                  <li>
                    • Чипы{' '}
                    <code className="rounded bg-notion-purple-bg px-1 py-px text-notion-purple">
                      wc.title | wp.post_title
                    </code>{' '}
                    — подстановка переменных с fallback через <code className="text-notion-text">|</code>{' '}
                    (клик по полю открывает текст).
                  </li>
                  <li>
                    • <strong>LKG (Last Known Good)</strong> — если Pre-publish Gate заблокирует
                    публикацию из-за ошибки, на сайте останется последняя рабочая версия.
                  </li>
                </ul>
              </div>
            </>
          ) : (
            <div className="space-y-4">
              {/* Progress Bar */}
              <div className="flex items-center gap-1.5">
                {TOUR_STEPS.map((s, idx) => (
                  <button
                    key={s.tab}
                    type="button"
                    onClick={() => setTourStep(idx)}
                    className={`h-1.5 flex-1 rounded-full transition ${
                      idx <= tourStep ? 'bg-notion-accent' : 'bg-notion-subtle'
                    }`}
                    aria-label={s.badge}
                  />
                ))}
              </div>

              <div className={`rounded-xl border p-4 space-y-3 ${currentTourMeta.cardBorderClass}`}>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${currentTourMeta.badgeClass}`}
                  >
                    <LayerIcon tab={currentTour.tab} className="h-3.5 w-3.5" />
                    {currentTour.badge}
                  </span>
                  <span className="text-[11px] text-notion-secondary">{currentTourMeta.subtitle}</span>
                </div>

                <h3 className="text-base font-semibold text-notion-text">{currentTour.title}</h3>
                <p className="text-xs leading-relaxed text-notion-secondary">{currentTour.body}</p>

                <div className="rounded-md border border-notion-border bg-notion-bg px-3 py-2 text-[11px] text-notion-secondary">
                  <span className="font-semibold text-notion-purple">Совет: </span>
                  {currentTour.tip}
                </div>

                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => jumpTo(currentTour.tab)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-notion-border-strong bg-notion-subtle px-3 py-1.5 text-xs font-medium text-notion-text hover:bg-notion-active"
                  >
                    Перейти в {currentTourMeta.title}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>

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
