import { useState } from 'react';
import { Accordion, Button, Checkbox, Modal, SearchField } from '@heroui/react';
import { Columns3, Image, TriangleAlert, Video } from 'lucide-react';
import { getSettings, updateSettings, useSettings } from '../settings/settings';
import { LIVECAM_DEFAULT_OFF, MCP_TOOL_CATEGORIES, MCP_TOOL_NAMES } from '../mcp/toolCatalog';
import { vrcpa } from '../platform/bridge';
import { type DictKey, useT } from '../i18n';
import { SettingRow, Toggle } from './ui';

export function McpToolSettings() {
  const t = useT();
  const s = useSettings();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string | number>>(new Set());
  const disabled = new Set(s.mcp.disabledTools);
  const search = query.trim().toLocaleLowerCase();
  const title = (name: string) => t(`mcp.tool.${name}` as DictKey);
  const categoryTitle = (id: string) => t(`mcp.tools.${id}` as DictKey);
  const categories = MCP_TOOL_CATEGORIES.map(category => ({
    ...category,
    visible: category.tools.filter(name => !search ||
      `${categoryTitle(category.id)} ${title(name)} ${name}`.toLocaleLowerCase().includes(search)),
  })).filter(category => category.visible.length > 0);

  const setEnabled = (names: string[], enabled: boolean) => {
    const mcp = getSettings().mcp;
    const next = new Set(mcp.disabledTools);
    names.forEach(name => enabled ? next.delete(name) : next.add(name));
    updateSettings({ mcp: { ...mcp, disabledTools: [...next] } });
  };

  return <div className="mcp-tools">
    <p className="settings-group-hint">{t('mcp.tools.desc')}</p>
    <div className="mcp-tools-toolbar">
      <SearchField aria-label={t('mcp.tools.search')} value={query} onChange={setQuery} className="mcp-tools-search">
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input placeholder={t('mcp.tools.search')} />
          <SearchField.ClearButton aria-label={t('mcp.tools.clearSearch')} />
        </SearchField.Group>
      </SearchField>
      <div className="mcp-tools-actions">
        <Button size="sm" variant="ghost" isDisabled={disabled.size === 0} onPress={() => setEnabled(MCP_TOOL_NAMES, true)}>{t('mcp.tools.enableAll')}</Button>
        <Button size="sm" variant="ghost" isDisabled={disabled.size === MCP_TOOL_NAMES.length} onPress={() => setEnabled(MCP_TOOL_NAMES, false)}>{t('mcp.tools.disableAll')}</Button>
      </div>
    </div>
    <Accordion allowsMultipleExpanded hideSeparator className="mcp-tool-categories"
      expandedKeys={search ? new Set(categories.map(category => category.id)) : expanded}
      onExpandedChange={keys => { if (!search) setExpanded(new Set(keys)); }}>
      {categories.map(category => {
        const enabled = category.tools.filter(name => !disabled.has(name)).length;
        const Icon = category.id === 'photo' ? Image : category.id === 'livecam' ? Video : Columns3;
        const gated = category.id === 'livecam' && !s.mcp.livecam;
        return <Accordion.Item key={category.id} id={category.id} className="mcp-tool-category">
          <div className="mcp-category-header">
            <Accordion.Heading>
              <Accordion.Trigger className="mcp-category-trigger">
                <Icon size={16} aria-hidden="true" />
                <span className="mcp-section-text">
                  <span className="mcp-section-title">{categoryTitle(category.id)}</span>
                  <span className="mcp-section-description">{t(`mcp.tools.${category.id}Desc` as DictKey)}</span>
                </span>
                <span className={`mcp-tool-count${enabled === 0 ? ' is-empty' : ''}`}>
                  {t('mcp.tools.count', { enabled, total: category.tools.length })}
                </span>
                <Accordion.Indicator />
              </Accordion.Trigger>
            </Accordion.Heading>
            <Checkbox className="vrcpa-checkbox mcp-category-toggle"
              aria-label={t('mcp.tools.categoryToggle', { category: categoryTitle(category.id) })}
              isSelected={enabled === category.tools.length}
              isIndeterminate={enabled > 0 && enabled < category.tools.length}
              onChange={value => setEnabled(category.tools, value)}>
              <Checkbox.Content aria-label={t('mcp.tools.categoryToggle', { category: categoryTitle(category.id) })}>
                <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
              </Checkbox.Content>
            </Checkbox>
          </div>
          <Accordion.Panel>
            <Accordion.Body className="mcp-category-body">
              {category.id === 'livecam' && <LiveCamAccess />}
              {category.visible.map(name => <div key={name} className={`mcp-tool-row${disabled.has(name) || gated ? ' is-off' : ''}`}>
                <SettingRow label={title(name)} description={<code>{name}</code>}>
                  <Toggle ariaLabel={title(name)} isSelected={!disabled.has(name)} onChange={value => setEnabled([name], value)} />
                </SettingRow>
              </div>)}
            </Accordion.Body>
          </Accordion.Panel>
        </Accordion.Item>;
      })}
    </Accordion>
    {categories.length === 0 && <p className="mcp-tools-empty" role="status">{t('mcp.tools.noResults')}</p>}
    <p className="settings-group-hint mcp-tools-note">{t('mcp.tools.refreshHint')}</p>
  </div>;
}

/** 「相机推流」分组顶部的总开关：AI 会实时操控游戏内相机，开启前单独确认一次 */
function LiveCamAccess() {
  const t = useT();
  const s = useSettings();
  const [confirm, setConfirm] = useState(false);
  const supported = !!vrcpa?.livecam || !!vrcpa?.livecamExtension?.supported;
  const enable = () => {
    const mcp = getSettings().mcp;
    const disabledTools = mcp.livecamInit ? mcp.disabledTools : [...new Set([...mcp.disabledTools, ...LIVECAM_DEFAULT_OFF])];
    updateSettings({ mcp: { ...mcp, livecam: true, livecamInit: true, disabledTools } });
    setConfirm(false);
  };
  return <>
    <div className="mcp-livecam-access">
      <SettingRow label={t('mcp.livecam.allow')} description={<>
        {t('mcp.livecam.allowDesc')}
        {!supported && <span className="mcp-livecam-note">{t('livecam.settingWinOnly')}</span>}
        {supported && !s.livecam.enabled && <span className="mcp-livecam-note">{t('mcp.livecam.needMode')}</span>}
      </>} disabled={!supported}>
        <Toggle ariaLabel={t('mcp.livecam.allow')} isSelected={supported && s.mcp.livecam} isDisabled={!supported}
          onChange={value => value ? setConfirm(true) : updateSettings({ mcp: { ...getSettings().mcp, livecam: false } })} />
      </SettingRow>
    </div>
    <Modal.Backdrop variant="blur" isOpen={confirm} onOpenChange={value => { if (!value) setConfirm(false); }}>
      <Modal.Container size="sm" scroll="inside"><Modal.Dialog className="vrcpa-modal">
        <Modal.Header>
          <Modal.Icon className="modal-icon"><TriangleAlert size={18} /></Modal.Icon>
          <Modal.Heading>{t('mcp.livecam.confirmTitle')}</Modal.Heading>
        </Modal.Header>
        <Modal.Body>
          <ul className="mcp-livecam-points">
            <li>{t('mcp.livecam.confirm1')}</li>
            <li>{t('mcp.livecam.confirm2')}</li>
            <li>{t('mcp.livecam.confirm3')}</li>
          </ul>
        </Modal.Body>
        <Modal.Footer className="comic-dialog-actions">
          <Button variant="ghost" onPress={() => setConfirm(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" onPress={enable}>{t('mcp.livecam.confirmOk')}</Button>
        </Modal.Footer>
      </Modal.Dialog></Modal.Container>
    </Modal.Backdrop>
  </>;
}
