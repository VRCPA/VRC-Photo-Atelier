import { useCallback, useEffect, useRef, useState } from 'react';
import { hasKey, useT, type DictKey } from '../i18n';
import type { LiveCamSettings, LiveVcamSettings } from '../settings/settings';
import { liveCamActions } from './session';
import type { LiveCamStatus } from './types';
import type { LiveOutputConfig } from './useLiveEngine';
import { createVcamOutputController, type VcamOutputController } from './vcamOutput';

const vcamErrKey = (code: string, fallback: DictKey = 'livecam.err.vcamUnavailable'): DictKey => {
  const key = `livecam.err.${code}`;
  return hasKey(key) ? (key as DictKey) : fallback;
};

const dimensions = (settings: LiveVcamSettings) => ({
  width: settings.resolution === '720p' ? 1280 : 1920,
  height: settings.resolution === '720p' ? 720 : 1080,
  fps: settings.fps,
});

/** Shared by the camera panel and the optional settings driver row. */
export function useVcamDriver(showToast: (message: string) => void) {
  const t = useT();
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const manage = useCallback(async (uninstall: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await (uninstall ? liveCamActions.vcamUninstallDriver() : liveCamActions.vcamInstallDriver());
      if (result.ok) showToast(t(uninstall ? 'livecam.vcam.uninstalledToast' : 'livecam.vcam.installedToast'));
      else if (result.error) showToast(t(vcamErrKey(result.error, 'livecam.err.vcamInstallFailed')));
    } catch {
      showToast(t('livecam.err.vcamInstallFailed'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [showToast, t]);
  return { busy, install: () => void manage(false), uninstall: () => void manage(true) };
}

export function useLiveVcam({ status, settings, updateLivecam, showToast, openCameraTab }: {
  status: LiveCamStatus;
  settings: LiveCamSettings;
  updateLivecam: (patch: Partial<LiveCamSettings>) => void;
  showToast: (message: string) => void;
  openCameraTab: () => void;
}) {
  const t = useT();
  const controllerRef = useRef<VcamOutputController | null>(null);
  const busyRef = useRef(false);
  const desiredRef = useRef(false);
  const observedActiveRef = useRef(false);
  const latest = useRef({ status, settings });
  latest.current = { status, settings };
  const [desired, setDesired] = useState(false);
  const [busy, setBusy] = useState(false);
  const driver = useVcamDriver(showToast);

  useEffect(() => {
    // StrictMode replays effects: each setup owns a fresh disposable controller.
    const controller = createVcamOutputController();
    controllerRef.current = controller;
    return () => {
      if (controllerRef.current === controller) controllerRef.current = null;
      controller.dispose();
    };
  }, []);

  const changeDesired = (on: boolean) => { desiredRef.current = on; setDesired(on); };
  const start = useCallback(async (controller: VcamOutputController, next: LiveVcamSettings) => {
    const result = await controller.start(dimensions(next));
    if (controllerRef.current !== controller) return;
    observedActiveRef.current = false;
    changeDesired(result.ok);
    if (!result.ok && result.error) showToast(t(vcamErrKey(result.error)));
  }, [showToast, t]);

  const toggle = useCallback(async (on: boolean) => {
    const controller = controllerRef.current;
    if (!controller || busyRef.current || driver.busy) return;
    if (on && latest.current.status.vcam.driver !== 'installed') {
      openCameraTab();
      showToast(t('livecam.err.vcamNotInstalled'));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      if (on) await start(controller, latest.current.settings.vcam);
      else { changeDesired(false); await controller.stop(); }
    } catch {
      changeDesired(false);
      showToast(t('livecam.err.vcamUnavailable'));
    } finally {
      busyRef.current = false;
      if (controllerRef.current === controller) setBusy(false);
    }
  }, [driver.busy, openCameraTab, showToast, start, t]);

  const configure = useCallback(async (patch: Partial<LiveVcamSettings>) => {
    const controller = controllerRef.current;
    if (busyRef.current || driver.busy) return;
    const next = { ...latest.current.settings.vcam, ...patch };
    updateLivecam({ vcam: next });
    if (!desiredRef.current || !controller) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await controller.stop();
      if (controllerRef.current === controller) await start(controller, next);
    } catch {
      changeDesired(false);
      showToast(t('livecam.err.vcamUnavailable'));
    } finally {
      busyRef.current = false;
      if (controllerRef.current === controller) setBusy(false);
    }
  }, [driver.busy, showToast, start, t, updateLivecam]);

  // Camera close, driver management, port loss and OSC loss stop output in main.
  useEffect(() => {
    if (status.vcam.state === 'running' || status.vcam.state === 'starting') {
      observedActiveRef.current = true;
      return;
    }
    // The invoke reply may arrive before React adopts the startup status push.
    if (busy || !desired || !observedActiveRef.current) return;
    changeDesired(false);
    void controllerRef.current?.stop().catch(() => {});
    if (status.vcam.error) showToast(t(vcamErrKey(status.vcam.error)));
  }, [busy, desired, status.vcam.state, status.vcam.error, showToast, t]);

  const active = desired || status.vcam.state === 'running' || status.vcam.state === 'starting';
  const output: LiveOutputConfig | null = desired && controllerRef.current
    ? { ...dimensions(settings.vcam), enabled: true, controller: controllerRef.current }
    : null;
  return {
    active, output, desired,
    busy: busy || driver.busy || status.vcam.state === 'starting',
    toggle: (on: boolean) => void toggle(on),
    configure: (patch: Partial<LiveVcamSettings>) => void configure(patch),
    install: driver.install,
    uninstall: driver.uninstall,
  };
}
