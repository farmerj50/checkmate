export type SpaceTheme = 'retro' | 'neon' | 'scrapbook' | 'minimal' | 'dark' | 'pastel';
export type SectionId = 'about' | 'photos' | 'posts';
export interface SpaceConfig {
  schemaVersion: 1;
  theme: SpaceTheme;
  font: 'sans' | 'serif' | 'mono';
  accent: string;
  background: {
    kind: 'solid' | 'gradient' | 'image';
    color: string;
    secondColor: string;
    mediaId: string | null;
  };
  coverMediaId: string | null;
  avatarFrame: 'none' | 'ring' | 'stars' | 'stamp';
  sections: { id: SectionId; visible: boolean }[];
  galleryMediaIds: string[];
  featuredPostIds: string[];
}
export interface SpaceState {
  id: string;
  ownerId: string;
  draft: SpaceConfig;
  draftVersion: number;
  enabled: boolean;
  publishedRevisionId: string | null;
}
export interface SpaceMedia {
  id: string;
  width: number;
  height: number;
  status: 'PROCESSING' | 'READY' | 'FAILED' | 'DELETED';
}
export interface SpaceRevision {
  id: string;
  number: number;
  publishedAt: string;
}
export interface SpacePost {
  id: string;
  caption?: string | null;
  videoUrl: string;
  thumbnailUrl?: string | null;
}
export interface SpaceProfile {
  id: string;
  firstName: string;
  bio?: string | null;
  occupation?: string | null;
  age: number | null;
  profilePictures: string[];
  isVerified: boolean;
}
export interface PublishedSpace {
  config: SpaceConfig;
  revision: number;
  featuredPosts: SpacePost[];
}
