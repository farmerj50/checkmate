import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { prisma } from '../src/lib/prisma';
import { defaultSpaceConfig } from '../src/lib/space-config';
import { resetDb, createUser, authHeader, A, B, request, app } from './test.helpers';

const objects = vi.hoisted(() => new Map<string, Buffer>());
const storage = vi.hoisted(() => ({ available: true }));
vi.mock('../src/lib/space-storage', () => ({
  SpaceStorageUnavailable: class extends Error {},
  spaceStorage: {
    ready: async () => storage.available,
    put: async (key: string, data: Buffer) => {
      objects.set(key, data);
    },
    get: async (key: string) => objects.get(key),
    remove: async (key: string) => {
      objects.delete(key);
    },
  },
}));

describe('Your Space privacy, publication and media with PostgreSQL', () => {
  let alice: string;
  let bob: string;
  beforeEach(async () => {
    process.env.YOUR_SPACE_ENABLED = 'true';
    storage.available = true;
    objects.clear();
    await resetDb();
    alice = (await createUser(A, 'Alice'))!.id;
    bob = (await createUser(B, 'Bob'))!.id;
  });
  afterAll(async () => {
    await resetDb();
    delete process.env.YOUR_SPACE_ENABLED;
  });
  const own = () => request(app).get('/api/spaces/me').set(authHeader(A));
  const save = (version: number, config = defaultSpaceConfig) =>
    request(app).put('/api/spaces/me/draft').set(authHeader(A)).send({ version, config });
  const publish = (version: number) =>
    request(app).post('/api/spaces/me/publish').set(authHeader(A)).send({ version });
  const visitor = () =>
    request(app)
      .get('/api/spaces/users/' + alice)
      .set(authHeader(B));
  async function image() {
    const png = await sharp({
      create: { width: 64, height: 32, channels: 3, background: '#123456' },
    })
      .png()
      .toBuffer();
    return request(app)
      .post('/api/spaces/me/media')
      .set(authHeader(A))
      .attach('image', png, { filename: 'image.png', contentType: 'image/png' });
  }

  it('is disabled by default and requires authentication, including media', async () => {
    expect((await request(app).get('/api/spaces/me')).status).toBe(401);
    expect((await request(app).get('/api/spaces/media/unknown')).status).toBe(401);
    delete process.env.YOUR_SPACE_ENABLED;
    expect((await own()).status).toBe(404);
    expect((await request(app).get('/api/spaces/capabilities').set(authHeader(A))).body).toEqual({
      enabled: false,
      uploads: false,
    });
  });
  it('keeps drafts private, publishes atomically, disables without deleting history, and preserves privacy preferences', async () => {
    await prisma.userPreference.create({
      data: {
        userId: alice,
        dealBreakers: [],
        mustHaves: [],
        showAge: false,
        showDistance: false,
        showLastActive: false,
      },
    });
    const preference = await prisma.userPreference.findUnique({ where: { userId: alice } });
    expect((await own()).body.space).toMatchObject({ enabled: false, draftVersion: 0 });
    expect((await visitor()).body.space).toBeNull();
    expect((await save(0)).status).toBe(200);
    expect((await visitor()).body.space).toBeNull();
    expect((await publish(1)).body.space).toMatchObject({ enabled: true, draftVersion: 2 });
    const publicResult = await visitor();
    expect(publicResult.body.space.config.theme).toBe('retro');
    expect(JSON.stringify(publicResult.body)).not.toMatch(/draft|ownerId|storageKey|createdById/);
    expect(
      (
        await request(app)
          .put('/api/spaces/me/enabled')
          .set(authHeader(A))
          .send({ version: 2, enabled: false })
      ).status
    ).toBe(200);
    expect((await visitor()).body.space).toBeNull();
    expect(await prisma.profileSpaceRevision.count({ where: { ownerId: alice } })).toBe(1);
    expect(await prisma.userPreference.findUnique({ where: { userId: alice } })).toEqual(
      preference
    );
    expect(
      (
        await request(app)
          .get('/api/users/' + alice)
          .set(authHeader(B))
      ).body.user
    ).toMatchObject({ age: null, location: null, lastActive: null });
  });
  it('rejects simultaneous writes and publishes without partial or duplicate revisions', async () => {
    await own();
    const saves = await Promise.all([save(0), save(0, { ...defaultSpaceConfig, theme: 'neon' })]);
    expect(saves.map((r) => r.status).sort()).toEqual([200, 409]);
    const publications = await Promise.all([publish(1), publish(1)]);
    expect(publications.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.profileSpaceRevision.count({ where: { ownerId: alice } })).toBe(1);
    const revision = await prisma.profileSpaceRevision.findFirstOrThrow({
      where: { ownerId: alice },
    });
    await expect(
      prisma.profileSpaceRevision.update({ where: { id: revision.id }, data: { config: {} } })
    ).rejects.toThrow();
    expect(
      (
        await request(app)
          .put('/api/spaces/me/revisions/' + revision.id)
          .set(authHeader(A))
          .send({ config: {} })
      ).status
    ).toBe(404);
  });
  it('rejects CSS, script URLs, unknown settings, duplicated sections and unavailable references', async () => {
    await own();
    for (const config of [
      { ...defaultSpaceConfig, css: 'body{display:none}' },
      { ...defaultSpaceConfig, accent: 'url(javascript:alert(1))' },
      { ...defaultSpaceConfig, font: '<script>' },
      {
        ...defaultSpaceConfig,
        background: { ...defaultSpaceConfig.background, mediaId: 'https://attacker.test/a' },
      },
      { ...defaultSpaceConfig, sections: Array(3).fill({ id: 'about', visible: true }) },
      { ...defaultSpaceConfig, coverMediaId: 'missing' },
    ])
      expect((await save(0, config as any)).status).toBe(400);
    expect((await own()).body.space.draftVersion).toBe(0);
  });
  it('re-encodes images, hides draft media, enforces ownership, and revokes disabled or blocked media', async () => {
    await own();
    const uploaded = await image();
    expect(uploaded.status).toBe(201);
    const id = uploaded.body.media.id;
    const original = await prisma.spaceMedia.findUniqueOrThrow({ where: { id } });
    expect(original.status).toBe('READY');
    expect(await sharp(objects.get(original.storageKey)).metadata()).toMatchObject({
      format: 'webp',
      width: 64,
      height: 32,
    });
    expect(JSON.stringify(uploaded.body)).not.toContain('storageKey');
    const access = () =>
      request(app)
        .get('/api/spaces/media/' + id)
        .set(authHeader(B));
    expect((await access()).status).toBe(404);
    await request(app).get('/api/spaces/me').set(authHeader(B));
    expect(
      (
        await request(app)
          .put('/api/spaces/me/draft')
          .set(authHeader(B))
          .send({ version: 0, config: { ...defaultSpaceConfig, coverMediaId: id } })
      ).status
    ).toBe(400);
    expect(
      (
        await request(app)
          .delete('/api/spaces/me/media/' + id)
          .set(authHeader(B))
      ).status
    ).toBe(404);
    await save(0, { ...defaultSpaceConfig, coverMediaId: id });
    await publish(1);
    expect((await access()).status).toBe(200);
    expect((await access()).headers['cache-control']).toBe('private, no-store');
    await prisma.block.create({ data: { blockerId: bob, blockedId: alice } });
    expect((await access()).status).toBe(404);
    expect((await visitor()).status).toBe(404);
    await prisma.block.deleteMany({ where: { blockerId: bob } });
    await request(app)
      .put('/api/spaces/me/enabled')
      .set(authHeader(A))
      .send({ version: 2, enabled: false });
    expect((await access()).status).toBe(404);
  });
  it('does not revive deleted media or private posts on restore and never publishes a restore automatically', async () => {
    await own();
    const uploaded = await image();
    const id = uploaded.body.media.id;
    const post = await prisma.post.create({
      data: { authorId: alice, videoUrl: 'https://example.test/a.mp4' },
    });
    await save(0, { ...defaultSpaceConfig, galleryMediaIds: [id], featuredPostIds: [post.id] });
    const published = await publish(1);
    const revisionId = published.body.space.publishedRevisionId;
    await prisma.post.update({ where: { id: post.id }, data: { visibility: 'PRIVATE' } });
    await request(app)
      .delete('/api/spaces/me/media/' + id)
      .set(authHeader(A));
    expect((await visitor()).body.space.config).toMatchObject({
      galleryMediaIds: [],
      featuredPostIds: [],
    });
    const restored = await request(app)
      .post('/api/spaces/me/restore')
      .set(authHeader(A))
      .send({ version: 2, revisionId });
    expect(restored.body).toMatchObject({
      removed: 2,
      space: {
        draftVersion: 3,
        publishedRevisionId: revisionId,
        draft: { galleryMediaIds: [], featuredPostIds: [] },
      },
    });
    expect(await prisma.profileSpaceRevision.count({ where: { ownerId: alice } })).toBe(1);
    await request(app).get('/api/spaces/me').set(authHeader(B));
    expect(
      (
        await request(app)
          .post('/api/spaces/me/restore')
          .set(authHeader(B))
          .send({ version: 0, revisionId })
      ).status
    ).toBe(404);
    expect(
      (await request(app).get('/api/spaces/me/revisions').set(authHeader(B))).body.revisions
    ).toEqual([]);
  });
  it('enforces the published pointer and revision owner at the database layer', async () => {
    await own();
    const a = (await publish(0)).body.space;
    const b = (await request(app).get('/api/spaces/me').set(authHeader(B))).body.space;
    await expect(
      prisma.profileSpace.update({
        where: { id: b.id },
        data: { publishedRevisionId: a.publishedRevisionId },
      })
    ).rejects.toThrow();
    await expect(
      prisma.profileSpaceRevision.create({
        data: {
          spaceId: a.id,
          ownerId: bob,
          createdById: bob,
          number: 99,
          config: defaultSpaceConfig,
        },
      })
    ).rejects.toThrow();
  });
  it('fails closed for unconfigured storage and rejects malformed or oversized images', async () => {
    storage.available = false;
    expect((await image()).status).toBe(503);
    storage.available = true;
    expect(
      (
        await request(app)
          .post('/api/spaces/me/media')
          .set(authHeader(A))
          .attach('image', Buffer.from('<svg onload="alert(1)"/>'), {
            filename: 'a.png',
            contentType: 'image/png',
          })
      ).status
    ).toBe(400);
    expect(await prisma.spaceMedia.count({ where: { ownerId: alice, status: 'FAILED' } })).toBe(1);
    expect(
      (
        await request(app)
          .post('/api/spaces/me/media')
          .set(authHeader(A))
          .attach('image', Buffer.alloc(8 * 1024 * 1024 + 1), {
            filename: 'a.png',
            contentType: 'image/png',
          })
      ).status
    ).toBe(413);
    expect(objects.size).toBe(0);
  });
  it('hides gallery media when its section is hidden and rejects inactive viewers', async () => {
    await own();
    const upload = await image();
    const id = upload.body.media.id;
    await save(0, {
      ...defaultSpaceConfig,
      galleryMediaIds: [id],
      sections: defaultSpaceConfig.sections.map((s) => ({ ...s, visible: s.id !== 'photos' })),
    });
    await publish(1);
    expect((await visitor()).body.space.config.galleryMediaIds).toEqual([]);
    expect(
      (
        await request(app)
          .get('/api/spaces/media/' + id)
          .set(authHeader(B))
      ).status
    ).toBe(404);
    await prisma.user.update({ where: { id: bob }, data: { isActive: false } });
    expect((await visitor()).status).toBe(403);
  });
  it('revokes images used only by old revisions and rejects both directions of blocking', async () => {
    await own();
    const uploaded = await image();
    const id = uploaded.body.media.id;
    await save(0, { ...defaultSpaceConfig, coverMediaId: id });
    await publish(1);
    await save(2);
    await publish(3);
    expect(
      (
        await request(app)
          .get('/api/spaces/media/' + id)
          .set(authHeader(B))
      ).status
    ).toBe(404);
    expect(
      (
        await request(app)
          .get('/api/spaces/media/' + id)
          .set(authHeader(A))
      ).status
    ).toBe(200);
    await prisma.block.create({ data: { blockerId: alice, blockedId: bob } });
    expect((await visitor()).status).toBe(404);
  });
  it('rejects audience edits, unlisted featured posts, and underage owners', async () => {
    await own();
    expect(
      (
        await request(app)
          .put('/api/spaces/me/enabled')
          .set(authHeader(A))
          .send({ version: 0, enabled: true, visibility: 'PUBLIC' })
      ).status
    ).toBe(400);
    const post = await prisma.post.create({
      data: { authorId: alice, videoUrl: 'https://example.test/a.mp4', visibility: 'UNLISTED' },
    });
    expect((await save(0, { ...defaultSpaceConfig, featuredPostIds: [post.id] })).status).toBe(400);
    await prisma.user.update({ where: { id: alice }, data: { dateOfBirth: new Date() } });
    expect((await own()).status).toBe(403);
    expect((await visitor()).status).toBe(404);
  });
});
