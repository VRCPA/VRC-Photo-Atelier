import React, { useState } from 'react';
import { Button, Card, Radio, RadioGroup } from '@heroui/react';
import { Aperture, Languages } from 'lucide-react';
import { Locale, updateSettings } from '../settings/settings';
import { LOCALES } from '../i18n';
import { en } from '../i18n/en';
import { zh } from '../i18n/zh';
import { ja } from '../i18n/ja';

const DICT = { en, zh, ja };

/** 首次启动：选择界面语言（默认英语）。文本跟随当前选中的语言即时预览 */
export const LanguageSetup: React.FC = () => {
  const [lang, setLang] = useState<Locale>('en');
  const d = DICT[lang];

  return (
    <div className="welcome-screen" lang={lang}>
      <div className="window-drag-strip" />
      <Card className="welcome-card lang-card">
        <Card.Header className="welcome-brand">
          <div className="brand-logo welcome-logo">
            <Aperture size={26} />
          </div>
          <div>
            <Card.Title className="welcome-title">Rom Photo Studio</Card.Title>
            <Card.Description>
              <Languages size={13} className="inline-icon" /> {d['lang.title']}
            </Card.Description>
          </div>
        </Card.Header>
        <Card.Content className="welcome-content">
          <RadioGroup
            aria-label={d['lang.title']}
            value={lang}
            onChange={(v) => setLang(v as Locale)}
            className="lang-options"
          >
            {LOCALES.map((l) => (
              <Radio key={l.code} value={l.code} className="lang-option">
                <Radio.Content>
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  <span className="lang-native" lang={l.code}>
                    {l.native}
                  </span>
                  {l.native !== l.english && <span className="lang-english">{l.english}</span>}
                </Radio.Content>
              </Radio>
            ))}
          </RadioGroup>
          <p className="welcome-desc">{d['lang.subtitle']}</p>
          <Button variant="primary" size="lg" fullWidth onPress={() => updateSettings({ language: lang })}>
            {d['common.continue']}
          </Button>
        </Card.Content>
      </Card>
    </div>
  );
};
