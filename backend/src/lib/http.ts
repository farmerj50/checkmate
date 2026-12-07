import type { Response } from 'express';
import { Prisma, type User } from '@prisma/client';
import { prisma } from './prisma';
import { activeUserIdentityWhere } from './access';
import type { AuthenticatedRequest } from '../middleware/auth';

/** Thrown inside a route to send `body` with `status`; sendError turns it into the response. */
export class HttpError extends Error {
  constructor(public status: number, public body: Record<string, unknown>) { super(String(body.error)); }
}

export function prismaCode(err: unknown) {
  return typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
}

function isSerializationFailure(err: unknown) {
  if (prismaCode(err) === 'P2034') return true;
  if (prismaCode(err) !== 'P2010' || typeof err !== 'object' || err === null) return false;
  return (err as { meta?: { code?: string } }).meta?.code === '40001';
}

/** Run `fn` in a SERIALIZABLE transaction, retrying serialization conflicts (P2034). */
export async function serializable<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (err) {
      if (isSerializationFailure(err) && i < attempts) continue;
      throw err;
    }
  }
}

export function sendError(res: Response, err: unknown, fallback: string, area = 'API') {
  if (err instanceof HttpError) return res.status(err.status).json(err.body);
  if (prismaCode(err) === 'P2002') return res.status(409).json({ error: 'Already exists' });
  if (isSerializationFailure(err)) return res.status(409).json({ error: 'Busy, try again' });
  console.error(`${area}: ${fallback}`, err);
  return res.status(500).json({ error: fallback });
}

export async function currentUser(req: AuthenticatedRequest): Promise<User> {
  const me = await prisma.user.findUnique({ where: activeUserIdentityWhere(req.user!.uid) });
  if (!me) throw new HttpError(404, { error: 'User not found' });
  return me;
}
