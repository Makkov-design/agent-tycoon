import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { OfficeScene } from '../scene/OfficeScene';
import type * as SceneModule from '../scene/OfficeScene';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { i18n, tLine } from '../i18n';

let current: OfficeScene | null = null;

let loading: Promise<typeof SceneModule> | null = null;

/**
 * Pixi and the scene are a chunk of their own, loaded when the office first mounts, so the
 * rest of the interface does not wait for them. One load for every mount; a failed one is
 * tried again by the next mount.
 */
function loadScene(): Promise<typeof SceneModule> {
  loading ??= import('../scene/OfficeScene').catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

/** The mounted scene, for keyboard shortcuts and panels that steer the camera. */
export function getScene(): OfficeScene | null {
  return current;
}

/** Mounts the Pixi office and keeps it fed with world updates from the store. */
export function OfficeCanvas() {
  const hostRef = useRef<HTMLDivElement>(null);
  /** Why the office could not start: its code did not load (network, a redeploy) or no WebGL. */
  const [failed, setFailed] = useState<'load' | 'webgl' | null>(null);
  const [ready, setReady] = useState(false);
  /** Bumped by «Try again» to run the start-up once more. */
  const [attempt, setAttempt] = useState(0);
  const { t } = useTranslation();

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // Set on cleanup. Loading the renderer and `init` are both async, so under StrictMode
    // or a quick unmount they can finish after cleanup: a stale scene must never be made,
    // subscribe or consume effects.
    let disposed = false;
    let scene: OfficeScene | null = null;
    let unsubscribe: (() => void) | null = null;
    let unsubscribeTheme: (() => void) | null = null;
    let drainQueued = false;

    const fail = (kind: 'load' | 'webgl') => (error: unknown) => {
      if (disposed) return;
      console.error(
        kind === 'load' ? 'Office view failed to load' : 'Office renderer failed to start',
        error,
      );
      if (current === scene) current = null;
      setFailed(kind);
    };

    const drainEffects = () => {
      drainQueued = false;
      if (disposed || !scene) return;
      const effects = useGame.getState().takeEffects();
      if (effects.length > 0) scene.play(effects);
    };

    loadScene().then(({ OfficeScene }) => {
      if (disposed) return;
      const live = new OfficeScene({
        onSelect: (id) => useGame.getState().selectAgent(id),
        // A click on the founder in the office: «Dress up» (milestone 27).
        onFounder: () => useUi.getState().setWardrobeOpen(true),
        translateLine: tLine,
      });
      scene = live;
      current = live;
      // Before init, so the first frame already has the theme's colour round the office, and
      // before prepare, so the room is painted in the office theme from the start.
      live.setTheme(useUi.getState().theme, useUi.getState().uiStyle);
      live.setOfficeTheme(useUi.getState().officeTheme);
      unsubscribeTheme = useUi.subscribe((next, prev) => {
        if (disposed) return;
        if (next.theme !== prev.theme || next.uiStyle !== prev.uiStyle)
          live.setTheme(next.theme, next.uiStyle);
        if (next.officeTheme !== prev.officeTheme) live.setOfficeTheme(next.officeTheme);
      });
      live.prepare(useGame.getState().world);
      live.init(host).then((started) => {
        if (!started || disposed) return;
        setReady(true);
        const state = useGame.getState();
        if (state.world) live.setWorld(state.world);
        live.setSelected(state.selectedAgentId);
        // A tick that came in while the renderer was starting still gets its markers.
        if (state.lastEvents.length > 0) live.showEvents(state.lastEvents);
        drainEffects();
        unsubscribe = useGame.subscribe((next, prev) => {
          if (disposed) return;
          if (next.world && next.world !== prev.world) live.setWorld(next.world);
          if (next.selectedAgentId !== prev.selectedAgentId) live.setSelected(next.selectedAgentId);
          if (next.lastEvents !== prev.lastEvents && next.lastEvents.length > 0)
            live.showEvents(next.lastEvents);
          // Taking effects writes to the store; do it after this notification, not inside it.
          if (next.effects.length > 0 && !drainQueued) {
            drainQueued = true;
            queueMicrotask(drainEffects);
          }
        });
      }, fail('webgl'));
    }, fail('load'));

    // Speech bubbles already on show switch language with the rest of the interface.
    const relabel = () => scene?.relabel();
    i18n.on('languageChanged', relabel);

    return () => {
      disposed = true;
      i18n.off('languageChanged', relabel);
      unsubscribe?.();
      unsubscribeTheme?.();
      scene?.destroy();
      if (scene && current === scene) current = null;
    };
  }, [attempt]);

  if (failed === 'webgl') {
    return (
      <div className="office-canvas" role="alert" style={FALLBACK_STYLE}>
        {t('office.renderFailed')}
      </div>
    );
  }
  if (failed === 'load') {
    return (
      <div
        className="office-canvas"
        role="alert"
        style={{ ...FALLBACK_STYLE, flexDirection: 'column', gap: 12 }}
      >
        {t('office.loadFailed')}
        <button
          type="button"
          className="btn"
          onClick={() => {
            setFailed(null);
            setAttempt((n) => n + 1);
          }}
        >
          {t('office.retry')}
        </button>
      </div>
    );
  }
  return (
    <>
      <div ref={hostRef} className="office-canvas" />
      {!ready && (
        <div className="office-canvas" role="status" style={{ ...FALLBACK_STYLE, pointerEvents: 'none' }}>
          {t('office.loading')}
        </div>
      )}
    </>
  );
}

const FALLBACK_STYLE = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
  textAlign: 'center',
} as const;
