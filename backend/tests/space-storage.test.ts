import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({
  metadata: vi.fn(),
  permissions: vi.fn(),
  save: vi.fn(),
  download: vi.fn(),
  remove: vi.fn(),
  bucket: vi.fn(),
}));
vi.mock('firebase-admin/app', () => ({ getApp: () => ({}) }));
vi.mock('firebase-admin/storage', () => ({ getStorage: () => ({ bucket: mock.bucket }) }));
import { spaceStorage } from '../src/lib/space-storage';

describe('Private Space storage adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SPACE_STORAGE_BUCKET = 'space-private-unit-fixture';
    mock.bucket.mockReturnValue({
      getMetadata: mock.metadata,
      iam: { testPermissions: mock.permissions },
      file: () => ({ save: mock.save, download: mock.download, delete: mock.remove }),
    });
    mock.metadata.mockResolvedValue([
      {
        iamConfiguration: {
          publicAccessPrevention: 'enforced',
          uniformBucketLevelAccess: { enabled: true },
        },
      },
    ]);
    mock.permissions.mockResolvedValue([
      {
        'storage.objects.create': true,
        'storage.objects.get': true,
        'storage.objects.delete': true,
      },
    ]);
  });
  it.each(['', 'legacy.appspot.com', 'legacy.firebasestorage.app', 'gs://bucket'])(
    'rejects missing or default/public Firebase bucket configuration (%s)',
    async (bucket) => {
      process.env.SPACE_STORAGE_BUCKET = bucket;
      expect(await spaceStorage.ready()).toBe(false);
      expect(mock.bucket).not.toHaveBeenCalled();
    }
  );
  it('requires explicit public access prevention, uniform access and valid credentials', async () => {
    mock.metadata.mockResolvedValueOnce([{}]);
    expect(await spaceStorage.ready()).toBe(false);
    mock.metadata.mockRejectedValueOnce(new Error('Credential denied'));
    expect(await spaceStorage.ready()).toBe(false);
    mock.permissions.mockResolvedValueOnce([{ 'storage.objects.get': true }]);
    expect(await spaceStorage.ready()).toBe(false);
    expect(await spaceStorage.ready()).toBe(true);
  });
  it('writes private re-encoded bytes with collision protection and never creates public URLs', async () => {
    const data = Buffer.from('encoded-webp');
    await spaceStorage.put('spaces/owner/random.webp', data);
    expect(mock.save).toHaveBeenCalledWith(
      data,
      expect.objectContaining({
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType: 'image/webp', cacheControl: 'private, no-store' },
      })
    );
    mock.download.mockResolvedValueOnce([data]);
    expect(await spaceStorage.get('spaces/owner/random.webp')).toEqual(data);
    await spaceStorage.remove('spaces/owner/random.webp');
    expect(mock.remove).toHaveBeenCalledWith({ ignoreNotFound: true });
  });
  it('rechecks private bucket settings for every write and read', async () => {
    expect(await spaceStorage.ready()).toBe(true);
    mock.metadata.mockResolvedValue([
      {
        iamConfiguration: {
          publicAccessPrevention: 'inherited',
          uniformBucketLevelAccess: { enabled: true },
        },
      },
    ]);
    await expect(spaceStorage.put('key', Buffer.alloc(1))).rejects.toThrow();
    await expect(spaceStorage.get('key')).rejects.toThrow();
    expect(mock.save).not.toHaveBeenCalled();
    expect(mock.download).not.toHaveBeenCalled();
  });
});
