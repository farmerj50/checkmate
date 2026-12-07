import { z } from 'zod';

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const spaceConfigSchema = z
  .object({
    schemaVersion: z.literal(1),
    theme: z.enum(['retro', 'neon', 'scrapbook', 'minimal', 'dark', 'pastel']),
    font: z.enum(['sans', 'serif', 'mono']),
    accent: color,
    background: z
      .object({
        kind: z.enum(['solid', 'gradient', 'image']),
        color,
        secondColor: color,
        mediaId: id.nullable(),
      })
      .strict(),
    coverMediaId: id.nullable(),
    avatarFrame: z.enum(['none', 'ring', 'stars', 'stamp']),
    sections: z
      .array(z.object({ id: z.enum(['about', 'photos', 'posts']), visible: z.boolean() }).strict())
      .length(3)
      .refine(
        (items) => new Set(items.map((item) => item.id)).size === 3,
        'Sections must be unique'
      ),
    galleryMediaIds: z
      .array(id)
      .max(12)
      .refine((items) => new Set(items).size === items.length),
    featuredPostIds: z
      .array(id)
      .max(6)
      .refine((items) => new Set(items).size === items.length),
  })
  .strict();
export type SpaceConfig = z.infer<typeof spaceConfigSchema>;
export const defaultSpaceConfig: SpaceConfig = {
  schemaVersion: 1,
  theme: 'retro',
  font: 'sans',
  accent: '#a855f7',
  background: { kind: 'gradient', color: '#17112b', secondColor: '#382353', mediaId: null },
  coverMediaId: null,
  avatarFrame: 'ring',
  sections: ['about', 'photos', 'posts'].map((id) => ({
    id: id as 'about' | 'photos' | 'posts',
    visible: true,
  })),
  galleryMediaIds: [],
  featuredPostIds: [],
};
export const versionSchema = z.number().int().min(0).max(2147483646);
export function mediaReferences(config: SpaceConfig, visibleOnly = false): string[] {
  return [
    ...new Set(
      [
        config.coverMediaId,
        config.background.kind === 'image' ? config.background.mediaId : null,
        ...(!visibleOnly || config.sections.some((s) => s.id === 'photos' && s.visible)
          ? config.galleryMediaIds
          : []),
      ].filter((value): value is string => !!value)
    ),
  ];
}
