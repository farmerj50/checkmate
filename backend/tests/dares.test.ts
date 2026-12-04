import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  dare: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
  post: { findUnique: vi.fn() },
  notification: { create: vi.fn() },
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
import router from '../src/routes/dares';

const auth = { Authorization: 'Bearer demo_dares' };
const ME = 'user-me';

/** Recursively assert that no object in a response body carries creatorId. */
function expectNoCreatorId(value: unknown) {
  expect(JSON.stringify(value)).not.toContain('creatorId');
}

describe('Dares', () => {
  const app = express().use(express.json()).use('/dares', router);

  beforeEach(() => {
    vi.clearAllMocks();
    db.user.findUnique.mockResolvedValue({ id: ME });
    db.notification.create.mockResolvedValue({ id: 'n1' });
  });

  describe('anonymity', () => {
    it('never returns creatorId when creating a dare', async () => {
      // Even if the DB layer handed it back, the select must not ask for it.
      db.dare.create.mockImplementation(({ select }: any) => {
        expect(select.creatorId).toBeUndefined();
        return Promise.resolve({ id: 'd1', text: 'Sing in public', status: 'OPEN', createdAt: new Date(), claimedById: null, proofPostId: null });
      });
      const res = await request(app).post('/dares').set(auth).send({ text: 'Sing in public' });
      expect(res.status).toBe(201);
      expect(db.dare.create.mock.calls[0][0].data.creatorId).toBe(ME);
      expectNoCreatorId(res.body);
    });

    it('never returns creatorId in the feed', async () => {
      db.dare.findMany.mockResolvedValue([{ id: 'd1', text: 't', status: 'OPEN', createdAt: new Date(), claimedById: null, proofPostId: null }]);
      const res = await request(app).get('/dares/feed').set(auth);
      expect(res.status).toBe(200);
      expect(db.dare.findMany.mock.calls[0][0].select.creatorId).toBeUndefined();
      expectNoCreatorId(res.body);
      expect(res.body.nextCursor).toBeNull();
    });

    it('never returns creatorId after claiming or completing', async () => {
      db.dare.findFirst.mockResolvedValue({ id: 'd1', status: 'OPEN', creatorId: 'creator' });
      db.dare.updateMany.mockResolvedValue({ count: 1 });
      db.dare.findUnique.mockResolvedValue({ id: 'd1', text: 't', status: 'CLAIMED', createdAt: new Date(), claimedById: ME, proofPostId: null });
      const claim = await request(app).post('/dares/d1/claim').set(auth).send();
      expect(claim.status).toBe(200);
      expectNoCreatorId(claim.body);
      expect(db.dare.findUnique.mock.calls.at(-1)![0].select.creatorId).toBeUndefined();
    });
  });

  it('rejects empty or overlong dare text', async () => {
    expect((await request(app).post('/dares').set(auth).send({ text: '   ' })).status).toBe(400);
    expect((await request(app).post('/dares').set(auth).send({ text: 'x'.repeat(201) })).status).toBe(400);
  });

  it('scopes the feed to followed creators and the viewer\'s own claims', async () => {
    db.dare.findMany.mockResolvedValue([]);
    await request(app).get('/dares/feed?limit=5').set(auth);
    const args = db.dare.findMany.mock.calls[0][0];
    const visible = args.where.AND[0].OR;
    expect(visible[0].status).toBe('OPEN');
    expect(visible[0].creator.followers).toEqual({ some: { followerId: ME } });
    expect(visible[1]).toEqual({ status: 'CLAIMED', claimedById: ME });
    expect(args.take).toBe(6);
  });

  it('rejects an unknown cursor with 400', async () => {
    db.dare.findFirst.mockResolvedValue(null);
    const res = await request(app).get('/dares/feed?cursor=nope').set(auth);
    expect(res.status).toBe(400);
  });

  describe('claim', () => {
    it('returns 409 for an already-claimed dare', async () => {
      db.dare.findFirst.mockResolvedValue({ id: 'd1', status: 'CLAIMED', creatorId: 'creator' });
      const res = await request(app).post('/dares/d1/claim').set(auth).send();
      expect(res.status).toBe(409);
      expect(db.dare.updateMany).not.toHaveBeenCalled();
    });

    it('returns 409 for a completed dare', async () => {
      db.dare.findFirst.mockResolvedValue({ id: 'd1', status: 'COMPLETED', creatorId: 'creator' });
      expect((await request(app).post('/dares/d1/claim').set(auth).send()).status).toBe(409);
    });

    it('returns 409 when another claim wins the race', async () => {
      db.dare.findFirst.mockResolvedValue({ id: 'd1', status: 'OPEN', creatorId: 'creator' });
      db.dare.updateMany.mockResolvedValue({ count: 0 });
      const res = await request(app).post('/dares/d1/claim').set(auth).send();
      expect(res.status).toBe(409);
      expect(db.notification.create).not.toHaveBeenCalled();
    });

    it('returns 404 for a dare the viewer cannot see', async () => {
      db.dare.findFirst.mockResolvedValue(null);
      expect((await request(app).post('/dares/d1/claim').set(auth).send()).status).toBe(404);
    });

    it('claims an open dare and notifies the creator', async () => {
      db.dare.findFirst.mockResolvedValue({ id: 'd1', status: 'OPEN', creatorId: 'creator' });
      db.dare.updateMany.mockResolvedValue({ count: 1 });
      db.dare.findUnique.mockResolvedValue({ id: 'd1', text: 't', status: 'CLAIMED', createdAt: new Date(), claimedById: ME, proofPostId: null });
      const res = await request(app).post('/dares/d1/claim').set(auth).send();
      expect(res.status).toBe(200);
      expect(db.dare.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: 'd1', status: 'OPEN' }, data: { status: 'CLAIMED', claimedById: ME } });
      expect(db.notification.create.mock.calls[0][0].data).toEqual({ userId: 'creator', type: 'DARE_CLAIMED', actorId: ME, postId: null });
    });
  });

  describe('complete', () => {
    it('returns 403 for anyone but the claimant', async () => {
      db.dare.findUnique.mockResolvedValue({ id: 'd1', status: 'CLAIMED', creatorId: 'creator', claimedById: 'someone-else' });
      const res = await request(app).post('/dares/d1/complete').set(auth).send({ postId: 'p1' });
      expect(res.status).toBe(403);
      expect(db.dare.updateMany).not.toHaveBeenCalled();
    });

    it('returns 403 to the creator too', async () => {
      db.user.findUnique.mockResolvedValue({ id: 'creator' });
      db.dare.findUnique.mockResolvedValue({ id: 'd1', status: 'CLAIMED', creatorId: 'creator', claimedById: ME });
      expect((await request(app).post('/dares/d1/complete').set(auth).send({ postId: 'p1' })).status).toBe(403);
    });

    it('rejects a proof post the claimant did not author', async () => {
      db.dare.findUnique.mockResolvedValue({ id: 'd1', status: 'CLAIMED', creatorId: 'creator', claimedById: ME });
      db.post.findUnique.mockResolvedValue({ id: 'p1', authorId: 'someone-else', isDeleted: false, parentPostId: null });
      expect((await request(app).post('/dares/d1/complete').set(auth).send({ postId: 'p1' })).status).toBe(400);
    });

    it('completes with proof and notifies the creator', async () => {
      db.dare.findUnique
        .mockResolvedValueOnce({ id: 'd1', status: 'CLAIMED', creatorId: 'creator', claimedById: ME })
        .mockResolvedValueOnce({ id: 'd1', text: 't', status: 'COMPLETED', createdAt: new Date(), claimedById: ME, proofPostId: 'p1' });
      db.post.findUnique.mockResolvedValue({ id: 'p1', authorId: ME, isDeleted: false, parentPostId: null });
      db.dare.updateMany.mockResolvedValue({ count: 1 });
      const res = await request(app).post('/dares/d1/complete').set(auth).send({ postId: 'p1' });
      expect(res.status).toBe(200);
      expect(res.body.dare.status).toBe('COMPLETED');
      expectNoCreatorId(res.body);
      expect(db.notification.create.mock.calls[0][0].data).toEqual({ userId: 'creator', type: 'DARE_COMPLETED', actorId: ME, postId: 'p1' });
    });

    it('returns 409 when the dare is not awaiting proof', async () => {
      db.dare.findUnique.mockResolvedValue({ id: 'd1', status: 'COMPLETED', creatorId: 'creator', claimedById: ME });
      expect((await request(app).post('/dares/d1/complete').set(auth).send({ postId: 'p1' })).status).toBe(409);
    });
  });
});
