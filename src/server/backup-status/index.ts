import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  localBackupResults,
  offsiteBackupResults,
  type BackupStatus,
  type BackupStatusResponse,
} from '../../shared/backup-status/contract.ts';

const reportSchema = z.strictObject({
  finishedAt: z.iso.datetime({ offset: true }),
  localResult: z.enum(localBackupResults),
  offsiteResult: z.enum(offsiteBackupResults),
  sizeBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable().default(null),
  errorLabel: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9 ._:()-]{0,79}$/)
    .nullable()
    .default(null),
});

type BackupStatusRow = {
  finished_at: Date;
  local_result: BackupStatus['localResult'];
  offsite_result: BackupStatus['offsiteResult'];
  size_bytes: string | null;
  error_label: string | null;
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
      const report = reportSchema.parse(request.body);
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
