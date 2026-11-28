export const localBackupResults = ['ok', 'failed'] as const;
export const offsiteBackupResults = ['ok', 'failed', 'not configured', 'skipped'] as const;
export const backupErrorCodes = [
  'backup-failed',
  'upload-failed',
  'prune-failed',
  'report-retried',
  'other',
] as const;

export interface BackupStatus {
  finishedAt: string;
  localResult: (typeof localBackupResults)[number];
  offsiteResult: (typeof offsiteBackupResults)[number];
  sizeBytes: number | null;
  errorLabel: (typeof backupErrorCodes)[number] | null;
  updatedAt: string;
}

export interface BackupStatusResponse {
  backup: BackupStatus | null;
}
