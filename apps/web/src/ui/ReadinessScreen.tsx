import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { READINESS_LINKS, ready } from '@agent-tycoon/shared';
import type { FolderState, Readiness, SignIn, World } from '@agent-tycoon/shared';
import { useReadiness } from '../state/readiness';
import { Icon } from './Icon';
import { confirmDialog } from './kit/Confirm';
import { Dialog } from './kit/Dialog';
import { openSettings } from './SettingsModal';

/** How often the screen asks again while a sign-in waits for the owner in the browser. */
const SIGN_IN_POLL_MS = 2000;

type ItemState = 'ok' | 'todo' | 'optional';

const MARK = { ok: 'ok', todo: 'warning', optional: 'unchecked' } as const;

/** One thing real agents need: whether it is in order, what is wrong, and the fix beside it. */
function Item({
  id,
  state,
  title,
  note,
  text,
  children,
}: {
  id: string;
  state: ItemState;
  title: string;
  /** A word beside the title («optional»). */
  note?: string;
  text: ReactNode;
  /** The fixes: buttons, or a sign-in in progress. */
  children?: ReactNode;
}) {
  return (
    <li className={`ready-item ready-item--${state}`} data-testid={`ready-${id}`} data-state={state}>
      <span className="ready-item__mark">
        <Icon name={MARK[state]} />
      </span>
      <div className="ready-item__body">
        <span className="ready-item__title">
          {title}
          {note && <span className="ready-item__note">{note}</span>}
        </span>
        <span className="ready-item__text">{text}</span>
        {children}
      </div>
    </li>
  );
}

/** A link that opens in the browser (the desktop app sends every new window there). */
function Outside({ href, children, testId }: { href: string; children: ReactNode; testId?: string }) {
  return (
    <a className="btn btn--small" href={href} target="_blank" rel="noreferrer" data-testid={testId}>
      {children} <Icon name="external" />
    </a>
  );
}

/**
 * The «Readiness» screen (milestone 23): only the list of what real agents need, each with what
 * is wrong and the fix beside it: Git, the Claude sign-in, the project folder and, optionally,
 * GitHub. Nothing here needs a terminal: the sandbox and a project's first commit are made by
 * the game, the sign-ins run in the browser. It opens on the first run from the start screen,
 * by itself when something real agents need broke, and from Settings → Agents.
 */
export function ReadinessScreen({ world }: { world: World }) {
  const { t } = useTranslation();
  const readiness = useReadiness((s) => s.readiness);
  const unavailable = useReadiness((s) => s.unavailable);
  const working = useReadiness((s) => s.working);
  const problem = useReadiness((s) => s.problem);
  const pickNext = useReadiness((s) => s.pickNext);
  const { hide, refresh } = useReadiness.getState();

  const signingIn =
    readiness?.claude.signIn?.state === 'running' || readiness?.github.signIn?.state === 'running';
  useEffect(() => {
    if (!signingIn) return;
    const timer = setInterval(() => void refresh(), SIGN_IN_POLL_MS);
    return () => clearInterval(timer);
  }, [signingIn, refresh]);
  // Coming back from the browser or an installer: the screen looks again.
  useEffect(() => {
    const look = () => void refresh();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, [refresh]);

  const done = readiness !== null && ready(readiness);
  return (
    <Dialog
      title={t('readiness.title')}
      subtitle={t(done ? 'readiness.subtitleReady' : 'readiness.subtitleTodo')}
      size="m"
      height="fixed"
      onClose={hide}
      testId="readiness"
      footerStart={
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => {
            useReadiness.setState({ working: 'check', problem: null });
            void refresh(true).finally(() => useReadiness.setState({ working: null }));
          }}
          disabled={working !== null}
          data-testid="ready-recheck"
        >
          <Icon name="retry" /> {t('readiness.recheck')}
        </button>
      }
      footer={
        // «Later» leaves things as they are, so only «Done» is the main button.
        <button
          type="button"
          className={done ? 'btn btn--primary' : 'btn'}
          onClick={hide}
          data-testid="ready-close"
        >
          {t(done ? 'readiness.start' : 'readiness.later')}
        </button>
      }
    >
      {problem && problem !== 'needs_prepare' && (
        <p className="notice notice--warn ready-problem" role="alert" data-testid="ready-problem">
          <Icon name="warning" className="notice__ico" />
          <span className="notice__text">{t(`readiness.error.${problem}`, t('readiness.error.failed'))}</span>
        </p>
      )}
      {readiness ? (
        <ol className="ready-list">
          <GitItem readiness={readiness} />
          <ClaudeItem readiness={readiness} />
          <ProjectItem readiness={readiness} world={world} pickNext={pickNext} />
          <GithubItem readiness={readiness} />
        </ol>
      ) : (
        <p className="muted" role="status">
          {t(unavailable ? 'readiness.unavailable' : 'readiness.checking')}
        </p>
      )}
    </Dialog>
  );
}

function GitItem({ readiness }: { readiness: Readiness }) {
  const { t } = useTranslation();
  const { git } = readiness;
  return (
    <Item
      id="git"
      state={git.ok ? 'ok' : 'todo'}
      title={t('readiness.git.title')}
      text={git.ok ? t('readiness.git.ok', { version: git.version }) : t('readiness.git.missing')}
    >
      {!git.ok && (
        <div className="ready-item__actions">
          <Outside href={READINESS_LINKS.git} testId="ready-git-download">
            {t('readiness.git.download')}
          </Outside>
        </div>
      )}
    </Item>
  );
}

function ClaudeItem({ readiness }: { readiness: Readiness }) {
  const { t } = useTranslation();
  const working = useReadiness((s) => s.working);
  const run = useReadiness((s) => s.run);
  const { claude } = readiness;
  const signIn = claude.signIn;
  const byKey = claude.auth === 'apiKey';
  const text = claude.ok
    ? t(byKey ? 'readiness.claude.okKey' : 'readiness.claude.okSubscription')
    : byKey && claude.problem === 'expired'
      ? t('readiness.claude.keyRejected')
      : t(`readiness.claude.${claude.problem ?? 'unknown'}`);
  const canSignIn = !byKey && claude.problem !== 'no_cli';
  return (
    <Item id="claude" state={claude.ok ? 'ok' : 'todo'} title={t('readiness.claude.title')} text={text}>
      {signIn?.state === 'running' ? (
        <ClaudeSignIn signIn={signIn} />
      ) : (
        <>
          {signIn?.state === 'failed' && !claude.ok && (
            <span className="ready-item__failed" data-testid="ready-claude-failed">
              {t('readiness.claude.failed', { error: signIn.error ?? '' })}
            </span>
          )}
          {!claude.ok && canSignIn && claude.problem !== 'unknown' && (
            <div className="ready-item__actions">
              <button
                type="button"
                className="btn btn--small btn--primary"
                onClick={() => void run('claude', '/claude/sign-in')}
                disabled={working !== null}
                data-testid="ready-claude-sign-in"
              >
                <Icon name="key" /> {t(signIn ? 'readiness.claude.again' : 'readiness.claude.signIn')}
              </button>
            </div>
          )}
          {byKey && !claude.ok && (
            <div className="ready-item__actions">
              <button
                type="button"
                className="btn btn--small"
                onClick={() => {
                  useReadiness.getState().hide();
                  openSettings('agents');
                }}
                data-testid="ready-claude-key"
              >
                <Icon name="key" /> {t('readiness.claude.addKey')}
              </button>
            </div>
          )}
        </>
      )}
    </Item>
  );
}

/** A Claude sign-in waiting in the browser: the page in case it did not open, and the code it may show. */
function ClaudeSignIn({ signIn }: { signIn: SignIn }) {
  const { t } = useTranslation();
  const working = useReadiness((s) => s.working);
  const run = useReadiness((s) => s.run);
  const [code, setCode] = useState('');
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!code.trim()) return;
    void run('code', '/claude/code', { code: code.trim() }).then((ok) => ok && setCode(''));
  };
  return (
    <div className="ready-sign-in" data-testid="ready-claude-waiting">
      <span className="ready-sign-in__text">{t('readiness.claude.waiting')}</span>
      {signIn.url && (
        <>
          <div className="ready-item__actions">
            <Outside href={signIn.url} testId="ready-claude-page">
              {t('readiness.claude.openPage')}
            </Outside>
          </div>
          <form className="ready-sign-in__code" onSubmit={send}>
            <label className="field">
              <span>{t('readiness.claude.codeHint')}</span>
              <span className="ready-sign-in__row">
                <input
                  className="input"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder={t('readiness.claude.codePlaceholder')}
                  aria-label={t('readiness.claude.code')}
                  autoComplete="off"
                  spellCheck={false}
                  data-testid="ready-claude-code"
                />
                <button
                  type="submit"
                  className="btn btn--small"
                  disabled={!code.trim() || working !== null}
                  data-testid="ready-claude-send"
                >
                  {t('readiness.claude.sendCode')}
                </button>
              </span>
            </label>
          </form>
        </>
      )}
      <div className="ready-item__actions">
        <button
          type="button"
          className="btn btn--small btn--ghost"
          onClick={() => void run('cancel', '/claude/cancel')}
          data-testid="ready-claude-cancel"
        >
          {t('readiness.claude.cancel')}
        </button>
      </div>
    </div>
  );
}

function ProjectItem({
  readiness,
  world,
  pickNext,
}: {
  readiness: Readiness;
  world: World;
  pickNext: boolean;
}) {
  const { t } = useTranslation();
  const working = useReadiness((s) => s.working);
  const { project, picker } = readiness;
  const [path, setPath] = useState('');
  const connect = useConnect(world);

  // Agents → Choose project folder in the desktop app opens the screen straight on the picker.
  useEffect(() => {
    if (!pickNext) return;
    useReadiness.setState({ pickNext: false });
    if (picker) void connect.choose();
  }, [pickNext, picker, connect]);

  const text = project.ok ? (
    <>
      {t(project.sandbox ? 'readiness.project.okSandbox' : 'readiness.project.ok')}{' '}
      <code className="ready-item__path" data-testid="ready-project-path">
        {project.path}
      </code>
    </>
  ) : (
    t(`readiness.project.${project.problem ?? 'none'}`, { path: project.path ?? '' })
  );
  const busy = working !== null;
  return (
    <Item id="project" state={project.ok ? 'ok' : 'todo'} title={t('readiness.project.title')} text={text}>
      <div className="ready-item__actions">
        {project.problem === 'no_commit' && project.path && (
          <button
            type="button"
            className="btn btn--small btn--primary"
            onClick={() => void connect.folder(project.path!, 'no_commit')}
            disabled={busy}
            data-testid="ready-first-commit"
          >
            <Icon name="check" /> {t('readiness.project.firstCommit')}
          </button>
        )}
        {(project.problem === 'none' || project.problem === 'lost') && (
          <button
            type="button"
            className="btn btn--small btn--primary"
            onClick={() => void connect.sandbox()}
            disabled={busy}
            data-testid="ready-sandbox"
          >
            <Icon name="plus" /> {t('readiness.project.sandbox')}
          </button>
        )}
        {picker && (
          <button
            type="button"
            className="btn btn--small"
            onClick={() => void connect.choose()}
            disabled={busy}
            data-testid="ready-choose"
          >
            <Icon name="open" /> {t(project.ok ? 'readiness.project.other' : 'readiness.project.choose')}
          </button>
        )}
      </div>
      {!picker && (
        <form
          className="ready-sign-in__row"
          onSubmit={(e) => {
            e.preventDefault();
            if (path.trim()) void connect.folder(path.trim(), null);
          }}
        >
          <input
            className="input"
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder={t('readiness.project.pathPlaceholder')}
            aria-label={t('readiness.project.path')}
            spellCheck={false}
            data-testid="ready-path"
          />
          <button
            type="submit"
            className="btn btn--small"
            disabled={busy || !path.trim()}
            data-testid="ready-connect"
          >
            {t('readiness.project.connect')}
          </button>
        </form>
      )}
    </Item>
  );
}

/**
 * Making a folder the project: the sandbox, a folder from the picker, or a typed path. Leaving a
 * project with unfinished tasks asks first; a folder without Git or a commit is prepared only
 * after the owner's yes.
 */
function useConnect(world: World) {
  const { t } = useTranslation();
  const { run, pick } = useReadiness.getState();
  const open = world.tasks.some((task) => task.source === 'user' && task.status !== 'done');
  const leaving = world.settings.mode === 'real' && open;

  const mayLeave = async () =>
    !leaving ||
    confirmDialog({
      title: t('readiness.project.switchTitle'),
      text: t('readiness.project.switchText'),
      confirm: t('readiness.project.switchYes'),
    });

  const prepare = (path: string, state: FolderState) =>
    confirmDialog({
      title: t('readiness.project.prepareTitle'),
      text: t(state === 'no_git' ? 'readiness.project.prepareNoGit' : 'readiness.project.prepareNoCommit', {
        path,
      }),
      confirm: t('readiness.project.prepareYes'),
    });

  /** `state` is what the folder is when known (the picker says); null finds out by asking the server. */
  const folder = async (path: string, state: FolderState | null) => {
    if (state === 'unsafe' || state === 'missing') {
      useReadiness.setState({ problem: `folder_${state}` });
      return;
    }
    // The same folder again needs no question about leaving it.
    const same = path === world.settings.repoPath;
    if (!same && !(await mayLeave())) return;
    if (state === 'no_git' || state === 'no_commit') {
      if (!(await prepare(path, state))) return;
      await run('project', '/project', { path, prepare: true });
      return;
    }
    const ok = await run('project', '/project', { path, prepare: false });
    // A typed folder without Git: the same question, then again with the owner's yes.
    if (!ok && useReadiness.getState().problem === 'needs_prepare' && (await prepare(path, 'no_git')))
      await run('project', '/project', { path, prepare: true });
  };

  return {
    folder,
    async choose() {
      const picked = await pick();
      if (picked) await folder(picked.path, picked.state);
    },
    async sandbox() {
      if (await mayLeave()) await run('sandbox', '/sandbox');
    },
  };
}

function GithubItem({ readiness }: { readiness: Readiness }) {
  const { t } = useTranslation();
  const working = useReadiness((s) => s.working);
  const run = useReadiness((s) => s.run);
  const { github } = readiness;
  const signIn = github.signIn;
  return (
    <Item
      id="github"
      state={github.ok ? 'ok' : 'optional'}
      title={t('readiness.github.title')}
      note={github.ok ? undefined : t('readiness.optional')}
      text={github.ok ? t('readiness.github.ok') : t(`readiness.github.${github.problem ?? 'signed_out'}`)}
    >
      {signIn?.state === 'running' ? (
        <div className="ready-sign-in" data-testid="ready-github-waiting">
          {signIn.code && (
            <span className="ready-sign-in__text">
              {t('readiness.github.code')}{' '}
              <code className="ready-sign-in__device" data-testid="ready-github-code">
                {signIn.code}
              </code>
            </span>
          )}
          <div className="ready-item__actions">
            {signIn.url && (
              <Outside href={signIn.url} testId="ready-github-page">
                {t('readiness.github.openPage')}
              </Outside>
            )}
            <button
              type="button"
              className="btn btn--small btn--ghost"
              onClick={() => void run('cancel', '/github/cancel')}
              data-testid="ready-github-cancel"
            >
              {t('readiness.github.cancel')}
            </button>
          </div>
        </div>
      ) : (
        !github.ok && (
          <>
            {signIn?.state === 'failed' && (
              <span className="ready-item__failed">
                {t('readiness.github.failed', { error: signIn.error ?? '' })}
              </span>
            )}
            <div className="ready-item__actions">
              {github.problem === 'no_gh' ? (
                <Outside href={READINESS_LINKS.gh} testId="ready-gh-download">
                  {t('readiness.github.download')}
                </Outside>
              ) : (
                <button
                  type="button"
                  className="btn btn--small"
                  onClick={() => void run('github', '/github/sign-in')}
                  disabled={working !== null}
                  data-testid="ready-github-sign-in"
                >
                  {t(signIn ? 'readiness.github.again' : 'readiness.github.signIn')}
                </button>
              )}
            </div>
          </>
        )
      )}
    </Item>
  );
}
