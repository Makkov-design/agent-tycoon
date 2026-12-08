import { useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_REVIEW_TEXT, awaitsAnswer, disputedTask, lostOut, toGameDate } from '@agent-tycoon/shared';
import type { AgentLogEntry, Task, TaskCi, TaskFile, World } from '@agent-tycoon/shared';
import { tAgentLog, taskNumber, taskTitle } from '../i18n';
import { DIFF_CUT_LINE, taskCost, taskDetails } from '../state/details';
import { useDrafts, useReview } from '../state/review';
import { useGame } from '../state/store';
import { TASK_TABS, useUi } from '../state/ui';
import { Dock } from './Dock';
import { getScene } from './OfficeCanvas';
import { PlanCard, planKey } from './PlanCard';
import { DisputeBox } from './DisputeBox';
import { QuestionBox, askingTask } from './QuestionBox';
import { CheckResult, ResultLink, ReviewCard } from './ReviewCard';
import { TaskReportView } from './TaskReport';
import { subtasksOf } from './TasksDock';
import { Avatar } from './TeamDock';
import { LOG_ICON } from './Feed';
import { Icon, withIcons } from './Icon';

function logTime(entry: AgentLogEntry): string {
  const d = toGameDate(entry.at);
  return `${d.hour.toString().padStart(2, '0')}:${d.minute.toString().padStart(2, '0')}`;
}

/** The task card in the right dock: overview with PR, CI and cost; the changed files and diff; the agent log. */
export function TaskCard({ task, world }: { task: Task; world: World }) {
  const { t } = useTranslation();
  const send = useGame((s) => s.send);
  const selectAgent = useGame((s) => s.selectAgent);
  const tab = useUi((s) => s.taskTab);
  const openTask = useUi((s) => s.openTask);
  const children = subtasksOf(world, task);
  const parent = task.parentId ? world.tasks.find((p) => p.id === task.parentId) : undefined;
  const assignee = world.agents.find((a) => a.id === task.assigneeId);
  const reviewer = world.agents.find((a) => a.id === task.reviewerId);
  const details = taskDetails(task, world);
  const ids = new Set([task.id, ...children.map((c) => c.id)]);
  const log = world.agentLog.filter((entry) => ids.has(entry.taskId)).slice(-120);
  const agentName = (id: string | null) => world.agents.find((a) => a.id === id)?.name ?? '';
  const cost = taskCost(task, children);
  const real = world.settings.mode === 'real' && task.source === 'user';
  const blocked = task.blocked || children.some((c) => c.blocked);
  // Stuck because the app closed under the work, not because the agents failed (decision 53).
  const lost = lostOut(task) || children.some(lostOut);
  const reviewing = real && task.ownerReview === 'waiting';
  const asks = real && askingTask(world, task) !== null;
  // QA still objects after the rounds allowed: the owner settles it (decision 55).
  const disputes = real && disputedTask(world, task) !== null;
  const additions = details.files.reduce((s, f) => s + f.additions, 0);
  const deletions = details.files.reduce((s, f) => s + f.deletions, 0);

  return (
    <Dock
      name="tasks"
      side="right"
      title={t('tasks.card')}
      head={
        <>
          <button
            type="button"
            className="btn btn--icon btn--small btn--ghost"
            onClick={() => openTask(parent ? parent.id : null)}
            title={parent ? t('tasks.backToParent', { task: taskTitle(parent) }) : t('tasks.back')}
            aria-label={parent ? t('tasks.backToParent', { task: taskTitle(parent) }) : t('tasks.back')}
            data-testid="task-back"
          >
            <Icon name="arrowLeft" />
          </button>
          <h2 className="dock__title">{t('tasks.card')}</h2>
          <span className="dock__spacer" />
        </>
      }
    >
      <div className="card" data-testid="task-card">
        <div className="card__head">
          {parent && (
            <button
              type="button"
              className="card__parent muted"
              onClick={() => openTask(parent.id)}
              data-testid="task-parent"
            >
              <Icon name="arrowUp" /> {t('tasks.partOf', { task: taskTitle(parent) })}
            </button>
          )}
          <h3 className="card__title">
            {!task.parentId && <span className="task-num num">#{taskNumber(task)}</span>} {taskTitle(task)}
          </h3>
          <div className="card__meta">
            <span className={`tag role--${task.role}`}>{t(`role.${task.role}`)}</span>
            <span className="tag">{t(`status.${task.status}`)}</span>
            {assignee && (
              <button
                type="button"
                className="tag tag--btn"
                onClick={() => selectAgent(assignee.id)}
                title={t('agent.open')}
              >
                <Avatar agent={assignee} /> {assignee.name}
              </button>
            )}
            {reviewer && (
              <span className="tag" title={t('tasks.reviewer')}>
                <Icon name="search" /> {reviewer.name}
              </span>
            )}
            {task.reworks > 0 && (
              <span className="tag tag--warn">{t('tasks.rework', { count: task.reworks })}</span>
            )}
            {real && task.attempts.failed > 0 && (
              <span className="tag tag--warn">{t('tasks.attempts', { count: task.attempts.failed })}</span>
            )}
            {(blocked || (real && task.plan) || reviewing || asks || disputes) && (
              <span className="tag tag--you">{t('tasks.waitsYou')}</span>
            )}
          </div>
        </div>
        <div className="tabs" role="tablist">
          {TASK_TABS.filter((name) => name !== 'report' || (real && !task.parentId)).map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={tab === name}
              className={`tab ${tab === name ? 'is-on' : ''}`}
              onClick={() => openTask(task.id, name)}
              data-tab={name}
            >
              {t(`tasks.tab.${name}`)}
              {name === 'changes' && details.files.length > 0 && <small>{details.files.length}</small>}
            </button>
          ))}
        </div>

        {tab === 'overview' && (
          <div className="card__body">
            {asks && <QuestionBox task={task} world={world} />}
            {disputes && <DisputeBox task={task} world={world} />}
            {real && task.plan && <PlanCard key={planKey(task)} task={task} world={world} />}
            {reviewing && <ReviewCard task={task} world={world} />}
            {task.check && <CheckResult check={task.check} />}
            {blocked && real && (
              <div className="notice notice--warn">
                <span className="notice__ico">
                  <Icon name="blocked" />
                </span>
                <div>
                  <div className="notice__title">{t('tasks.blockedTitle')}</div>
                  <div className="notice__text">{t(lost ? 'tasks.blockedLost' : 'tasks.blocked')}</div>
                </div>
              </div>
            )}
            {!real && task.source === 'user' && <p className="hint">{withIcons(t('tasks.simHint'))}</p>}
            {task.description && (
              <section className="section">
                <h4 className="section__title">{t('tasks.descriptionTitle')}</h4>
                <p>{task.description}</p>
              </section>
            )}
            {(task.prUrl || task.branch) && (
              <section className="section">
                <h4 className="section__title">{t('tasks.pr')}</h4>
                <div className="pr">
                  <span className="pr__ico">
                    <Icon name={task.prUrl ? 'pr' : 'branch'} />
                  </span>
                  <div className="pr__body">
                    <div className="pr__title">
                      {task.prUrl ? prLabel(task.prUrl) : t('tasks.branchOnly')}
                    </div>
                    <div className="pr__sub">
                      {details.ci ? (
                        <CiBadge ci={details.ci} />
                      ) : (
                        task.prUrl && (
                          <span className="ci ci--none" data-testid="ci-none">
                            <i /> {t('tasks.ci.none')}
                          </span>
                        )
                      )}
                      {task.branch && <code className="mono">{task.branch}</code>}
                    </div>
                  </div>
                  <div className="pr__actions">
                    {/* While the work waits for review, the review card above has the same link. */}
                    {real && task.branch && !reviewing && <ResultLink task={task} />}
                    {task.prUrl && (
                      <a className="btn btn--small" href={task.prUrl} target="_blank" rel="noreferrer">
                        {t('tasks.openPr')} <Icon name="external" />
                      </a>
                    )}
                  </div>
                </div>
              </section>
            )}
            {(real || details.usage) && (
              <section className="section" data-testid="task-cost">
                <h4 className="section__title">{t('tasks.cost')}</h4>
                <div className="stat-row">
                  <div className="stat num">
                    <b>${cost.toFixed(2)}</b>
                    <span>{t('tasks.costTotal')}</span>
                  </div>
                  <div
                    className="stat num"
                    title={
                      details.usage
                        ? t('tasks.tokensHint', {
                            input: formatTokens(details.usage.inputTokens),
                            output: formatTokens(details.usage.outputTokens),
                            cache: formatTokens(
                              details.usage.cacheReadTokens + details.usage.cacheWriteTokens,
                            ),
                          })
                        : undefined
                    }
                  >
                    <b>
                      {details.usage
                        ? formatTokens(details.usage.inputTokens + details.usage.outputTokens)
                        : '—'}
                    </b>
                    <span>{t('tasks.tokens')}</span>
                  </div>
                  <div className="stat num">
                    <b>{details.usage ? details.usage.runs : '—'}</b>
                    <span>{t('tasks.runs')}</span>
                  </div>
                </div>
                {details.sample && <p className="hint hint--small">{t('tasks.sampleCost')}</p>}
              </section>
            )}
            {children.length > 0 && (
              <section className="section">
                <h4 className="section__title">{t('tasks.subtasksTitle')}</h4>
                {children.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className={`sub sub--btn sub--${c.status}`}
                    onClick={() =>
                      openTask(c.id, taskDetails(c, world).files.length > 0 ? 'changes' : 'overview')
                    }
                    title={t('tasks.openSubtask')}
                    data-subtask={c.id}
                  >
                    <i
                      className={`tick ${c.status === 'done' ? 'tick--on' : c.status === 'backlog' ? '' : 'tick--run'}`}
                    />
                    <span>
                      <span className={`role--${c.role}`}>{t(`role.${c.role}`)}</span> · {taskTitle(c)}
                      {(c.blocked || (real && (awaitsAnswer(c) || c.dispute !== null))) && (
                        <span className="tag tag--you">{t('tasks.waitsYou')}</span>
                      )}
                    </span>
                    <span className="sub__status">{t(`status.${c.status}`)}</span>
                  </button>
                ))}
              </section>
            )}
            {task.summary && (
              <section className="section">
                <h4 className="section__title">{t('tasks.summary')}</h4>
                <p className="pre">{task.summary}</p>
              </section>
            )}
            {task.reviewNotes && (
              <section className="section">
                <h4 className="section__title">{t('tasks.reviewNotes')}</h4>
                <p className="pre">{task.reviewNotes}</p>
              </section>
            )}
          </div>
        )}

        {tab === 'changes' && (
          <Changes
            files={details.files}
            diff={details.diff}
            sample={details.sample}
            additions={additions}
            deletions={deletions}
            review={reviewing ? { taskId: task.id } : undefined}
          />
        )}

        {tab === 'report' && real && !task.parentId && <TaskReportView world={world} taskId={task.id} />}

        {tab === 'log' && (
          <div className="card__body">
            {log.length === 0 ? (
              <p className="empty">{real ? t('tasks.noLog') : t('tasks.simLog')}</p>
            ) : (
              <ol className="log">
                {log.map((entry) => (
                  <li key={entry.id} className={`log__item log__item--${entry.kind}`}>
                    <time>{logTime(entry)}</time>
                    <Icon name={LOG_ICON[entry.kind]} />
                    <span>
                      {entry.agentId && <b>{agentName(entry.agentId)} </b>}
                      {tAgentLog(entry.text)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        )}

        <div className="card__actions">
          {real && blocked && task.status !== 'done' && (
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => send({ type: 'retry_task', taskId: task.id })}
              data-testid="task-retry"
            >
              <Icon name="retry" /> {t('tasks.retry')}
            </button>
          )}
          {task.status !== 'done' && task.source === 'user' && (
            <button
              type="button"
              className="btn btn--ghost btn--danger"
              onClick={() => {
                send({ type: 'cancel_task', taskId: task.id });
                openTask(null);
              }}
            >
              {t('tasks.cancelTask')}
            </button>
          )}
          <span className="dock__spacer" />
          {assignee && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                selectAgent(assignee.id);
                getScene()?.focusOn(assignee.id);
              }}
              title={t('agent.focusHint')}
            >
              <Icon name="focus" /> {assignee.name}
            </button>
          )}
        </div>
      </div>
    </Dock>
  );
}

/** The PR's checks: a link to them when the forge gave one. */
function CiBadge({ ci }: { ci: TaskCi }) {
  const { t } = useTranslation();
  const body = (
    <>
      <i /> {t(`tasks.ci.${ci.state}`)}
    </>
  );
  return ci.url ? (
    <a className={`ci ci--${ci.state}`} href={ci.url} target="_blank" rel="noreferrer" data-testid="ci-link">
      {body} <Icon name="external" />
    </a>
  ) : (
    <span className={`ci ci--${ci.state}`}>{body}</span>
  );
}

function prLabel(url: string): string {
  const m = /\/pull\/(\d+)/.exec(url);
  return m ? `PR #${m[1]}` : url.replace(/^https?:\/\//, '');
}

function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n);
}

function Changes({
  files,
  diff,
  sample,
  additions,
  deletions,
  review,
}: {
  files: TaskFile[];
  diff: string | null;
  sample: boolean;
  additions: number;
  deletions: number;
  review?: DiffReview;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState(0);
  if (files.length === 0) {
    return (
      <div className="card__body">
        <p className="empty">{t('tasks.noChanges')}</p>
      </div>
    );
  }
  return (
    <div className="card__body">
      {sample && <p className="hint hint--small">{t('tasks.sampleChanges')}</p>}
      <section className="section">
        <h4 className="section__title">
          {t('tasks.files')} · <span className="plus">+{additions}</span>{' '}
          <span className="minus">−{deletions}</span>
        </h4>
        <div className="files">
          {files.map((f, i) => {
            const slash = f.path.lastIndexOf('/');
            return (
              <button
                key={f.path}
                type="button"
                className={`file ${i === selected ? 'is-on' : ''}`}
                onClick={() => setSelected(i)}
                data-file={f.path}
              >
                <span className="file__path">
                  <span className="faint">{slash >= 0 ? f.path.slice(0, slash + 1) : ''}</span>
                  <b>{slash >= 0 ? f.path.slice(slash + 1) : f.path}</b>
                </span>
                <span className="num">
                  <span className="plus">+{f.additions}</span> <span className="minus">−{f.deletions}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>
      {review && <p className="hint hint--small">{t('review.howTo')}</p>}
      {diff && <Diff text={diff} file={files[selected]?.path ?? ''} review={review} />}
    </div>
  );
}

/**
 * The path a `--- a/x` or `+++ b/x` header names, without the side prefix and any timestamp: compared
 * exactly, so `src/a.ts` never picks the section of `src/a.tsx`.
 */
export function headerPath(line: string | undefined): string | null {
  const m = /^(?:---|\+\+\+) (.+?)(?:\t.*)?$/.exec(line ?? '');
  if (!m || m[1] === '/dev/null') return null;
  return m[1]!.replace(/^[ab]\//, '');
}

type DiffKind = 'meta' | 'hunk' | 'add' | 'del' | 'ctx';

/**
 * The kind of every diff line. A hunk's header says how many old and new lines it holds, so a
 * line inside a hunk is a change or context even when it starts with `---` or `+++` (a removed
 * `-- x` or an added `++ x`); headers count only between hunks.
 */
export function diffKinds(lines: readonly string[]): DiffKind[] {
  let oldLeft = 0;
  let newLeft = 0;
  return lines.map((line) => {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith('\\')) return 'meta';
      if (line.startsWith('+')) {
        newLeft--;
        return 'add';
      }
      if (line.startsWith('-')) {
        oldLeft--;
        return 'del';
      }
      oldLeft--;
      newLeft--;
      return 'ctx';
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      oldLeft = hunk[1] === undefined ? 1 : Number(hunk[1]);
      newLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
      return 'hunk';
    }
    if (line.startsWith('+++') || line.startsWith('---')) return 'meta';
    if (line.startsWith('@@')) return 'hunk';
    // A diff without hunk counts (or cut short): read the line by its first character. Anything
    // else between hunks (`\ No newline at end of file`, the next file's `diff --git` and `index`
    // lines) is not a line of the file.
    if (line.startsWith('+')) return 'add';
    if (line.startsWith('-')) return 'del';
    return line === '' || line.startsWith(' ') ? 'ctx' : 'meta';
  });
}

/**
 * The line number in the new file of every diff line (added and context lines; null for the
 * rest), read from the hunk headers: the numbers a review comment refers to.
 */
export function newLineNumbers(lines: string[]): (number | null)[] {
  const kinds = diffKinds(lines);
  let next: number | null = null;
  return lines.map((line, i) => {
    const kind = kinds[i];
    if (kind === 'hunk') {
      const m = /\+(\d+)/.exec(line);
      next = m ? Number(m[1]) : null;
      return null;
    }
    if (next === null || kind === 'meta' || kind === 'del') return null;
    return next++;
  });
}

/** Comments on the owner's review: drafted on a line of `file`, or on the whole file. */
interface DiffReview {
  taskId: string;
}

/**
 * Renders a unified diff with coloured added and removed lines: the section of `file` when the
 * diff has file headers, the whole text when it has none. A file the diff does not cover (its
 * section fell beyond the server's cut) gets a note instead of someone else's changes. While the
 * work waits for the owner's review, every line of the new file takes a comment (milestone 14).
 */
export function Diff({ text, file, review }: { text: string; file: string; review?: DiffReview }) {
  const { t } = useTranslation();
  const lines = text.split('\n');
  // The server cuts a long diff and says so on its last line; show that in words, not as context.
  const cut = lines.findIndex((l) => DIFF_CUT_LINE.test(l));
  if (cut >= 0) lines.length = cut;
  const kinds = diffKinds(lines);
  const starts = lines
    .map((l, i) => (kinds[i] === 'meta' && l.startsWith('--- ') ? i : -1))
    .filter((i) => i >= 0);
  let slice = lines;
  if (starts.length > 0) {
    const idx = starts.findIndex((i) => headerPath(lines[i]) === file || headerPath(lines[i + 1]) === file);
    slice = idx >= 0 ? lines.slice(starts[idx], starts[idx + 1] ?? lines.length) : [];
  }
  const sliceKinds = diffKinds(slice);
  if (slice.length === 0) {
    return (
      <div className="diff" data-testid="diff">
        <p className="empty" data-testid="diff-missing">
          {t(cut >= 0 ? 'tasks.diffBeyondCut' : 'tasks.diffMissing')}
        </p>
      </div>
    );
  }
  return (
    <div className="diff" data-testid="diff">
      {review ? (
        <ReviewLines key={file} lines={slice} file={file} taskId={review.taskId} />
      ) : (
        <pre>
          {slice.map((line, i) => (
            <span key={i} className={`diff__line diff__line--${sliceKinds[i]}`}>
              {line}
              {'\n'}
            </span>
          ))}
        </pre>
      )}
      {cut >= 0 && (
        <p className="hint hint--small" data-testid="diff-cut">
          {t('tasks.diffCut')}
        </p>
      )}
    </div>
  );
}

/** The diff lines of one file with a comment button on each line of the new file. */
function ReviewLines({ lines, file, taskId }: { lines: string[]; file: string; taskId: string }) {
  const { t } = useTranslation();
  const drafts = useDrafts(taskId);
  const add = useReview((s) => s.add);
  // The line being commented: a number, 'file' for the whole file, or nothing.
  const [editing, setEditing] = useState<number | 'file' | null>(null);
  const [text, setText] = useState('');
  const numbers = newLineNumbers(lines);
  const kinds = diffKinds(lines);
  const mine = drafts.filter((c) => c.path === file);
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const body = text.trim();
    if (!body || editing === null || !file) return;
    add(taskId, { path: file, line: editing === 'file' ? null : editing, text: body });
    setText('');
    setEditing(null);
  };
  const form = (
    <form className="diff__form" onSubmit={save} data-testid="diff-comment-form">
      <textarea
        className="input"
        rows={2}
        maxLength={MAX_REVIEW_TEXT}
        value={text}
        placeholder={t('review.commentPlaceholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            setEditing(null);
          }
        }}
        aria-label={t('review.comment')}
        data-testid="diff-comment-text"
        autoFocus
      />
      <div className="plan__actions">
        <button type="submit" className="btn btn--small btn--primary" disabled={!text.trim()}>
          {t('review.addComment')}
        </button>
        <button type="button" className="btn btn--small btn--ghost" onClick={() => setEditing(null)}>
          {t('plan.cancel')}
        </button>
      </div>
    </form>
  );
  const notes = (line: number | null) =>
    mine
      .filter((c) => c.line === line)
      .map((c, i) => (
        <div key={`${line ?? 'file'}:${i}`} className="diff__note" data-testid="diff-note">
          <Icon name="chat" /> {c.text}
        </div>
      ));
  return (
    <div className="diff__rows">
      <div className="diff__file-actions">
        <button
          type="button"
          className="btn btn--small btn--ghost"
          onClick={() => setEditing('file')}
          data-testid="diff-comment-file"
        >
          <Icon name="chat" /> {t('review.commentFile')}
        </button>
      </div>
      {notes(null)}
      {editing === 'file' && form}
      {lines.map((line, i) => {
        const n = numbers[i] ?? null;
        return (
          <div key={i}>
            <div className={`diff__row diff__row--${kinds[i]}`}>
              {n === null ? (
                <span className="diff__gutter" />
              ) : (
                <button
                  type="button"
                  className="diff__gutter diff__gutter--btn num"
                  onClick={() => setEditing(n)}
                  title={t('review.commentLine', { line: n })}
                  aria-label={t('review.commentLine', { line: n })}
                  data-line={n}
                >
                  {n}
                </button>
              )}
              <span className={`diff__line diff__line--${kinds[i]}`}>{line}</span>
            </div>
            {n !== null && notes(n)}
            {n !== null && editing === n && form}
          </div>
        );
      })}
    </div>
  );
}
