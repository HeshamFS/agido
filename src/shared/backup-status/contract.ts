export const localBackupResults = ['ok', 'failed'] as const;
export const offsiteBackupResults = ['ok', 'failed', 'not configured', 'skipped'] as const;

export interface BackupStatus {
  finishedAt: string;
  localResult: (typeof localBackupResults)[number];
  offsiteResult: (typeof offsiteBackupResults)[number];
  sizeBytes: number | null;
  errorLabel: string | null;
  updatedAt: string;
}

export interface BackupStatusResponse {
  backup: BackupStatus | null;
}
