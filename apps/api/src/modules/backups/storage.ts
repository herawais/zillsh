// Talking to a team's S3-compatible storage from the control plane: checking
// access, signing download links, and (T-031) deleting expired backups. The
// backups themselves go straight from the server to the storage (T-028).
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomBytes } from 'node:crypto';

export interface StorageAccess {
  endpoint: string;
  region: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
}

export const BACKUP_FILES = ['database.dump', 'filestore.tar.gz'] as const;
const LINK_SECONDS = 15 * 60;

const client = (s: StorageAccess) =>
  new S3Client({
    endpoint: s.endpoint,
    region: s.region,
    forcePathStyle: true, // works with every S3-compatible server
    credentials: { accessKeyId: s.accessKey, secretAccessKey: s.secretKey },
  });

/** Writes and deletes a small object under `prefix`. Throws with the storage's message. */
export async function checkAccess(
  s: StorageAccess,
  prefix: string,
): Promise<void> {
  const s3 = client(s);
  const key = [prefix, `.zill-check-${randomBytes(6).toString('hex')}`]
    .filter(Boolean)
    .join('/');
  try {
    await s3.send(
      new PutObjectCommand({ Bucket: s.bucket, Key: key, Body: 'zill' }),
    );
    await s3.send(new DeleteObjectCommand({ Bucket: s.bucket, Key: key }));
  } finally {
    s3.destroy();
  }
}

/** Pre-signed links to a backup's two files, valid 15 minutes. */
export async function downloadLinks(s: StorageAccess, key: string) {
  const s3 = client(s);
  try {
    const [database, filestore] = await Promise.all(
      BACKUP_FILES.map((file) =>
        getSignedUrl(
          s3,
          new GetObjectCommand({ Bucket: s.bucket, Key: `${key}/${file}` }),
          {
            expiresIn: LINK_SECONDS,
          },
        ),
      ),
    );
    return { database, filestore, expiresInSeconds: LINK_SECONDS };
  } finally {
    s3.destroy();
  }
}

/** Deletes backups' files from the storage. */
export async function deleteBackups(
  s: StorageAccess,
  keys: string[],
): Promise<void> {
  if (!keys.length) return;
  const s3 = client(s);
  try {
    await s3.send(
      new DeleteObjectsCommand({
        Bucket: s.bucket,
        Delete: {
          Objects: keys.flatMap((key) =>
            BACKUP_FILES.map((file) => ({ Key: `${key}/${file}` })),
          ),
        },
      }),
    );
  } finally {
    s3.destroy();
  }
}

/** The object prefix of a new backup: <prefix>/<team>/<project>/<instance>/<UTC time>. */
export function backupKey(
  prefix: string,
  teamId: string,
  projectSlug: string,
  instanceId: string,
  at = new Date(),
) {
  const stamp = at
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z');
  return [prefix, teamId, projectSlug, instanceId, stamp]
    .filter(Boolean)
    .join('/');
}
