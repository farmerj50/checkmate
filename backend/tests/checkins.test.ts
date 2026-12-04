import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const db: any = {
    user: { findUnique: vi.fn() },
    moodCheckIn: { findFirst: vi.fn(), create: vi.fn() },
    post: { create: vi.fn() },
    $transaction: vi.fn(),
  };
  db.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(db));
  return db;
});
const ai = vi.hoisted(() => ({ getAnthropic: vi.fn(), getOpenAI: vi.fn() }));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/lib/ai', () => ai);
import router, { FALLBACK_LINES, utcDayBounds } from '../src/routes/checkins';

const auth = { Authorization: 'Bearer demo_checkin' };

describe('Daily roast check-in', () => {
  const app = express().use(express.json()).use('/checkins', router);

  beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(db));
    db.user.findUnique.mockResolvedValue({ id: 'user-1' });
    db.moodCheckIn.findFirst.mockResolvedValue(null);
    db.post.create.mockResolvedValue({ id: 'post-1', videoUrl: '/checkin/great.mp4', caption: 'x', createdAt: new Date() });
    db.moodCheckIn.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'ci-1', ...data, date: new Date() }));
    ai.getAnthropic.mockReturnValue(null);
    ai.getOpenAI.mockReturnValue(null);
  });

  it('rejects a second check-in on the same day with 409 and spends no AI call', async () => {
    db.moodCheckIn.findFirst.mockResolvedValue({ id: 'existing' });
    const res = await request(app).post('/checkins').set(auth).send({ mood: 'GREAT' });
    expect(res.status).toBe(409);
    expect(ai.getAnthropic).not.toHaveBeenCalled();
    expect(db.post.create).not.toHaveBeenCalled();
  });

  it('returns 409 when a concurrent check-in lands between the first check and the write', async () => {
    db.moodCheckIn.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'raced' });
    const res = await request(app).post('/checkins').set(auth).send({ mood: 'MEH' });
    expect(res.status).toBe(409);
    expect(db.post.create).not.toHaveBeenCalled();
  });

  it('maps a serialization failure to 409', async () => {
    db.$transaction.mockRejectedValue(Object.assign(new Error('conflict'), { code: 'P2034' }));
    const res = await request(app).post('/checkins').set(auth).send({ mood: 'MEH' });
    expect(res.status).toBe(409);
  });

  it('scopes the same-day check to the current UTC calendar day', async () => {
    db.moodCheckIn.findFirst.mockResolvedValue({ id: 'existing' });
    await request(app).post('/checkins').set(auth).send({ mood: 'GREAT' });
    const { start, end } = utcDayBounds();
    expect(db.moodCheckIn.findFirst.mock.calls[0][0].where).toEqual({ userId: 'user-1', date: { gte: start, lt: end } });
  });

  it('publishes a video post with a fallback line when no AI provider is configured', async () => {
    const res = await request(app).post('/checkins').set(auth).send({ mood: 'ROUGH' });
    expect(res.status).toBe(201);
    const postData = db.post.create.mock.calls[0][0].data;
    expect(postData.authorId).toBe('user-1');
    expect(postData.videoUrl).toBe('/checkin/rough.mp4');
    expect(FALLBACK_LINES.ROUGH).toContain(postData.caption);
    expect(db.moodCheckIn.create.mock.calls[0][0].data).toMatchObject({ userId: 'user-1', mood: 'ROUGH', postId: 'post-1' });
    expect(res.body.checkIn.generatedText).toBe(postData.caption);
  });

  it('falls back to a canned line when the AI call throws', async () => {
    ai.getAnthropic.mockReturnValue({ messages: { create: vi.fn().mockRejectedValue(new Error('boom')) } });
    const res = await request(app).post('/checkins').set(auth).send({ mood: 'WILD' });
    expect(res.status).toBe(201);
    expect(FALLBACK_LINES.WILD).toContain(db.post.create.mock.calls[0][0].data.caption);
  });

  it('uses the Anthropic text when available', async () => {
    const create = vi.fn().mockResolvedValue({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'You absolute legend.' }] });
    ai.getAnthropic.mockReturnValue({ messages: { create } });
    const res = await request(app).post('/checkins').set(auth).send({ mood: 'GREAT' });
    expect(res.status).toBe(201);
    expect(db.post.create.mock.calls[0][0].data.caption).toBe('You absolute legend.');
  });

  it('rejects an unknown mood', async () => {
    const res = await request(app).post('/checkins').set(auth).send({ mood: 'SPICY' });
    expect(res.status).toBe(400);
  });

  it('reports today status', async () => {
    const none = await request(app).get('/checkins/today').set(auth);
    expect(none.body).toEqual({ checkedIn: false });
    db.moodCheckIn.findFirst.mockResolvedValue({ id: 'ci-1', mood: 'MEH', generatedText: 'hi', postId: 'p', date: new Date() });
    const some = await request(app).get('/checkins/today').set(auth);
    expect(some.body.checkedIn).toBe(true);
    expect(some.body.checkIn.id).toBe('ci-1');
  });
});
