import { api } from '../../lib/api';
import type { DareService } from './DareService';
import type { Dare, Page } from './types';

/** Same loud contract assertion as ApiSocialService: a missing key throws instead of degrading. */
function expect<T>(data: unknown, keys: (keyof T)[], context: string): T {
  const missing = keys.filter((k) => data == null || typeof data !== 'object' || !(k in data));
  if (missing.length > 0) {
    throw new Error(
      `ApiDareService.${context}: response did not match the contract — ` +
      `missing ${missing.join(', ')}. Got: ${JSON.stringify(data)}`
    );
  }
  return data as T;
}

export class ApiDareService implements DareService {
  // GET /api/dares/feed -> { dares, nextCursor }
  async getFeed(cursor?: string): Promise<Page<Dare>> {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const raw = await api.get<unknown>(`/dares/feed${qs}`);
    const data = expect<{ dares: Dare[]; nextCursor: string | null }>(raw, ['dares', 'nextCursor'], 'getFeed');
    return { items: data.dares, nextCursor: data.nextCursor };
  }

  // POST /api/dares { text } -> 201 { dare }
  async create(text: string): Promise<Dare> {
    const raw = await api.post<unknown>('/dares', { text });
    return expect<{ dare: Dare }>(raw, ['dare'], 'create').dare;
  }

  // POST /api/dares/:id/claim -> { dare } | 409
  async claim(dareId: string): Promise<Dare> {
    const raw = await api.post<unknown>(`/dares/${encodeURIComponent(dareId)}/claim`, {});
    return expect<{ dare: Dare }>(raw, ['dare'], 'claim').dare;
  }

  // POST /api/dares/:id/complete { postId } -> { dare } | 403 | 409
  async complete(dareId: string, postId: string): Promise<Dare> {
    const raw = await api.post<unknown>(`/dares/${encodeURIComponent(dareId)}/complete`, { postId });
    return expect<{ dare: Dare }>(raw, ['dare'], 'complete').dare;
  }
}
