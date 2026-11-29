import { type RefObject, useId } from 'react';
import { changelog } from '../../../shared/about/changelog';
import { repository, type AboutResponse } from '../../../shared/about/contract';
import { usePageData } from '../../hooks/use-page-data';
import { formatCalendarDate, useDateFormat } from '../../lib/date-format';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Loading,
  Notice,
} from '../ui';
import './about.css';

const commit = /^[0-9a-f]{40}$/i;

function Version({ version }: { version: string | null }) {
  if (!version) return <>a development build</>;
  if (!commit.test(version)) return <>version {version}</>;
  return (
    <>
      commit{' '}
      <a href={`${repository}/commit/${version.toLowerCase()}`} target="_blank" rel="noreferrer">
        <code>{version.slice(0, 8).toLowerCase()}</code>
      </a>
    </>
  );
}

function AboutDetails() {
  const id = useId();
  const format = useDateFormat();
  const { data, loading, error, refresh } = usePageData<AboutResponse>('/api/about');
  return (
    <div className="about">
      {data ? (
        <p className="field-hint">
          Running <Version version={data.version} />.{' '}
          <a href={`${repository}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
            Licence
          </a>
          {' · '}
          <a href={`${repository}/blob/main/NOTICE`} target="_blank" rel="noreferrer">
            Notices
          </a>
          {' · '}
          <a href={`${repository}/blob/main/CREDITS.md`} target="_blank" rel="noreferrer">
            Credits
          </a>
        </p>
      ) : loading ? (
        <Loading />
      ) : null}
      {error ? (
        <Notice>
          {error}
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            Try again
          </Button>
        </Notice>
      ) : !data && !loading ? (
        <Notice>
          The version could not be loaded.
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            Try again
          </Button>
        </Notice>
      ) : null}
      <h3 id={`${id}-changes`}>Changes</h3>
      <ul className="about-changes" aria-labelledby={`${id}-changes`}>
        {changelog.map((entry) => (
          <li key={entry.date}>
            <time dateTime={entry.date}>{formatCalendarDate(entry.date, format)}</time>
            <ul>
              {entry.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AboutDialog({
  open,
  onOpenChange,
  returnFocus,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="about-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current?.focus();
        }}
      >
        <DialogTitle>About Agido</DialogTitle>
        <DialogDescription>
          An independent fork of Nod by n8n under the Apache License 2.0, not affiliated with n8n.
        </DialogDescription>
        {open && <AboutDetails />}
        <div className="dialog-actions">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
