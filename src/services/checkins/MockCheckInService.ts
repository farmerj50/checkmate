import type { CheckInService } from './CheckInService';
import type { MoodCheckIn, MoodValue, SubmitCheckInResult, TodayCheckIn } from './types';

const NETWORK_DELAY_MS = 600;
const LINES: Record<MoodValue, string> = {
  GREAT: 'Look at you, thriving like a houseplant that finally found the right window.',
  MEH: "A solid 'meh' — the beige cardigan of days. Comfortable and kind of iconic.",
  ROUGH: 'Today tried it. You survived it. That counts as a win with extra steps.',
  WILD: "Chaos called and you picked up on the first ring. Respect.",
};

function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), NETWORK_DELAY_MS));
}

/** In-memory check-in for local UI work; resets on page reload. */
export class MockCheckInService implements CheckInService {
  private today: MoodCheckIn | null = null;

  async getToday(): Promise<TodayCheckIn> {
    return delay(this.today ? { checkedIn: true, checkIn: { ...this.today } } : { checkedIn: false });
  }

  async submit(mood: MoodValue): Promise<SubmitCheckInResult> {
    if (this.today) {
      throw Object.assign(new Error('Already checked in today'), { status: 409 });
    }
    const now = new Date().toISOString();
    const postId = `mock-checkin-post-${Date.now()}`;
    this.today = { id: `mock-checkin-${Date.now()}`, mood, generatedText: LINES[mood], postId, date: now };
    return delay({
      checkIn: { ...this.today },
      post: { id: postId, videoUrl: `/checkin/${mood.toLowerCase()}.mp4`, caption: LINES[mood], createdAt: now },
    });
  }
}
