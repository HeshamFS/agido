import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  backupErrorCodes,
  localBackupResults,
  offsiteBackupResults,
  type BackupStatus,
  type BackupStatusResponse,
} from '../../shared/backup-status/contract.ts';

const earliest = Date.UTC(2020, 0, 1);
const reasons = {
  finishedAt:
    'finishedAt must be an ISO 8601 time with an offset, from 2020 to at most one day ahead.',
  localResult: 'localResult must be ok or failed.',
  offsiteResult: 'offsiteResult must be ok, failed, not configured or skipped.',
  sizeBytes: 'sizeBytes must be a whole number of bytes or null.',
  errorLabel: `errorLabel must be ${backupErrorCodes.join(', ')} or null.`,
};

const reportSchema = z.strictObject({
  finishedAt: z.iso
    .datetime({ offset: true })
    .refine((value) => {
      const time = Date.parse(value);
      return time >= earliest && time <= Date.now() + 86_400_000;
    })
    .transform((value) => new Date(value).toISOString()),
  localResult: z.enum(localBackupResults),
  offsiteResult: z.enum(offsiteBackupResults),
  sizeBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable().default(null),
  errorLabel: z.enum(backupErrorCodes).nullable().default(null),
});

function parseReport(body: unknown) {
  const parsed = reportSchema.safeParse(body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const field = issue.path[0];
  const reason =
    typeof field === 'string' && Object.hasOwn(reasons, field)
      ? reasons[field as keyof typeof reasons]
      : issue.code === 'unrecognized_keys'
        ? `The backup report has an unknown field. Send only ${Object.keys(reasons).join(', ')}.`
        : 'Send the backup report as a JSON object.';
  throw Object.assign(new Error(reason), { statusCode: 400 });
}

type BackupStatusRow = {
  finished_at: Date;
  local_result: BackupStatus['localResult'];
  offsite_result: BackupStatus['offsiteResult'];
  size_bytes: string | null;
  error_label: BackupStatus['errorLabel'];
  updated_at: Date;
};

const columns = 'finished_at,local_result,offsite_result,size_bytes,error_label,updated_at';

function view(row: BackupStatusRow): BackupStatus {
  return {
    finishedAt: row.finished_at.toISOString(),
    localResult: row.local_result,
    offsiteResult: row.offsite_result,
    sizeBytes: row.size_bytes === null ? null : Number(row.size_bytes),
    errorLabel: row.error_label,
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function registerBackupStatus(
  app: FastifyInstance,
  options: { pool: Pool; ownerId: string },
) {
  await options.pool.query(`CREATE TABLE IF NOT EXISTS backup_status (
    owner_id text PRIMARY KEY, finished_at timestamptz NOT NULL, local_result text NOT NULL,
    offsite_result text NOT NULL, size_bytes bigint, error_label text,
    updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  app.get('/api/backup-status', async (): Promise<BackupStatusResponse> => {
    const result = await options.pool.query<BackupStatusRow>(
      `SELECT ${columns} FROM backup_status WHERE owner_id=$1`,
      [options.ownerId],
    );
    return { backup: result.rows[0] ? view(result.rows[0]) : null };
  });
  app.put(
    '/api/backup-status',
    { bodyLimit: 4096 },
    async (request): Promise<BackupStatusResponse> => {
      const report = parseReport(request.body);
      const result = await options.pool.query<BackupStatusRow>(
        `INSERT INTO backup_status(owner_id,finished_at,local_result,offsite_result,size_bytes,error_label,updated_at)
         VALUES($1,$2,$3,$4,$5,$6,now())
         ON CONFLICT (owner_id) DO UPDATE SET finished_at=EXCLUDED.finished_at,
           local_result=EXCLUDED.local_result,offsite_result=EXCLUDED.offsite_result,
           size_bytes=EXCLUDED.size_bytes,error_label=EXCLUDED.error_label,updated_at=now()
         RETURNING ${columns}`,
        [
          options.ownerId,
          report.finishedAt,
          report.localResult,
          report.offsiteResult,
          report.sizeBytes,
          report.errorLabel,
        ],
      );
      return { backup: view(result.rows[0]) };
    },
  );
}
