import { useId } from 'react';
import type {
  BackupStatus as Backup,
  BackupStatusResponse,
} from '../../../shared/backup-status/contract';
import { usePageData } from '../../hooks/use-page-data';
import { formatDateTime, useDateFormat } from '../../lib/date-format';
import { Button, Loading, Notice } from '../ui';
import './backup-status.css';

const errorLabels: Record<NonNullable<Backup['errorLabel']>, string> = {
  'backup-failed': 'the local backup failed',
  'upload-failed': 'the off-site upload failed',
  'prune-failed': 'old backups could not be removed',
  'report-retried': 'reported after a retry',
  other: 'unknown error',
};

function Result({ place, result }: { place: string; result: string }) {
  return (
    <span className={result === 'failed' ? 'backup-status-failed' : undefined}>
      {place} {result}
    </span>
  );
}

export function BackupStatus() {
  const id = useId();
  const format = useDateFormat();
  const { data, loading, error, refresh } = usePageData<BackupStatusResponse>('/api/backup-status');
  const backup = data?.backup;
  const failed =
    backup?.localResult === 'failed' ||
    backup?.offsiteResult === 'failed' ||
    (backup?.errorLabel !== undefined &&
      backup.errorLabel !== null &&
      backup.errorLabel !== 'report-retried');
  return (
    <section className="account-region" aria-labelledby={`${id}-backup`}>
      <h3 id={`${id}-backup`}>Last run</h3>
      {data ? (
        <p className="field-hint">
          {backup ? (
            <>
              Last backup:{' '}
              <time dateTime={backup.finishedAt}>{formatDateTime(backup.finishedAt, format)}</time>,{' '}
              <Result place="local" result={backup.localResult} />,{' '}
              <Result place="off-site" result={backup.offsiteResult} />
              {backup.errorLabel && (
                <span className={failed ? 'backup-status-failed' : undefined}>
                  {' '}
                  ({errorLabels[backup.errorLabel]})
                </span>
              )}
            </>
          ) : (
            'No backup recorded yet.'
          )}
        </p>
      ) : null}
      {data && error ? (
        <Notice>
          {error}
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            Try again
          </Button>
        </Notice>
      ) : null}
      {data ? null : loading ? (
        <Loading />
      ) : (
        <Notice>
          {error || 'The last backup could not be loaded.'}
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            Try again
          </Button>
        </Notice>
      )}
    </section>
  );
}
