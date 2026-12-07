import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ user: {
  findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(),
} }));
const identity = vi.hoisted(() => ({ uid: 'firebase-google-user', email: 'Member@Example.com', emailVerified: true }));
const firebase = vi.hoisted(() => ({ userExists: vi.fn() }));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('../src/middleware/auth', () => ({
  demoAuthEnabled: () => false,
  firebaseUserExists: firebase.userExists,
  authenticateToken: (req: express.Request & { user?: typeof identity }, _res: express.Response, next: express.NextFunction) => {
    req.user = identity;
    next();
  },
}));
import authRouter from '../src/routes/auth';
const app = express().use(express.json()).use('/api/auth', authRouter);

beforeEach(() => {
  vi.resetAllMocks();
  identity.email = 'Member@Example.com';
  identity.emailVerified = true;
  db.user.findUnique.mockResolvedValue(null);
  db.user.findFirst.mockResolvedValue(null);
  db.user.updateMany.mockResolvedValue({ count: 0 });
  firebase.userExists.mockResolvedValue(true);
});

describe('Profile lookup before onboarding', () => {
  it('returns the existing profile for the authenticated identity without an email fallback', async () => {
    db.user.findUnique.mockResolvedValue({ id: 'own-profile', firebaseUid: identity.uid });
    const response = await request(app).get('/api/auth/me');
    expect(response.status).toBe(200);
    expect(response.body.user.id).toBe('own-profile');
    expect(db.user.findFirst).not.toHaveBeenCalled();
  });

  it('allows onboarding only when neither the identity nor its email has a profile', async () => {
    const response = await request(app).get('/api/auth/me');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ user: null });
    expect(db.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: identity.email, mode: 'insensitive' } },
      select: { id: true, firebaseUid: true },
    });
  });

  it('reconnects a verified Firebase account to its legacy demo profile', async () => {
    const repaired = { id: 'legacy-profile', firebaseUid: identity.uid, email: identity.email };
    db.user.findFirst.mockResolvedValue({ id: repaired.id, firebaseUid: 'demo_member_example_com' });
    db.user.updateMany.mockResolvedValue({ count: 1 });
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(repaired);

    const response = await request(app).get('/api/auth/me');

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual(repaired);
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: repaired.id, firebaseUid: 'demo_member_example_com' },
      data: { firebaseUid: identity.uid, lastActive: expect.any(Date) },
    });
  });

  it('does not reconnect a legacy demo profile from an unverified email', async () => {
    identity.emailVerified = false;
    db.user.findFirst.mockResolvedValue({ id: 'legacy-profile', firebaseUid: 'demo_member_example_com' });

    const response = await request(app).get('/api/auth/me');

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('auth/profile-conflict');
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });

  it('returns a conflict instead of new-user status for an email on another identity', async () => {
    db.user.findFirst.mockResolvedValue({ id: 'private-existing-profile', firebaseUid: 'other-real-firebase-uid' });
    const response = await request(app).get('/api/auth/me');
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('auth/profile-conflict');
    expect(response.body).not.toHaveProperty('user');
    expect(JSON.stringify(response.body)).not.toContain('private-existing-profile');
    expect(db.user.create).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it('reconnects a verified account when the profile\'s old Firebase UID is orphaned', async () => {
    const repaired = { id: 'orphaned-profile', firebaseUid: identity.uid, email: identity.email };
    db.user.findFirst.mockResolvedValue({ id: repaired.id, firebaseUid: 'removed-firebase-uid' });
    firebase.userExists.mockResolvedValue(false);
    db.user.updateMany.mockResolvedValue({ count: 1 });
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(repaired);

    const response = await request(app).get('/api/auth/me');

    expect(response.status).toBe(200);
    expect(response.body.user).toEqual(repaired);
    expect(firebase.userExists).toHaveBeenCalledWith('removed-firebase-uid');
    expect(db.user.updateMany).toHaveBeenCalledWith({
      where: { id: repaired.id, firebaseUid: 'removed-firebase-uid' },
      data: { firebaseUid: identity.uid, lastActive: expect.any(Date) },
    });
  });

  it('fails closed when Firebase cannot verify whether the old identity exists', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      db.user.findFirst.mockResolvedValue({ id: 'private-existing-profile', firebaseUid: 'unknown-firebase-uid' });
      firebase.userExists.mockRejectedValue(new Error('Firebase unavailable'));
      const response = await request(app).get('/api/auth/me');
      expect(response.status).toBe(500);
      expect(db.user.updateMany).not.toHaveBeenCalled();
    } finally { log.mockRestore(); }
  });

  it('uses only the token email, ignoring a supplied email or Firebase ID', async () => {
    await request(app).get('/api/auth/me?email=target@example.com&firebaseUid=other-user');
    expect(db.user.findUnique).toHaveBeenCalledWith({ where: { firebaseUid: identity.uid } });
    expect(db.user.findFirst).toHaveBeenCalledWith({
      where: { email: { equals: identity.email, mode: 'insensitive' } },
      select: { id: true, firebaseUid: true },
    });
  });

  it('recognizes the same identity if registration finishes during the lookup', async () => {
    db.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'own-profile', firebaseUid: identity.uid });
    db.user.findFirst.mockResolvedValue({ id: 'own-profile', firebaseUid: 'other-real-firebase-uid' });
    const response = await request(app).get('/api/auth/me');
    expect(response.status).toBe(200);
    expect(response.body.user.id).toBe('own-profile');
    expect(db.user.findUnique).toHaveBeenLastCalledWith({ where: { firebaseUid: identity.uid } });
  });

  it('does not treat a failed email lookup as a new profile', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      db.user.findFirst.mockRejectedValue(new Error('Database unavailable'));
      const response = await request(app).get('/api/auth/me');
      expect(response.status).toBe(500);
      expect(response.body).not.toHaveProperty('user');
    } finally { log.mockRestore(); }
  });
});
