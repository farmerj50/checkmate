import { api, getAccessToken } from '../../lib/api';
import type { SpaceConfig, SpaceMedia, SpaceRevision, SpaceState } from './types';

const BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '/api';
export const spaceApi = {
  capabilities: () => api.get<{ enabled: boolean; uploads: boolean }>('/spaces/capabilities'),
  own: () => api.get<{ space: SpaceState; media: SpaceMedia[] }>('/spaces/me'),
  revisions: (before?: number) =>
    api.get<{ revisions: SpaceRevision[]; next: number | null }>(
      `/spaces/me/revisions${before ? `?before=${before}` : ''}`
    ),
  save: (version: number, config: SpaceConfig) =>
    api.put<{ space: SpaceState }>('/spaces/me/draft', { version, config }),
  publish: (version: number) => api.post<{ space: SpaceState }>('/spaces/me/publish', { version }),
  restore: (version: number, revisionId: string) =>
    api.post<{ space: SpaceState; removed: number }>('/spaces/me/restore', { version, revisionId }),
  enabled: (version: number, enabled: boolean) =>
    api.put<{ space: SpaceState }>('/spaces/me/enabled', { version, enabled }),
  remove: (id: string) => api.delete('/spaces/me/media/' + encodeURIComponent(id)),
  async upload(file: File) {
    const body = new FormData();
    body.append('image', file);
    const token = await getAccessToken();
    const result = await fetch(`${BASE}/spaces/me/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body,
    });
    const data = await result.json();
    if (!result.ok) throw new Error(data.error || 'Image upload failed');
    return data.media as SpaceMedia;
  },
  async image(id: string, signal: AbortSignal) {
    const token = await getAccessToken();
    const result = await fetch(`${BASE}/spaces/media/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
      cache: 'no-store',
    });
    if (!result.ok) throw new Error('Image unavailable');
    return result.blob();
  },
};
