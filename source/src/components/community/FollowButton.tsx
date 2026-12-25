import { useEffect, useState } from 'react';
import { Bookmark } from 'lucide-react';
import { useI18n } from '../../app/i18n';

/**
 * Following a work, kept on this device.
 *
 * There is no account yet, so the list lives here: the person follows a work and
 * finds it under "متابعاتي". When an account exists, this is the list that gets
 * carried up.
 */
const KEY = 'kira:follows';

export function readFollows(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function useFollows(): string[] {
  const [ids, setIds] = useState<string[]>(() => readFollows());
  useEffect(() => {
    const onStorage = () => setIds(readFollows());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return ids;
}

export function FollowButton({ workId }: { workId: string }) {
  const { t } = useI18n();
  const [following, setFollowing] = useState(() => readFollows().includes(workId));

  useEffect(() => {
    setFollowing(readFollows().includes(workId));
  }, [workId]);

  const toggle = () => {
    const ids = readFollows();
    const next = ids.includes(workId) ? ids.filter((id) => id !== workId) : [workId, ...ids];
    try {
      localStorage.setItem(KEY, JSON.stringify(next.slice(0, 500)));
    } catch {
      /* private mode: the choice is not kept */
    }
    setFollowing(next.includes(workId));
  };

  return (
    <button
      type="button"
      onClick={toggle}
      data-testid="follow-button"
      className={
        following
          ? 'inline-flex items-center gap-1 rounded-lg border border-primary px-3 py-1.5 text-[11px] text-primaryLight'
          : 'inline-flex items-center gap-1 rounded-lg border border-line px-3 py-1.5 text-[11px] text-ink'
      }
    >
      <Bookmark size={12} />
      {following ? t('follow.following') : t('follow.follow')}
    </button>
  );
}
