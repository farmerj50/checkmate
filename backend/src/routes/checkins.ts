/**
 * DAILY ROAST CHECK-IN
 * Once per (UTC) calendar day a user picks a mood; the AI writes a short roast
 * or pep talk, which is published as a regular video-first Post (a branded
 * per-mood placeholder clip as the video, the generated text as the caption)
 * so it flows through the existing feed, reactions, saves and notifications.
 */
import express from 'express';
import type { MoodValue } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { authenticateToken, AuthenticatedRequest } from '../middleware/auth';
import { activeUserIdentityWhere } from '../lib/access';
import { getAnthropic, getOpenAI } from '../lib/ai';

const router = express.Router();

const MOODS = ['GREAT', 'MEH', 'ROUGH', 'WILD'] as const;
const MAX_TEXT = 240;
const AI_TIMEOUT_MS = 15_000;

export const FALLBACK_LINES: Record<MoodValue, string[]> = {
  GREAT: [
    "Look at you, thriving like a houseplant that finally got moved to the right window. Save some good vibes for the rest of us.",
    "A great day? Bold of you to admit that publicly. We'll allow it — keep that energy rolling.",
    "Main character energy detected. Try not to blind anyone with all that glow.",
  ],
  MEH: [
    "A solid 'meh' — the beige cardigan of days. Comfortable, forgettable, and honestly kind of iconic.",
    "Not great, not terrible, just vibing at 50% battery. Tomorrow's got your name on it.",
    "Meh is just 'great' that hasn't had its coffee yet. Hang in there.",
  ],
  ROUGH: [
    "Rough day? You still showed up and checked in, which is more than your to-do list can say. Proud of you.",
    "Today tried it. You survived it. That's a win with extra steps.",
    "Even rough days end at midnight. Go be soft with yourself — you've earned it.",
  ],
  WILD: [
    "A wild day? We're not asking questions, we're just here to say: hydrate, and maybe don't post the evidence.",
    "Chaos called and you picked up on the first ring. Respect.",
    "Wild days make the best stories. Save the details for the group chat.",
  ],
};

/** Branded per-mood placeholder clip used as the check-in post's video. */
export function checkInVideoUrl(mood: MoodValue): string {
  const base = (process.env.CHECKIN_VIDEO_BASE_URL ?? '').replace(/\/+$/, '');
  return `${base}/checkin/${mood.toLowerCase()}.mp4`;
}

function fallbackLine(mood: MoodValue): string {
  const lines = FALLBACK_LINES[mood];
  return lines[Math.floor(Math.random() * lines.length)];
}

function clean(text: string): string {
  const trimmed = text.trim().replace(/^["“]|["”]$/g, '').trim();
  return trimmed.length > MAX_TEXT ? `${trimmed.slice(0, MAX_TEXT - 1).trimEnd()}…` : trimmed;
}

/** Start of the current UTC calendar day and the start of the next one. */
export function utcDayBounds(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

/**
 * Anthropic first, OpenAI as fallback, and a canned line when neither is
 * configured or the call fails — the check-in never hard-fails on AI.
 */
export async function generateRoast(mood: MoodValue): Promise<string> {
  const prompt = `Write a short, funny, warm roast or pep talk (2-3 sentences, under ${MAX_TEXT} characters) for someone whose day was '${mood.toLowerCase()}'. Be witty, never mean-spirited, never reference anything the user hasn't told you. Reply with only the text — no quotes, no hashtags.`;
  try {
    const anthropic = getAnthropic();
    if (anthropic) {
      const message = await anthropic.messages.create({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 150,
        messages: [{ role: 'user', content: prompt }],
      }, { timeout: AI_TIMEOUT_MS });
      if (message.stop_reason !== 'refusal') {
        const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
        if (text.trim()) return clean(text);
      }
      return fallbackLine(mood);
    }
    const openai = getOpenAI();
    if (openai) {
      const completion = await openai.chat.completions.create({
        model: 'gpt-4o-mini',
        max_tokens: 150,
        messages: [{ role: 'user', content: prompt }],
      }, { timeout: AI_TIMEOUT_MS });
      const text = completion.choices[0]?.message?.content ?? '';
      if (text.trim()) return clean(text);
    }
  } catch (err) {
    console.warn('Check-in AI generation failed, using fallback line:', (err as Error).message);
  }
  return fallbackLine(mood);
}

const CHECKIN_SELECT = { id: true, mood: true, generatedText: true, postId: true, date: true } as const;

function hasPrismaCode(err: unknown, code: string) {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === code;
}

class AlreadyCheckedIn extends Error {}

// ── GET /today ────────────────────────────────────────────────────────────────
router.get('/today', authenticateToken, async (req: AuthenticatedRequest, res) => {
  try {
    const me = await prisma.user.findUnique({ where: activeUserIdentityWhere(req.user!.uid), select: { id: true } });
    if (!me) return res.status(404).json({ error: 'User not found' });
    const { start, end } = utcDayBounds();
    const checkIn = await prisma.moodCheckIn.findFirst({
      where: { userId: me.id, date: { gte: start, lt: end } },
      select: CHECKIN_SELECT,
    });
    res.json(checkIn ? { checkedIn: true, checkIn } : { checkedIn: false });
  } catch {
    res.status(500).json({ error: 'Request could not be completed' });
  }
});

// ── POST / ────────────────────────────────────────────────────────────────────
router.post('/', authenticateToken, async (req: AuthenticatedRequest, res) => {
  const parsed = z.object({ mood: z.enum(MOODS) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request' });
  const { mood } = parsed.data;

  try {
    const me = await prisma.user.findUnique({ where: activeUserIdentityWhere(req.user!.uid), select: { id: true } });
    if (!me) return res.status(404).json({ error: 'User not found' });

    const { start, end } = utcDayBounds();
    const todayWhere = { userId: me.id, date: { gte: start, lt: end } };
    // Cheap early exit so a repeat tap doesn't spend an AI call.
    if (await prisma.moodCheckIn.findFirst({ where: todayWhere, select: { id: true } })) {
      return res.status(409).json({ error: 'Already checked in today' });
    }

    const generatedText = await generateRoast(mood);

    // Re-check and write under SERIALIZABLE so two concurrent submissions
    // can't both land; the loser fails with a serialization error -> 409.
    const result = await prisma.$transaction(async (tx) => {
      if (await tx.moodCheckIn.findFirst({ where: todayWhere, select: { id: true } })) throw new AlreadyCheckedIn();
      const post = await tx.post.create({
        data: { authorId: me.id, videoUrl: checkInVideoUrl(mood), caption: generatedText },
        select: { id: true, videoUrl: true, caption: true, createdAt: true },
      });
      const checkIn = await tx.moodCheckIn.create({
        data: { userId: me.id, mood, generatedText, postId: post.id },
        select: CHECKIN_SELECT,
      });
      return { checkIn, post };
    }, { isolationLevel: 'Serializable' });

    res.status(201).json(result);
  } catch (err) {
    if (err instanceof AlreadyCheckedIn || hasPrismaCode(err, 'P2034')) {
      return res.status(409).json({ error: 'Already checked in today' });
    }
    res.status(500).json({ error: 'Request could not be completed' });
  }
});

export default router;
