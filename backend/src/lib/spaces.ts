import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import {
  defaultSpaceConfig,
  SpaceConfig,
  mediaReferences,
  spaceConfigSchema,
} from './space-config';

export class SpaceError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}
type Db = Prisma.TransactionClient;
export const mediaSelect = {
  id: true,
  width: true,
  height: true,
  status: true,
  mediaType: true,
  createdAt: true,
} as const;
export const revisionSelect = { id: true, number: true, publishedAt: true, source: true } as const;

export async function ensureSpace(ownerId: string) {
  return prisma.profileSpace.upsert({
    where: { ownerId },
    update: {},
    create: { ownerId, draft: defaultSpaceConfig },
  });
}

// References are rechecked against current ownership and availability, including
// when restoring history. Configurations never contain snapshots of user data.
export async function sanitizeReferences(db: Db, ownerId: string, config: SpaceConfig) {
  const ids = mediaReferences(config);
  const media = await db.spaceMedia.findMany({
    where: { ownerId, id: { in: ids }, status: 'READY' },
    select: { id: true },
  });
  const posts = await db.post.findMany({
    where: {
      id: { in: config.featuredPostIds },
      authorId: ownerId,
      visibility: 'PUBLIC',
      isDeleted: false,
      moderationStatus: { not: 'REJECTED' },
    },
    select: { id: true },
  });
  const available = new Set(media.map((m) => m.id));
  const postIds = new Set(posts.map((p) => p.id));
  const clean: SpaceConfig = {
    ...config,
    coverMediaId: available.has(config.coverMediaId) ? config.coverMediaId : null,
    background: {
      ...config.background,
      mediaId: available.has(config.background.mediaId) ? config.background.mediaId : null,
    },
    galleryMediaIds: config.galleryMediaIds.filter((id) => available.has(id)),
    featuredPostIds: config.featuredPostIds.filter((id) => postIds.has(id)),
  };
  return {
    config: clean,
    removed: ids.length - media.length + config.featuredPostIds.length - posts.length,
  };
}

async function requireReferences(db: Db, ownerId: string, config: SpaceConfig) {
  const checked = await sanitizeReferences(db, ownerId, config);
  if (checked.removed)
    throw new SpaceError(
      400,
      'Some media or featured posts are unavailable. Remove them or restore a clean draft.'
    );
  return checked.config;
}

export async function mutateSpace(
  ownerId: string,
  version: number,
  action:
    | { kind: 'save'; config: SpaceConfig }
    | { kind: 'publish' }
    | { kind: 'restore'; revisionId: string }
    | { kind: 'enabled'; enabled: boolean }
) {
  return prisma.$transaction(async (tx) => {
    // This conditional update is also the row lock; all mutations share it.
    const locked = await tx.profileSpace.updateMany({
      where: { ownerId, draftVersion: version },
      data: { draftVersion: { increment: 1 } },
    });
    if (!locked.count)
      throw new SpaceError(
        409,
        'This Space changed in another editor. Reload the latest draft before continuing.'
      );
    const space = await tx.profileSpace.findUniqueOrThrow({ where: { ownerId } });
    let removed = 0;
    if (action.kind === 'save') {
      const config = await requireReferences(tx, ownerId, action.config);
      await tx.profileSpace.update({ where: { ownerId }, data: { draft: config } });
    } else if (action.kind === 'publish') {
      const config = await requireReferences(tx, ownerId, spaceConfigSchema.parse(space.draft));
      const latest = await tx.profileSpaceRevision.findFirst({
        where: { spaceId: space.id },
        orderBy: { number: 'desc' },
      });
      const revision = await tx.profileSpaceRevision.create({
        data: {
          ownerId,
          spaceId: space.id,
          number: (latest?.number ?? 0) + 1,
          config,
          createdById: ownerId,
        },
      });
      await tx.profileSpace.update({
        where: { ownerId },
        data: { publishedRevisionId: revision.id, enabled: true },
      });
    } else if (action.kind === 'restore') {
      const revision = await tx.profileSpaceRevision.findFirst({
        where: { id: action.revisionId, spaceId: space.id, ownerId },
      });
      if (!revision) throw new SpaceError(404, 'Revision not found');
      const clean = await sanitizeReferences(tx, ownerId, spaceConfigSchema.parse(revision.config));
      removed = clean.removed;
      await tx.profileSpace.update({ where: { ownerId }, data: { draft: clean.config } });
    } else {
      if (action.enabled && !space.publishedRevisionId)
        throw new SpaceError(400, 'Publish your Space before enabling it');
      await tx.profileSpace.update({ where: { ownerId }, data: { enabled: action.enabled } });
    }
    return { space: await tx.profileSpace.findUniqueOrThrow({ where: { ownerId } }), removed };
  });
}
