import type { DareService } from './DareService';
import type { Dare, Page } from './types';

const PAGE_SIZE = 20;
const NETWORK_DELAY_MS = 300;
const MOCK_ME_ID = 'me';

function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), NETWORK_DELAY_MS));
}

function conflict(message: string) {
  return Object.assign(new Error(message), { status: 409 });
}

const SEED: Dare[] = [
  { id: 'mock-dare-1', text: 'Order your coffee in a pirate accent.', status: 'OPEN', createdAt: '2026-12-03T18:00:00.000Z', claimedById: null, proofPostId: null },
  { id: 'mock-dare-2', text: 'Compliment three strangers before noon.', status: 'OPEN', createdAt: '2026-12-03T12:00:00.000Z', claimedById: null, proofPostId: null },
  { id: 'mock-dare-3', text: 'Do your best runway walk down the grocery aisle.', status: 'OPEN', createdAt: '2026-12-02T20:00:00.000Z', claimedById: null, proofPostId: null },
];

/** In-memory dares for local UI work; mirrors the real feed visibility rules. */
export class MockDareService implements DareService {
  private dares: Dare[] = SEED.map((d) => ({ ...d }));
  /** Dares "I" created: never visible in my own feed (only to my followers). */
  private mine = new Set<string>();

  async getFeed(cursor?: string): Promise<Page<Dare>> {
    const visible = this.dares
      .filter((d) => !this.mine.has(d.id))
      .filter((d) => d.status === 'OPEN' || (d.status === 'CLAIMED' && d.claimedById === MOCK_ME_ID))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const start = cursor ? visible.findIndex((d) => d.id === cursor) + 1 : 0;
    const items = visible.slice(start, start + PAGE_SIZE);
    const nextCursor = start + PAGE_SIZE < visible.length ? items[items.length - 1].id : null;
    return delay({ items: items.map((d) => ({ ...d })), nextCursor });
  }

  async create(text: string): Promise<Dare> {
    const dare: Dare = { id: `mock-dare-${Date.now()}`, text, status: 'OPEN', createdAt: new Date().toISOString(), claimedById: null, proofPostId: null };
    this.dares.push(dare);
    this.mine.add(dare.id);
    return delay({ ...dare });
  }

  async claim(dareId: string): Promise<Dare> {
    const dare = this.dares.find((d) => d.id === dareId);
    if (!dare) throw Object.assign(new Error('Dare not found'), { status: 404 });
    if (dare.status !== 'OPEN') throw conflict('Dare is no longer open');
    Object.assign(dare, { status: 'CLAIMED', claimedById: MOCK_ME_ID });
    return delay({ ...dare });
  }

  async complete(dareId: string, postId: string): Promise<Dare> {
    const dare = this.dares.find((d) => d.id === dareId);
    if (!dare) throw Object.assign(new Error('Dare not found'), { status: 404 });
    if (dare.claimedById !== MOCK_ME_ID) throw Object.assign(new Error('Only the claimant can complete this dare'), { status: 403 });
    if (dare.status !== 'CLAIMED') throw conflict('Dare is not awaiting proof');
    Object.assign(dare, { status: 'COMPLETED', proofPostId: postId });
    return delay({ ...dare });
  }
}
