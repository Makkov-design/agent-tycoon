import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { saveFileName } from '@agent-tycoon/shared';
import { tError } from '../i18n';
import { useNotify } from '../state/notify';
import { useGame } from '../state/store';
import { Icon } from './Icon';

/** The largest save the server takes (its POST limit); a bigger file is refused before reading. */
export const SAVE_MAX_BYTES = 64 * 1024 * 1024;
/**
 * The largest save the browser demo takes: it keeps the replaced office and the new one in
 * localStorage, which holds about 5 MB per site, so a bigger save would load and then be lost on
 * the next reload.
 */
export const LOCAL_SAVE_MAX_BYTES = 2 * 1024 * 1024;

/** Hands the browser a text file to download. */
function download(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * Save files (milestone 11): download the company as a file, or load one in its place. Loading
 * asks first, naming the file: a save's agent notes, knowledge and tasks reach real agents, which
 * run with full tool access, so only your own or trusted saves belong here. What goes wrong (a
 * file too large, a failed download or read, a refusal such as `save_no_room`) stays under the
 * buttons until the next try.
 */
export function SaveSection({ onLoaded }: { onLoaded: () => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const local = useGame((s) => s.backend) === 'local';
  // On a repository a demo save starts fresh on the way in (decision 18), so it is said first.
  const onRepository = useGame((s) => s.world?.settings.mode === 'real');
  // The full-storage toast may sit behind this dialog, which is where it sends the person.
  const storageFull = useNotify((s) => s.toasts.some((toast) => toast.title === 'toast.storage_full'));

  const exportSave = async () => {
    setProblem(null);
    setBusy(true);
    const text = await useGame.getState().exportSave();
    setBusy(false);
    if (text === null) setProblem('save_export_failed');
    else download(text, saveFileName(Date.now()));
  };

  const pick = (chosen: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!chosen) return;
    setProblem(null);
    if (chosen.size > SAVE_MAX_BYTES) setProblem('save_too_big');
    else if (local && chosen.size > LOCAL_SAVE_MAX_BYTES) setProblem('save_too_big_local');
    else setFile(chosen);
  };

  const load = async () => {
    if (!file) return;
    setBusy(true);
    const refused = await file
      .text()
      .then((text) => useGame.getState().importSave(text))
      // The file itself could not be read.
      .catch(() => 'save_failed');
    setBusy(false);
    setFile(null);
    if (refused) {
      // The notice would show behind this dialog: say it under the buttons instead.
      setProblem(refused);
      useGame.getState().dismissNotice();
      return;
    }
    useNotify.getState().push({ kind: 'ok', icon: 'save', title: 'save.loaded', text: null });
    onLoaded();
  };

  return (
    <div className="field" data-testid="save">
      <span>{t('save.title')}</span>
      <small>{t('save.hint')}</small>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => pick(e.target.files?.[0])}
        data-testid="save-file"
      />
      {file ? (
        <div className="save__confirm" role="alert" data-testid="save-confirm">
          <p>
            <strong>{t('save.confirmTitle', { name: file.name })}</strong>
          </p>
          <p className="muted">{t('save.trust')}</p>
          <p className="muted">{t('save.replace')}</p>
          {onRepository && (
            <p className="muted" data-testid="save-fresh">
              {t('save.fresh')}
            </p>
          )}
          <div className="settings__inline">
            <button
              type="button"
              className="btn btn--danger"
              disabled={busy}
              onClick={() => void load()}
              data-testid="save-load-yes"
            >
              {busy ? t('save.loading') : t('save.loadYes')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setFile(null)}>
              {t('settings.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <div className="settings__inline">
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void exportSave()}
            data-testid="save-export"
          >
            <Icon name="save" /> {t('save.export')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => input.current?.click()}
            data-testid="save-import"
          >
            <Icon name="open" /> {t('save.import')}
          </button>
        </div>
      )}
      {storageFull && !problem && (
        <small className="save__problem" role="alert" data-testid="save-storage-full">
          {tError('storage_full')}
        </small>
      )}
      {problem && (
        <small className="save__problem" role="alert" data-testid="save-problem">
          {tError(problem)}
        </small>
      )}
    </div>
  );
}
