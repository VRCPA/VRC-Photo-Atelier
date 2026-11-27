import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Modal, TextField } from '@heroui/react';
import { BookOpen, ChevronDown, ChevronRight, Play, Settings2 } from 'lucide-react';
import { GUIDE_CATALOG } from '../../guide/catalog';
import { findTopic } from '../../guide/store';
import { categoryTitle, guideText, renderGuideText } from '../../guide/text';
import type { GuideHostState } from '../../guide/bridge';
import type { GuideCategoryId, GuideRequirement, SettingsTabKey } from '../../guide/types';
import { useT, type DictKey } from '../../i18n';

export interface ManualDialogProps {
  open: boolean;
  initialTopicId?: string;
  hostState: GuideHostState;
  onClose(): void;
  onStartGuide(topicId: string): void;
  onOpenSettings(tab: SettingsTabKey): void;
  onReplayOnboarding?: () => void;
}

const LAST_TOPIC_KEY = 'vrcpa.guide.lastTopic';
const COLLAPSED_KEY = 'vrcpa.guide.collapsed';

const SETTINGS_TAB_LABEL: Record<SettingsTabKey, DictKey> = {
  general: 'settings.general',
  saving: 'settings.saving',
  storage: 'storage.title',
  export: 'settings.export',
  extra: 'extra.title',
  mcp: 'mcp.tab',
  shortcuts: 'settings.shortcuts',
  about: 'settings.about',
};

const REQ_ORDER: GuideRequirement[] = ['desktop', 'photo', 'vrcPhoto'];

function normalizeSearch(value: string): string {
  return value.replace(/\u3000/g, ' ').toLowerCase();
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Private storage may be unavailable. */
  }
}

function loadCollapsed(): Set<GuideCategoryId> {
  const raw = readStorage(COLLAPSED_KEY);
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const validIds = new Set<string>(GUIDE_CATALOG.map((c) => c.id));
    return new Set(parsed.filter((id): id is GuideCategoryId => typeof id === 'string' && validIds.has(id)));
  } catch {
    return new Set();
  }
}

function saveCollapsed(collapsed: Set<GuideCategoryId>): void {
  writeStorage(COLLAPSED_KEY, JSON.stringify([...collapsed]));
}

function resolveInitialTopicId(initialTopicId?: string): string {
  if (initialTopicId && findTopic(initialTopicId)) return initialTopicId;
  const saved = readStorage(LAST_TOPIC_KEY);
  if (saved && findTopic(saved)) return saved;
  return GUIDE_CATALOG[0]?.topics[0]?.id ?? '';
}

function isRequirementMet(req: GuideRequirement, hostState: GuideHostState): boolean {
  switch (req) {
    case 'desktop':
      return hostState.isDesktop;
    case 'photo':
      return hostState.hasPhoto;
    case 'vrcPhoto':
      return hostState.hasVrcPhoto;
  }
}

export const ManualDialog: React.FC<ManualDialogProps> = ({
  open,
  initialTopicId,
  hostState,
  onClose,
  onStartGuide,
  onOpenSettings,
  onReplayOnboarding,
}) => {
  const t = useT();
  const [selectedId, setSelectedId] = useState<string>(() => resolveInitialTopicId(initialTopicId));
  const [collapsed, setCollapsed] = useState<Set<GuideCategoryId>>(() => loadCollapsed());
  const [query, setQuery] = useState('');
  const detailRef = useRef<HTMLElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open && !wasOpen.current) {
      const targetId = resolveInitialTopicId(initialTopicId);
      setSelectedId(targetId);
      setQuery('');
      const storedCollapsed = loadCollapsed();
      const entry = targetId ? findTopic(targetId) : null;
      if (entry && storedCollapsed.has(entry.category.id)) {
        storedCollapsed.delete(entry.category.id);
        saveCollapsed(storedCollapsed);
      }
      setCollapsed(storedCollapsed);
      if (detailRef.current) detailRef.current.scrollTop = 0;
    }
    wasOpen.current = open;
  }, [open, initialTopicId]);

  const trimmedQuery = normalizeSearch(query).trim();
  const isSearching = trimmedQuery.length > 0;

  const visibleCategories = useMemo(() => {
    if (!isSearching) {
      return GUIDE_CATALOG.map((cat) => ({ cat, topics: cat.topics }));
    }
    const result: Array<{ cat: (typeof GUIDE_CATALOG)[number]; topics: (typeof GUIDE_CATALOG)[number]['topics'] }> = [];
    for (const cat of GUIDE_CATALOG) {
      const topics = cat.topics.filter((topic) => {
        const text = guideText(topic);
        const haystack = [text.title, text.summary, ...text.howTo, ...(text.tips ?? [])];
        return haystack.some((part) => normalizeSearch(part).includes(trimmedQuery));
      });
      if (topics.length > 0) result.push({ cat, topics });
    }
    return result;
  }, [isSearching, trimmedQuery, t]);

  const activeEntry = useMemo(() => {
    return (selectedId ? findTopic(selectedId) : null) ?? (GUIDE_CATALOG[0]?.topics[0] ? {
      category: GUIDE_CATALOG[0],
      topic: GUIDE_CATALOG[0].topics[0],
    } : null);
  }, [selectedId]);

  const selectTopic = (topicId: string) => {
    setSelectedId(topicId);
    writeStorage(LAST_TOPIC_KEY, topicId);
    const entry = findTopic(topicId);
    if (entry && collapsed.has(entry.category.id)) {
      const next = new Set(collapsed);
      next.delete(entry.category.id);
      setCollapsed(next);
      saveCollapsed(next);
    }
    if (detailRef.current) detailRef.current.scrollTop = 0;
  };

  const toggleCategory = (catId: GuideCategoryId) => {
    const next = new Set(collapsed);
    if (next.has(catId)) next.delete(catId);
    else next.add(catId);
    setCollapsed(next);
    saveCollapsed(next);
  };

  const activeText = activeEntry ? guideText(activeEntry.topic) : null;
  const activeTopic = activeEntry?.topic ?? null;
  const firstUnmet = activeTopic
    ? REQ_ORDER.find((req) => activeTopic.requires?.includes(req) && !isRequirementMet(req, hostState)) ?? null
    : null;
  const ok = firstUnmet === null;
  const desktopOk = !activeTopic?.requires?.includes('desktop') || hostState.isDesktop;

  return (
    <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={(v) => !v && onClose()}>
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog className="vrcpa-modal guide-modal">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Icon className="modal-icon"><BookOpen size={18} /></Modal.Icon>
            <Modal.Heading>{t('guide.title')}</Modal.Heading>
          </Modal.Header>
          <Modal.Body className="guide-body">

            {/* 左：目录 */}
            <nav className="guide-nav" aria-label={t('guide.nav')}>
              <TextField className="vrcpa-field guide-search" aria-label={t('guide.search')} value={query} onChange={setQuery}>
                <Input autoFocus className="vrcpa-input" placeholder={t('guide.search')} />
              </TextField>
              <div className="guide-nav-scroll">
                {visibleCategories.map(({ cat, topics }) => {
                  const CatIcon = cat.icon;
                  const expanded = isSearching || !collapsed.has(cat.id);
                  return (
                    <div key={cat.id} className="guide-cat">
                      <button
                        type="button"
                        className="guide-cat-toggle"
                        aria-expanded={expanded}
                        aria-controls={`guide-cat-${cat.id}`}
                        onClick={() => toggleCategory(cat.id)}
                      >
                        <CatIcon size={14} className="guide-cat-icon" />
                        <span className="guide-cat-label">{categoryTitle(cat)}</span>
                        {expanded ? <ChevronDown size={14} className="guide-cat-chevron" /> : <ChevronRight size={14} className="guide-cat-chevron" />}
                      </button>
                      {expanded && (
                        <ul className="guide-topics" id={`guide-cat-${cat.id}`}>
                          {topics.map((topic) => {
                            const TopicIcon = topic.icon;
                            const text = guideText(topic);
                            const selected = activeTopic?.id === topic.id;
                            return (
                              <li key={topic.id}>
                                <button
                                  type="button"
                                  className="guide-topic"
                                  aria-current={selected ? 'page' : undefined}
                                  onClick={() => selectTopic(topic.id)}
                                >
                                  <TopicIcon size={14} className="guide-topic-icon" />
                                  <span className="guide-topic-label">{text.title}</span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
                {isSearching && visibleCategories.length === 0 && (
                  <p className="empty-hint guide-nav-empty">{t('guide.noResult')}</p>
                )}
              </div>
              {hostState.isDesktop && onReplayOnboarding && <Button size="sm" variant="secondary" className="guide-replay-btn" onPress={onReplayOnboarding}>{t('onboarding.replayBtn')}</Button>}
            </nav>

            {/* 右：详情 */}
            {activeEntry && activeTopic && activeText && (
              <section ref={detailRef} className="guide-detail" aria-labelledby="guide-detail-title">
                <div className="guide-crumb">
                  <span className="guide-crumb-cat">{categoryTitle(activeEntry.category)}</span>
                  <ChevronRight size={14} className="guide-crumb-sep" aria-hidden />
                  <h2 className="guide-crumb-topic" id="guide-detail-title">{activeText.title}</h2>
                </div>

                <div className="guide-card">
                  <h3 className="guide-card-title">{t('guide.summary')}</h3>
                  <p className="guide-summary">{renderGuideText(activeText.summary)}</p>
                  <h3 className="guide-card-title">{t('guide.howTo')}</h3>
                  <ol className="guide-howto">
                    {activeText.howTo.map((item, idx) => (
                      <li key={idx}>{renderGuideText(item)}</li>
                    ))}
                  </ol>
                  {activeText.tips?.length ? (
                    <>
                      <h3 className="guide-card-title">{t('guide.tips')}</h3>
                      <ul className="guide-tips">
                        {activeText.tips.map((item, idx) => (
                          <li key={idx}>{renderGuideText(item)}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                </div>

                {firstUnmet && (
                  <p className="form-hint is-wrap guide-req" role="status">
                    {t(`guide.req.${firstUnmet}` as DictKey)}
                    {firstUnmet === 'photo' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="guide-req-link"
                        onPress={() => selectTopic('start-workspace')}
                      >
                        {t('guide.req.photoLink')}
                      </Button>
                    )}
                  </p>
                )}

                <div className="guide-actions">
                  {activeTopic.steps.length > 0 && (
                    <Button
                      variant="primary"
                      className="guide-start"
                      isDisabled={!ok}
                      onPress={() => onStartGuide(activeTopic.id)}
                    >
                      <Play size={16} />
                      <span>{t('guide.start')}</span>
                      <span className="guide-start-count">{t('guide.stepCount', { n: activeTopic.steps.length })}</span>
                    </Button>
                  )}
                  {activeTopic.settingsTab && (
                    <Button
                      variant={activeTopic.steps.length === 0 ? 'primary' : 'secondary'}
                      className={activeTopic.steps.length === 0 ? 'guide-start' : 'guide-settings-btn'}
                      isDisabled={!desktopOk}
                      onPress={() => onOpenSettings(activeTopic.settingsTab!)}
                    >
                      <Settings2 size={14} />
                      {t('guide.openSettings', { tab: t(SETTINGS_TAB_LABEL[activeTopic.settingsTab]) })}
                    </Button>
                  )}
                </div>
              </section>
            )}

          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
