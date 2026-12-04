import type { Dare, Page } from './types';

/**
 * The boundary screens depend on. Import `dareService` from `./index`, never
 * an implementation directly. Dares are anonymous: nothing here ever carries
 * who created a dare.
 */
export interface DareService {
  /** Open dares from people the viewer follows, plus dares the viewer has claimed. */
  getFeed(cursor?: string): Promise<Page<Dare>>;
  create(text: string): Promise<Dare>;
  /** Rejects with `status` 409 if the dare is no longer open. */
  claim(dareId: string): Promise<Dare>;
  /** `postId` is a proof post the claimant already created via socialService.createPost. */
  complete(dareId: string, postId: string): Promise<Dare>;
}
