import { Router, RequestHandler } from 'express';
import { randomUUID } from 'crypto';
import multer from 'multer';
import sharp, { OutputInfo } from 'sharp';
import { z } from 'zod';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';
import { activeUserIdentityWhere, visibleUserWhere } from '../lib/access';
import { prisma } from '../lib/prisma';
import { spaceConfigSchema, versionSchema, mediaReferences } from '../lib/space-config';
import {
  ensureSpace,
  mutateSpace,
  sanitizeReferences,
  mediaSelect,
  revisionSelect,
  SpaceError,
} from '../lib/spaces';
import { spaceStorage, SpaceStorageUnavailable } from '../lib/space-storage';

const router = Router();
const wrap =
  (fn: (req: AuthenticatedRequest, res: any) => Promise<any>): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res))
      .then(() => {
        if (!res.headersSent) next();
      })
      .catch(next);
  };
router.use(authenticateToken);
router.get(
  '/capabilities',
  wrap(async (_req, res) => {
    const enabled = process.env.YOUR_SPACE_ENABLED === 'true';
    res
      .set('Cache-Control', 'private, no-store')
      .json({ enabled, uploads: enabled && (await spaceStorage.ready()) });
  })
);
router.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (process.env.YOUR_SPACE_ENABLED !== 'true')
    return res.status(404).json({ error: 'Your Space is not available yet' });
  next();
});
router.use((req: AuthenticatedRequest, res, next) => {
  prisma.user
    .findUnique({ where: activeUserIdentityWhere(req.user!.uid), select: { id: true } })
    .then((owner) => {
      if (!owner) return res.status(403).json({ error: 'An active adult profile is required' });
      res.locals.ownerId = owner.id;
      next();
    })
    .catch(next);
});

router.get(
  '/me',
  wrap(async (_req, res) => {
    const ownerId = res.locals.ownerId;
    const space = await ensureSpace(ownerId);
    const media = await prisma.spaceMedia.findMany({
      where: { ownerId, status: { not: 'DELETED' } },
      select: mediaSelect,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ space, media });
  })
);
router.get(
  '/me/revisions',
  wrap(async (req, res) => {
    const cursor = req.query.before
      ? z.coerce.number().int().positive().parse(req.query.before)
      : undefined;
    const revisions = await prisma.profileSpaceRevision.findMany({
      where: { ownerId: res.locals.ownerId, ...(cursor ? { number: { lt: cursor } } : {}) },
      select: revisionSelect,
      orderBy: { number: 'desc' },
      take: 21,
    });
    res.json({
      revisions: revisions.slice(0, 20),
      next: revisions.length > 20 ? revisions[19].number : null,
    });
  })
);
router.get(
  '/me/posts',
  wrap(async (_req, res) => {
    const posts = await prisma.post.findMany({
      where: {
        authorId: res.locals.ownerId,
        visibility: 'PUBLIC',
        isDeleted: false,
        moderationStatus: { not: 'REJECTED' },
      },
      select: { id: true, caption: true, thumbnailUrl: true, videoUrl: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ posts });
  })
);
router.put(
  '/me/draft',
  wrap(async (req, res) => {
    const body = z
      .object({ version: versionSchema, config: spaceConfigSchema })
      .strict()
      .parse(req.body);
    res.json(
      await mutateSpace(res.locals.ownerId, body.version, { kind: 'save', config: body.config })
    );
  })
);
router.post(
  '/me/publish',
  wrap(async (req, res) => {
    const body = z.object({ version: versionSchema }).strict().parse(req.body);
    res.json(await mutateSpace(res.locals.ownerId, body.version, { kind: 'publish' }));
  })
);
router.post(
  '/me/restore',
  wrap(async (req, res) => {
    const body = z
      .object({ version: versionSchema, revisionId: z.string().max(64) })
      .strict()
      .parse(req.body);
    res.json(
      await mutateSpace(res.locals.ownerId, body.version, {
        kind: 'restore',
        revisionId: body.revisionId,
      })
    );
  })
);
router.put(
  '/me/enabled',
  wrap(async (req, res) => {
    const body = z
      .object({ version: versionSchema, enabled: z.boolean() })
      .strict()
      .parse(req.body);
    res.json(
      await mutateSpace(res.locals.ownerId, body.version, {
        kind: 'enabled',
        enabled: body.enabled,
      })
    );
  })
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
  fileFilter: (_req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype))
      return cb(new SpaceError(400, 'Choose a JPEG, PNG, or WebP image'));
    cb(null, true);
  },
}).single('image');
router.post(
  '/me/media',
  wrap(async (_req, res) => {
    if (!(await spaceStorage.ready())) throw new SpaceStorageUnavailable();
    res.locals.storageReady = true;
  }),
  upload,
  wrap(async (req, res) => {
    if (!req.file) throw new SpaceError(400, 'Choose an image');
    const ownerId = res.locals.ownerId;
    const media = await prisma.$transaction(async (tx) => {
      // Serialize reservations per owner so simultaneous uploads cannot bypass quota.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${ownerId} FOR UPDATE`;
      const recent = await tx.spaceMedia.count({
        where: { ownerId, createdAt: { gte: new Date(Date.now() - 60_000) } },
      });
      if (recent >= 10)
        throw new SpaceError(429, 'Please wait a minute before uploading more images.');
      const count = await tx.spaceMedia.count({
        where: { ownerId, status: { in: ['PROCESSING', 'READY'] } },
      });
      if (count >= 50)
        throw new SpaceError(
          409,
          'Your Space holds up to 50 images. Remove an image before uploading another.'
        );
      return tx.spaceMedia.create({
        data: { ownerId, storageKey: `spaces/${ownerId}/${randomUUID()}.webp` },
      });
    });
    try {
      let output: { data: Buffer; info: OutputInfo };
      try {
        const input = req.file.buffer;
        const supportedSignature =
          input.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
          (input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff) ||
          (input.toString('ascii', 0, 4) === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP');
        // Reject SVG and other parsers before asking the image library to decode.
        if (!supportedSignature) throw new Error('Unsupported image signature');
        const image = sharp(input, { limitInputPixels: 25_000_000, failOn: 'warning' });
        const metadata = await image.metadata();
        if (!['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages ?? 1) !== 1)
          throw new Error('Unsupported image');
        output = await image
          .rotate()
          .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 85 })
          .toBuffer({ resolveWithObject: true });
      } catch {
        throw new SpaceError(
          400,
          'This image could not be decoded. Use a non-animated JPEG, PNG, or WebP under 25 megapixels.'
        );
      }
      await spaceStorage.put(media.storageKey, output.data);
      const ready = await prisma.spaceMedia.update({
        where: { id: media.id },
        data: {
          status: 'READY',
          width: output.info.width,
          height: output.info.height,
          bytes: output.data.length,
        },
        select: mediaSelect,
      });
      res.status(201).json({ media: ready });
    } catch (error) {
      await prisma.spaceMedia.update({ where: { id: media.id }, data: { status: 'FAILED' } });
      await spaceStorage.remove(media.storageKey).catch(() => {});
      throw error;
    }
  })
);

router.delete(
  '/me/media/:id',
  wrap(async (req, res) => {
    const media = await prisma.spaceMedia.findFirst({
      where: { id: req.params.id, ownerId: res.locals.ownerId },
    });
    if (!media) throw new SpaceError(404, 'Image not found');
    // Tombstone first: immediate access revocation, even if object storage is down.
    await prisma.spaceMedia.update({ where: { id: media.id }, data: { status: 'DELETED' } });
    await spaceStorage.remove(media.storageKey);
    res.json({ deleted: true });
  })
);

async function publishedSpace(ownerId: string, viewerId: string) {
  const user = await prisma.user.findFirst({
    where: { id: ownerId, ...visibleUserWhere(viewerId) },
    select: { id: true },
  });
  if (!user) throw new SpaceError(404, 'Profile not found');
  const space = await prisma.profileSpace.findUnique({
    where: { ownerId },
    include: { publishedRevision: true },
  });
  if (!space?.enabled || !space.publishedRevision) return null;
  return { space, config: spaceConfigSchema.parse(space.publishedRevision.config) };
}
router.get(
  '/media/:id',
  wrap(async (req, res) => {
    const viewerId = res.locals.ownerId;
    const media = await prisma.spaceMedia.findFirst({
      where: { id: req.params.id, status: 'READY' },
    });
    if (!media) throw new SpaceError(404, 'Image not found');
    if (media.ownerId !== viewerId) {
      const published = await publishedSpace(media.ownerId, viewerId);
      if (!published || !mediaReferences(published.config, true).includes(media.id))
        throw new SpaceError(404, 'Image not found');
    }
    const bytes = await spaceStorage.get(media.storageKey);
    res
      .set({
        'Content-Type': 'image/webp',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      })
      .send(bytes);
  })
);
router.get(
  '/users/:ownerId',
  wrap(async (req, res) => {
    const published = await publishedSpace(req.params.ownerId, res.locals.ownerId);
    if (!published) return res.json({ space: null });
    const clean = await sanitizeReferences(prisma, req.params.ownerId, published.config);
    // Do not return IDs belonging to hidden sections to visitors.
    if (!clean.config.sections.some((s) => s.id === 'photos' && s.visible))
      clean.config.galleryMediaIds = [];
    if (!clean.config.sections.some((s) => s.id === 'posts' && s.visible))
      clean.config.featuredPostIds = [];
    const featuredPosts = await prisma.post.findMany({
      where: {
        authorId: req.params.ownerId,
        id: { in: clean.config.featuredPostIds },
        visibility: 'PUBLIC',
        isDeleted: false,
        moderationStatus: { not: 'REJECTED' },
        author: visibleUserWhere(res.locals.ownerId),
      },
      select: { id: true, caption: true, thumbnailUrl: true, videoUrl: true },
    });
    res.json({
      space: {
        config: clean.config,
        revision: published.space.publishedRevision.number,
        featuredPosts,
      },
    });
  })
);

router.use((err: unknown, _req: unknown, res: any, _next: unknown) => {
  if (err instanceof z.ZodError)
    return res
      .status(400)
      .json({
        error: 'Invalid Space configuration',
        details: err.issues.map((i) => ({ path: i.path, message: i.message })),
      });
  if (err instanceof SpaceError) return res.status(err.status).json({ error: err.message });
  if (err instanceof SpaceStorageUnavailable)
    return res
      .status(503)
      .json({ error: 'Image storage is unavailable. Your draft is still safe; try again later.' });
  if (err instanceof multer.MulterError)
    return res
      .status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
      .json({ error: 'Upload one image, up to 8 MB' });
  console.error('Space request failed:', err instanceof Error ? err.name : 'Unknown error');
  res.status(500).json({ error: 'Your Space could not be updated. Please try again.' });
});
export default router;
