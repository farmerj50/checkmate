import { getApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';

export class SpaceStorageUnavailable extends Error {}

// A dedicated private GCS bucket, accessed with the existing Firebase Admin
// identity. Never use legacy public uploads or mint Firebase download tokens.
async function privateBucket() {
  const name = process.env.SPACE_STORAGE_BUCKET;
  if (
    !name ||
    !/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(name) ||
    name === process.env.FIREBASE_STORAGE_BUCKET ||
    /\.(appspot\.com|firebasestorage\.app)$/.test(name)
  ) {
    throw new SpaceStorageUnavailable('Private Space storage is not configured');
  }
  try {
    const bucket = getStorage(getApp()).bucket(name);
    const [metadata] = await bucket.getMetadata();
    if (
      metadata.iamConfiguration?.publicAccessPrevention !== 'enforced' ||
      !metadata.iamConfiguration?.uniformBucketLevelAccess?.enabled
    )
      throw new Error('Bucket must be private');
    const [permissions] = await bucket.iam.testPermissions([
      'storage.objects.create',
      'storage.objects.get',
      'storage.objects.delete',
    ]);
    if (!Object.values(permissions).every(Boolean) || Object.keys(permissions).length !== 3)
      throw new Error('Missing permissions');
    return bucket;
  } catch {
    throw new SpaceStorageUnavailable('Private Space storage could not be verified');
  }
}

export const spaceStorage = {
  async ready(): Promise<boolean> {
    try {
      await privateBucket();
      return true;
    } catch {
      return false;
    }
  },
  async put(key: string, bytes: Buffer) {
    const bucket = await privateBucket();
    await bucket.file(key).save(bytes, {
      resumable: false,
      validation: 'crc32c',
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { contentType: 'image/webp', cacheControl: 'private, no-store' },
    });
  },
  async get(key: string) {
    const bucket = await privateBucket();
    const [bytes] = await bucket.file(key).download({ validation: 'crc32c' });
    return bytes;
  },
  async remove(key: string) {
    const bucket = await privateBucket();
    await bucket.file(key).delete({ ignoreNotFound: true });
  },
};
