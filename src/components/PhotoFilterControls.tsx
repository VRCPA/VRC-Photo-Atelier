import { Button, Chip, Dropdown, Label, Separator } from '@heroui/react';
import { Filter, Globe, RotateCcw, Users, X } from 'lucide-react';
import { guideAnchor, type GuideAnchorId } from '../guide/anchors';
import { useT } from '../i18n';
import type { FilterOption } from '../workspace/photoQuery';

export interface PhotoFilterDropdownProps {
  worldOptions: readonly FilterOption[];
  friendOptions: readonly FilterOption[];
  selectedWorlds: ReadonlySet<string>;
  selectedFriends: ReadonlySet<string>;
  onWorldsChange: (next: Set<string>) => void;
  onFriendsChange: (next: Set<string>) => void;
  onClear: () => void;
  optionsPending?: boolean;
  guideId?: GuideAnchorId;
}

export interface ActivePhotoFilterChipsProps {
  stat: string;
  keyword?: string;
  selectedWorlds: ReadonlySet<string>;
  selectedFriends: ReadonlySet<string>;
  onClearKeyword?: () => void;
  onRemoveWorld: (world: string) => void;
  onRemoveFriend: (friend: string) => void;
  onClearAll: () => void;
  className?: string;
}

/** Shared HeroUI World & Friend multi-select filter dropdown used by LibraryView and LibraryPhotoPickerModal. */
export function PhotoFilterDropdown({
  worldOptions,
  friendOptions,
  selectedWorlds,
  selectedFriends,
  onWorldsChange,
  onFriendsChange,
  onClear,
  optionsPending = false,
  guideId,
}: PhotoFilterDropdownProps) {
  const t = useT();
  const activeFilterCount = selectedWorlds.size + selectedFriends.size;

  const sections = [
    {
      id: 'world',
      label: t('lib.filterWorld'),
      emptyLabel: t('lib.noWorldMeta'),
      icon: <Globe size={14} className="lib-menu-icon" />,
      options: worldOptions,
      selected: selectedWorlds,
      onChange: onWorldsChange,
    },
    {
      id: 'friend',
      label: t('lib.filterFriend'),
      emptyLabel: t('lib.noFriendMeta'),
      icon: <Users size={14} className="lib-menu-icon" />,
      options: friendOptions,
      selected: selectedFriends,
      onChange: onFriendsChange,
    },
  ];

  return (
    <Dropdown>
      <Button
        {...(guideId ? guideAnchor(guideId) : undefined)}
        size="sm"
        variant={activeFilterCount > 0 ? 'primary' : 'secondary'}
        className="lib-filter-trigger"
        aria-label={t('lib.filterTip')}
      >
        <Filter size={14} />
        <span>{t('lib.filter')}</span>
        {activeFilterCount > 0 && <span className="lib-filter-count">{activeFilterCount}</span>}
      </Button>
      <Dropdown.Popover placement="bottom end" className="lib-filter-popover">
        <Dropdown.Menu
          aria-label={t('lib.filter')}
          onAction={key => {
            if (key === 'clear') onClear();
          }}
        >
          {sections.map(sec => (
            <Dropdown.SubmenuTrigger key={sec.id}>
              <Dropdown.Item id={`submenu-${sec.id}`} textValue={sec.label}>
                {sec.icon}
                <Label className="lib-submenu-item-label">
                  <span className="lib-submenu-title">
                    <span>{sec.label}</span>
                    {optionsPending && <span className="lib-meta-options-pending">{t('lib.meta.optionsPending')}</span>}
                  </span>
                  {sec.selected.size > 0 && (
                    <span className="lib-submenu-selected-count">{sec.selected.size}</span>
                  )}
                </Label>
                <Dropdown.SubmenuIndicator />
              </Dropdown.Item>
              <Dropdown.Popover placement="left top" className="lib-filter-submenu-popover">
                <Dropdown.Menu
                  aria-label={sec.label}
                  selectionMode={sec.options.length > 0 ? 'multiple' : 'none'}
                  shouldCloseOnSelect={false}
                  selectedKeys={sec.selected}
                  onSelectionChange={keys => {
                    if (keys === 'all') return;
                    sec.onChange(new Set(Array.from(keys, String)));
                  }}
                >
                  {sec.options.length === 0 ? (
                    <Dropdown.Item id={`empty-${sec.id}`} isDisabled textValue={sec.emptyLabel}>
                      <Label>{sec.emptyLabel}</Label>
                    </Dropdown.Item>
                  ) : (
                    sec.options.map(opt => (
                      <Dropdown.Item key={opt.name} id={opt.name} textValue={opt.name}>
                        <Dropdown.ItemIndicator type="checkmark" />
                        <Label className="lib-menu-option-label" title={opt.name}>
                          <span className="lib-menu-option-name">{opt.name}</span>
                          <span className="lib-menu-option-count">{opt.count}</span>
                        </Label>
                      </Dropdown.Item>
                    ))
                  )}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.SubmenuTrigger>
          ))}

          {activeFilterCount > 0 && <Separator />}
          {activeFilterCount > 0 && (
            <Dropdown.Item id="clear" textValue={t('lib.clearFilter')} className="lib-menu-clear">
              <RotateCcw size={14} className="lib-menu-icon" />
              <Label>{t('lib.clearFilter')}</Label>
            </Dropdown.Item>
          )}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Shared active filter chip bar used by LibraryView and LibraryPhotoPickerModal. */
export function ActivePhotoFilterChips({
  stat,
  keyword,
  selectedWorlds,
  selectedFriends,
  onClearKeyword,
  onRemoveWorld,
  onRemoveFriend,
  onClearAll,
  className,
}: ActivePhotoFilterChipsProps) {
  const t = useT();
  const trimmedKeyword = keyword?.trim() ?? '';

  return (
    <div className={className ? `library-active-filters ${className}` : 'library-active-filters'}>
      <span className="library-filter-stat" role="status">{stat}</span>
      <div className="library-filter-chips">
        {trimmedKeyword && onClearKeyword && (
          <Chip size="sm" variant="soft" color="accent" className="library-filter-chip">
            <span className="library-filter-chip-label" title={trimmedKeyword}>{trimmedKeyword}</span>
            <button
              type="button"
              className="library-filter-chip-remove"
              aria-label={t('lib.clearFilter')}
              onClick={onClearKeyword}
            >
              <X size={11} />
            </button>
          </Chip>
        )}
        {Array.from(selectedWorlds).map(world => (
          <Chip key={`w:${world}`} size="sm" variant="soft" color="accent" className="library-filter-chip">
            <Globe size={11} />
            <span className="library-filter-chip-label" title={world}>{world}</span>
            <button
              type="button"
              className="library-filter-chip-remove"
              aria-label={`${t('lib.clearFilter')}: ${world}`}
              onClick={() => onRemoveWorld(world)}
            >
              <X size={11} />
            </button>
          </Chip>
        ))}
        {Array.from(selectedFriends).map(friend => (
          <Chip key={`f:${friend}`} size="sm" variant="soft" color="accent" className="library-filter-chip">
            <Users size={11} />
            <span className="library-filter-chip-label" title={friend}>{friend}</span>
            <button
              type="button"
              className="library-filter-chip-remove"
              aria-label={`${t('lib.clearFilter')}: ${friend}`}
              onClick={() => onRemoveFriend(friend)}
            >
              <X size={11} />
            </button>
          </Chip>
        ))}
      </div>
      <Button size="sm" variant="ghost" className="library-filter-clear-btn" onPress={onClearAll}>
        <RotateCcw size={12} /> {t('lib.clearFilter')}
      </Button>
    </div>
  );
}
