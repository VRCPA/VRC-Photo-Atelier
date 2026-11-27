import React, { useEffect, useState } from 'react';
import { Button, Card, Radio, RadioGroup } from '@heroui/react';
import { ArrowLeft, ArrowRight, Languages, Plus } from 'lucide-react';
import { Locale, updateSettings } from '../settings/settings';
import { LOCALES, LOCALE_TAG, setPreviewLocale } from '../i18n';
import { en } from '../i18n/en';
import { zh } from '../i18n/zh';
import { ja } from '../i18n/ja';
import { AppLogo } from './AppLogo';
import { ExtraFeaturesPanel } from './ExtraFeaturesPanel';
import { useModels } from '../ai/optionalModels';
import { APP_NAME } from '../constants/brand';

const DICT = { en, zh, ja };

/** 首次启动向导：第 1 步选择界面语言 → 第 2 步可选 AI 模型（可随时跳过暂不开启） */
export const LanguageSetup: React.FC = () => {
  const [lang, setLang] = useState<Locale>('en');
  const [step, setStep] = useState<'lang' | 'extra'>('lang');
  const models = useModels();
  const d = DICT[lang];

  useEffect(() => {
    setPreviewLocale(lang);
    document.documentElement.lang = LOCALE_TAG[lang];
  }, [lang]);

  const anyDownloading = models.some((m) => m.downloading);
  const anyInstalled = models.some((m) => m.installed);

  const selectLang = (next: Locale) => {
    setPreviewLocale(next);
    setLang(next);
  };

  return (
    <div className="welcome-screen" lang={lang}>
      <div className="window-drag-strip" />
      <Card className={`welcome-card ${step === 'extra' ? 'extra-onboarding-card' : 'lang-card'}`}>
        <Card.Header className="welcome-brand">
          <AppLogo className="welcome-logo" />
          <div className="welcome-brand-text">
            <Card.Title className="welcome-title">{APP_NAME}</Card.Title>
            <Card.Description>
              {step === 'lang' ? (
                <>
                  <Languages size={13} className="inline-icon" /> {d['lang.title']}
                </>
              ) : (
                <>
                  <Plus size={13} className="inline-icon" /> {d['extra.title']}
                </>
              )}
            </Card.Description>
          </div>
          <div className="onboarding-steps" aria-hidden>
            <span className={`onboarding-dot ${step === 'lang' ? 'is-active' : 'is-done'}`} />
            <span className={`onboarding-dot ${step === 'extra' ? 'is-active' : ''}`} />
            <span className="onboarding-step-num mono">{step === 'lang' ? '1 / 2' : '2 / 2'}</span>
          </div>
        </Card.Header>

        {step === 'lang' ? (
          <Card.Content className="welcome-content">
            <RadioGroup
              aria-label={d['lang.title']}
              value={lang}
              onChange={(v) => selectLang(v as Locale)}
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
            <Button variant="primary" size="lg" fullWidth onPress={() => setStep('extra')}>
              {d['common.continue']} <ArrowRight size={16} />
            </Button>
          </Card.Content>
        ) : (
          <Card.Content className="welcome-content extra-onboarding-content">
            <div className="extra-onboarding-scroll">
              <ExtraFeaturesPanel />
            </div>
            <div className="extra-onboarding-footer">
              <Button variant="ghost" size="sm" isDisabled={anyDownloading} onPress={() => setStep('lang')}>
                <ArrowLeft size={14} /> {d['common.back']}
              </Button>
              <span className="extra-onboarding-hint">{d['extra.laterHint']}</span>
              <Button
                variant={anyInstalled ? 'primary' : 'secondary'}
                size="sm"
                className="extra-onboarding-next"
                isDisabled={anyDownloading}
                onPress={() => updateSettings({ language: lang })}
              >
                {anyInstalled ? d['common.continue'] : d['extra.skip']} <ArrowRight size={14} />
              </Button>
            </div>
          </Card.Content>
        )}
      </Card>
    </div>
  );
};
