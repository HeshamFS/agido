import { useId } from 'react';
import { changelog } from '../../../shared/about/changelog';
import { repository, type AboutResponse } from '../../../shared/about/contract';
import { usePageData } from '../../hooks/use-page-data';
import { formatCalendarDate, useDateFormat } from '../../lib/date-format';
import { Button, Loading, Notice } from '../ui';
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

export function About() {
  const id = useId();
  const format = useDateFormat();
  const { data, loading, error, refresh } = usePageData<AboutResponse>('/api/about');
  return (
    <section className="account-region account-links about" aria-labelledby={`${id}-about`}>
      <h3 id={`${id}-about`}>About</h3>
      {data ? (
        <p className="field-hint">
          Agido, <Version version={data.version} />. An independent fork of Nod by n8n under the
          Apache License 2.0, not affiliated with n8n.{' '}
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
          {error || 'The version could not be loaded.'}
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            Try again
          </Button>
        </Notice>
      )}
      <h4 id={`${id}-changes`}>Recent changes</h4>
      <ul className="about-changes" aria-labelledby={`${id}-changes`}>
        {changelog.slice(0, 3).map((entry) => (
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
    </section>
  );
}
