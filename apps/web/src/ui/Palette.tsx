import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SPEEDS } from '@agent-tycoon/shared';
import type { World } from '@agent-tycoon/shared';
import { audio } from '../audio/bridge';
import { LOCALES, setLocale, taskTitle } from '../i18n';
import type { Locale } from '../i18n';
import { useGame } from '../state/store';
import { useUi } from '../state/ui';
import { askFounder, founderName } from './FounderPanel';
import { nextWaiting } from './Queue';
import { useLayer } from './Modal';
import { getScene } from './OfficeCanvas';
import { openSettings } from './SettingsModal';
import { Icon } from './Icon';
import type { IconName } from './Icon';

export interface Command {
  id: string;
  group: 'founder' | 'actions' | 'panels' | 'view' | 'tasks' | 'agents';
  /** The row's icon; a speed row shows its multiplier («×2») instead. */
  icon?: IconName;
  mark?: string;
  label: string;
  keys?: string[];
  run(): void;
}

/** Everything the palette can do, built from the current world; the search runs over `label`. */
export function buildCommands(
  world: World,
  t: (key: string, params?: Record<string, string | number>) => string,
): Command[] {
  const game = useGame.getState();
  const ui = useUi.getState();
  const paused = world.clock.paused;
  const commands: Command[] = [
    {
      id: 'new_task',
      group: 'actions',
      icon: 'newTask',
      label: t('tasks.add'),
      keys: ['N'],
      run: () => ui.setNewTaskOpen(true),
    },
    {
      id: 'hire',
      group: 'actions',
      icon: 'hire',
      label: t('hire.title'),
      run: () => game.openPanel('hire'),
    },
    {
      id: 'pause',
      group: 'actions',
      icon: paused ? 'play' : 'pause',
      label: paused ? t('hud.play') : t('hud.pause'),
      keys: ['Space'],
      run: () => game.send({ type: paused ? 'resume' : 'pause' }),
    },
    // Speeding up is the demo's; real agents work in real time (decision 22).
    ...(world.settings.mode === 'real' ? [] : SPEEDS).map((speed, i) => ({
      id: `speed_${speed}`,
      group: 'actions' as const,
      mark: `×${speed}`,
      label: t('hud.speed', { speed }),
      keys: [String(i + 1)],
      run: () => game.send({ type: 'speed', speed }),
    })),
    {
      id: 'new_game',
      group: 'actions',
      icon: 'newGame',
      label: t('palette.newGame'),
      run: () => openSettings('game'),
    },
    {
      id: 'settings',
      group: 'actions',
      icon: 'settings',
      label: t('hud.settings'),
      run: () => openSettings(),
    },
    {
      id: 'dock_team',
      group: 'panels',
      icon: 'team',
      label: t('dock.team'),
      keys: ['T'],
      run: () => ui.toggleDock('team'),
    },
    {
      id: 'dock_tasks',
      group: 'panels',
      icon: 'tasks',
      label: t('dock.tasks'),
      keys: ['Z'],
      run: () => ui.toggleDock('tasks'),
    },
    {
      id: 'dock_feed',
      group: 'panels',
      icon: 'feed',
      label: t('dock.feed'),
      keys: ['L'],
      run: () => ui.toggleDock('feed'),
    },
    {
      id: 'queue',
      group: 'panels',
      icon: 'queue',
      label: t('queue.title'),
      keys: ['Q'],
      run: () => ui.setQueueOpen(true),
    },
    {
      id: 'next_waiting',
      group: 'panels',
      icon: 'skip',
      label: t('queue.next'),
      keys: ['W'],
      run: () => nextWaiting(useGame.getState().world ?? world),
    },
    {
      id: 'founder',
      group: 'panels',
      icon: 'founder',
      label: t('chat.title', { name: founderName(world) }),
      keys: ['A'],
      run: () => ui.setFounderOpen(true),
    },
    {
      id: 'persona',
      group: 'panels',
      icon: 'persona',
      label: t('persona.command', { name: founderName(world) }),
      run: () => ui.setPersonaOpen(true),
    },
    {
      id: 'wardrobe',
      group: 'panels',
      icon: 'wardrobe',
      label: t('wardrobe.command', { name: founderName(world) }),
      run: () => ui.setWardrobeOpen(true),
    },
    {
      id: 'office',
      group: 'panels',
      icon: 'office',
      label: t('office.title'),
      keys: ['O'],
      run: () => game.openPanel('office'),
    },
    {
      id: 'stats',
      group: 'panels',
      icon: 'stats',
      label: t('stats.title'),
      run: () => game.openPanel('stats'),
    },
    {
      id: 'theme',
      group: 'view',
      icon: ui.theme === 'dark' ? 'sun' : 'moon',
      label: t(ui.theme === 'dark' ? 'topbar.themeLight' : 'topbar.themeDark'),
      keys: ['D'],
      run: () => ui.toggleTheme(),
    },
    {
      id: 'ui_style',
      group: 'view',
      icon: 'palette',
      label: t('look.command', { style: t(ui.uiStyle === 'koala' ? 'look.classic' : 'look.koala') }),
      run: () => ui.setUiStyle(ui.uiStyle === 'koala' ? 'classic' : 'koala'),
    },
    {
      id: 'version_history',
      group: 'view',
      icon: 'history',
      label: t('notes.command'),
      run: () => ui.setHistoryOpen(true),
    },
    {
      id: 'mute',
      group: 'view',
      icon: audio.current.muted ? 'sound' : 'mute',
      label: t(audio.current.muted ? 'palette.unmute' : 'palette.mute'),
      keys: ['M'],
      run: () => {
        audio.unlock();
        audio.configure({ muted: !audio.current.muted });
      },
    },
    ...LOCALES.map((locale): Command => ({
      id: `lang_${locale}`,
      group: 'view',
      icon: 'language',
      label: t('palette.language', { lang: locale === 'ru' ? 'Русский' : 'English' }),
      run: () => setLocale(locale as Locale),
    })),
    {
      id: 'tour',
      group: 'view',
      icon: 'help',
      label: t('tour.title'),
      keys: ['?'],
      run: () => game.setTour(0),
    },
    { id: 'guide', group: 'view', icon: 'guide', label: t('palette.guide'), run: () => ui.startGuide() },
    {
      id: 'reset_view',
      group: 'view',
      icon: 'focus',
      label: t('palette.resetView'),
      keys: ['0'],
      run: () => getScene()?.resetView(),
    },
  ];
  for (const task of world.tasks) {
    if (task.parentId || task.projectId !== world.project.id) continue;
    commands.push({
      id: `task_${task.id}`,
      group: 'tasks',
      icon:
        task.status === 'done'
          ? 'ok'
          : task.status === 'review'
            ? 'review'
            : task.status === 'in_progress'
              ? 'typing'
              : 'file',
      label: `${taskTitle(task)} · ${t(`status.${task.status}`)}`,
      run: () => ui.openTask(task.id),
    });
  }
  for (const agent of world.agents) {
    commands.push({
      id: `agent_${agent.id}`,
      group: 'agents',
      icon: 'agent',
      label: `${agent.name} · ${t(`role.${agent.role}`)}`,
      run: () => {
        game.selectAgent(agent.id);
        getScene()?.focusOn(agent.id);
      },
    });
  }
  return commands;
}

export function filterCommands(commands: Command[], query: string): Command[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  const words = q.split(/\s+/);
  return commands.filter((c) => {
    const label = c.label.toLowerCase();
    return words.every((w) => label.includes(w));
  });
}

/**
 * Free text for the founder (milestone 26): whatever was typed, said to it as is. It comes after
 * the commands that match, so a word that names a command still runs that command on Enter, and
 * it is the only item (Enter sends it) when nothing matches.
 */
export function askCommand(
  world: World,
  query: string,
  t: (key: string, params?: Record<string, string>) => string,
): Command | null {
  const text = query.trim();
  if (!text) return null;
  return {
    id: 'ask_founder',
    group: 'founder',
    icon: 'founder',
    label: t('palette.ask', { name: founderName(world), text }),
    keys: ['Enter'],
    run: () => askFounder(text),
  };
}

const GROUPS: Command['group'][] = ['actions', 'panels', 'view', 'tasks', 'agents', 'founder'];

/** The command palette (Ctrl+K): actions, panels, tasks and agents, searched by name. */
export function Palette({ world }: { world: World }) {
  const { t } = useTranslation();
  const close = useUi((s) => s.setPaletteOpen);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const layer = useLayer();
  const commands = useMemo(() => {
    const found = filterCommands(buildCommands(world, t), query);
    const ask = askCommand(world, query, t);
    return ask ? [...found, ask] : found;
  }, [world, t, query]);
  const current = commands[Math.min(index, commands.length - 1)];

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!layer.isTop()) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        close(false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setIndex((i) => (commands.length ? (i + 1) % commands.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setIndex((i) => (commands.length ? (i - 1 + commands.length) % commands.length : 0));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (current) {
          close(false);
          current.run();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [layer, close, commands, current]);

  useEffect(() => {
    const el = document.querySelector<HTMLElement>('.palette__item.is-on');
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [index, query]);

  let position = 0;
  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close(false);
      }}
    >
      <div className="palette" role="dialog" aria-label={t('palette.title')} data-testid="palette">
        <input
          ref={inputRef}
          className="palette__input"
          placeholder={t('palette.placeholder')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          aria-label={t('palette.title')}
          data-testid="palette-input"
        />
        <div className="palette__list" role="listbox">
          {commands.length === 0 && <p className="empty">{t('palette.nothing')}</p>}
          {GROUPS.map((group) => {
            const items = commands.filter((c) => c.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group}>
                <div className="palette__group">{t(`palette.group.${group}`)}</div>
                {items.map((c) => {
                  const on = position++ === Math.min(index, commands.length - 1);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="option"
                      aria-selected={on}
                      className={`palette__item ${on ? 'is-on' : ''}`}
                      onMouseEnter={() => setIndex(commands.indexOf(c))}
                      onClick={() => {
                        close(false);
                        c.run();
                      }}
                      data-command={c.id}
                    >
                      <span className="palette__ico">{c.icon ? <Icon name={c.icon} /> : c.mark}</span>
                      <span className="palette__label">{c.label}</span>
                      <span className="palette__keys">
                        {c.keys?.map((k) => (
                          <kbd key={k}>
                            {k === 'Space' ? t('key.Space') : k === 'Enter' ? <Icon name="enter" /> : k}
                          </kbd>
                        ))}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
