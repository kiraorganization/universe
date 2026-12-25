import { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { fetchPriority, requestPriority } from '../../services/api/priority';

/**
 * Ask the manager to pick a work up.
 *
 * The request is optional and short: a note is a courtesy, not a form. Once a work
 * has an open request the button says so and stops offering the same thing again,
 * for this work and for everyone looking at it.
 */
export function PriorityButton({
  workId,
  incomplete,
  title,
  slug,
  section,
}: {
  workId: string;
  incomplete?: boolean;
  title?: string | null;
  slug?: string | null;
  section?: string | null;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'open' | 'failed'>('idle');

  useEffect(() => {
    let alive = true;
    fetchPriority([workId]).then((rows) => {
      if (alive && rows[workId]) setState('open');
    });
    return () => {
      alive = false;
    };
  }, [workId]);

  const send = async () => {
    setState('sending');
    try {
      await requestPriority(workId, note.trim().slice(0, 60) || undefined, { title, slug, section });
      setState('sent');
      setOpen(false);
    } catch {
      setState('failed');
    }
  };

  const busy = state === 'open' || state === 'sent' || state === 'sending';

  return (
    <div className="space-y-2" data-testid="priority">
      {incomplete ? (
        <span className="inline-flex items-center gap-1 rounded bg-warn/15 px-1.5 py-0.5 text-[10px] text-warn" data-testid="priority-badge">
          <Sparkles size={10} />
          {t('priority.badge')}
        </span>
      ) : null}
      <div>
        <button
          type="button"
          disabled={busy}
          onClick={() => setOpen((value) => !value)}
          data-testid="priority-button"
          className="rounded-lg border border-line px-3 py-1.5 text-[11px] text-ink disabled:opacity-60"
        >
          {state === 'open' ? t('priority.open') : state === 'sent' ? t('priority.sent') : t('priority.ask')}
        </button>
      </div>
      {open && !busy ? (
        <div className="flex flex-wrap items-center gap-2" data-testid="priority-form">
          <input
            value={note}
            onChange={(event) => setNote(event.target.value.slice(0, 60))}
            maxLength={60}
            placeholder={t('priority.notePlaceholder')}
            className="min-w-[180px] flex-1 rounded-lg border border-line bg-card px-2 py-1.5 text-[12px] text-ink"
            data-testid="priority-note"
          />
          <button
            type="button"
            onClick={() => void send()}
            data-testid="priority-send"
            className="rounded-lg bg-primary px-3 py-1.5 text-[11px] text-white"
          >
            {t('priority.send')}
          </button>
          <span className="text-[10px] text-muted">{note.length}/60</span>
        </div>
      ) : null}
      {state === 'failed' ? (
        <p className="text-[10px] text-danger" data-testid="priority-failed">{t('priority.failed')}</p>
      ) : null}
    </div>
  );
}
