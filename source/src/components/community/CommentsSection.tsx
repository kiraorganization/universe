import { useCallback, useEffect, useState } from 'react';
import { Flag, MessageSquare, Send } from 'lucide-react';
import { useI18n } from '../../app/i18n';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Field';
import {
  communityMessage,
  listComments,
  postComment,
  reportComment,
  type CommunityComment,
} from '../../services/api/community';

/**
 * Comments under a work and under a chapter. The name is minted by the server,
 * so nobody signs up; a report hides a comment after three different readers
 * flag it. Every state is visible: loading, empty, error with a retry.
 */
export function CommentsSection({
  workId,
  chapterId,
  title,
}: {
  workId: string;
  chapterId?: string | null;
  title?: string;
}) {
  const { t } = useI18n();
  const [rows, setRows] = useState<CommunityComment[] | null>(null);
  const [total, setTotal] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [reported, setReported] = useState<Set<string>>(new Set());
  const [reload, setReload] = useState(0);

  const load = useCallback(
    async (next?: string | null) => {
      setError(null);
      try {
        const page = await listComments(workId, chapterId ?? null, next ?? null);
        setRows((prev) => (next && prev ? [...prev, ...page.comments] : page.comments));
        setTotal(page.total);
        setCursor(page.nextCursor);
      } catch (err) {
        setError(communityMessage(err, t));
        setRows((prev) => prev ?? []);
      }
    },
    [workId, chapterId, t],
  );

  useEffect(() => {
    setRows(null);
    setCursor(null);
    void load(null);
  }, [load, reload]);

  const send = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      const created = await postComment(workId, chapterId ?? null, body);
      setRows((prev) => [created, ...(prev ?? [])]);
      setTotal((n) => n + 1);
      setDraft('');
    } catch (err) {
      setError(communityMessage(err, t));
    } finally {
      setSending(false);
    }
  };

  const flag = async (id: string) => {
    try {
      await reportComment(id);
      setReported((prev) => new Set(prev).add(id));
    } catch (err) {
      setError(communityMessage(err, t));
    }
  };

  return (
    <section className="space-y-3 rounded-xl2 border border-line bg-surface p-3" data-testid="comments">
      <header className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <MessageSquare size={14} className="text-primaryLight" />
          {title ?? t('comments.title')}
        </h2>
        <span className="text-[11px] text-muted" data-testid="comments-total">
          {total}
        </span>
      </header>

      <div className="flex gap-2">
        <Input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t('comments.placeholder')}
          maxLength={600}
          className="flex-1"
          data-testid="comment-input"
          onKeyDown={(event) => {
            if (event.key === 'Enter') void send();
          }}
        />
        <Button
          variant="primary"
          icon={<Send size={14} />}
          onClick={() => void send()}
          loading={sending}
          disabled={!draft.trim()}
          data-testid="comment-send"
        >
          {t('comments.send')}
        </Button>
      </div>

      {error ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-danger/40 px-2 py-1.5" data-testid="comments-error">
          <p className="text-[11px] text-danger">{error}</p>
          <Button size="sm" variant="secondary" onClick={() => setReload((n) => n + 1)}>
            {t('common.retry')}
          </Button>
        </div>
      ) : null}

      {rows === null ? (
        <p className="text-[11px] text-muted">{t('common.loading')}</p>
      ) : rows.length === 0 ? (
        <p className="text-[11px] text-muted" data-testid="comments-empty">
          {t('comments.empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="rounded-lg border border-line/60 px-2.5 py-2" data-testid={`comment-${row.id}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-primaryLight">{row.name}</span>
                <button
                  type="button"
                  onClick={() => void flag(row.id)}
                  disabled={reported.has(row.id)}
                  title={t('comments.report')}
                  data-testid={`comment-report-${row.id}`}
                  className="text-[10px] text-muted disabled:opacity-40"
                >
                  <Flag size={11} />
                </button>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[12px] leading-5 text-ink">{row.body}</p>
            </li>
          ))}
        </ul>
      )}

      {cursor ? (
        <Button size="sm" variant="secondary" onClick={() => void load(cursor)} data-testid="comments-more">
          {t('comments.more')}
        </Button>
      ) : null}
    </section>
  );
}
