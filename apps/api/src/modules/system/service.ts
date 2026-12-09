import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * State of the automatic backups (SPEC §11.1). docker/backup/backup.sh writes two small files in
 * the backup folder, which the API reads (mounted read-only):
 *   last-success: "<ISO time> <file> <size>"      last-error: "<ISO time> <message>"
 */
export interface BackupStatus {
  configured: boolean;
  lastSuccess: { at: string; file: string; size: string } | null;
  lastError: { at: string; message: string } | null;
}

async function firstLine(path: string): Promise<string | null> {
  try {
    return (await readFile(path, 'utf8')).split('\n')[0]!.trim() || null;
  } catch {
    return null;
  }
}

const isoTime = (raw: string | undefined): string | null => {
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

export async function backupStatus(dir: string | undefined): Promise<BackupStatus> {
  if (!dir) return { configured: false, lastSuccess: null, lastError: null };
  const [success, error] = await Promise.all([firstLine(join(dir, 'last-success')), firstLine(join(dir, 'last-error'))]);
  let lastSuccess: BackupStatus['lastSuccess'] = null;
  if (success) {
    const [time, file = '', size = ''] = success.split(/\s+/);
    const at = isoTime(time);
    if (at) lastSuccess = { at, file, size };
  }
  let lastError: BackupStatus['lastError'] = null;
  if (error) {
    const space = error.indexOf(' ');
    const at = isoTime(space > 0 ? error.slice(0, space) : error);
    if (at) lastError = { at, message: space > 0 ? error.slice(space + 1) : '' };
  }
  return { configured: true, lastSuccess, lastError };
}
