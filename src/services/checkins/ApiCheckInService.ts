import { api } from '../../lib/api';
import type { CheckInService } from './CheckInService';
import type { MoodValue, SubmitCheckInResult, TodayCheckIn } from './types';

/** Same loud contract assertion as ApiSocialService: a missing key throws instead of degrading. */
function expect<T>(data: unknown, keys: (keyof T)[], context: string): T {
  const missing = keys.filter((k) => data == null || typeof data !== 'object' || !(k in data));
  if (missing.length > 0) {
    throw new Error(
      `ApiCheckInService.${context}: response did not match the contract — ` +
      `missing ${missing.join(', ')}. Got: ${JSON.stringify(data)}`
    );
  }
  return data as T;
}

export class ApiCheckInService implements CheckInService {
  // GET /api/checkins/today -> { checkedIn, checkIn? }
  async getToday(): Promise<TodayCheckIn> {
    const raw = await api.get<unknown>('/checkins/today');
    const data = expect<TodayCheckIn>(raw, ['checkedIn'], 'getToday');
    if (data.checkedIn) expect<{ checkIn: unknown }>(data, ['checkIn'], 'getToday');
    return data;
  }

  // POST /api/checkins { mood } -> 201 { checkIn, post } | 409 already checked in
  async submit(mood: MoodValue): Promise<SubmitCheckInResult> {
    const raw = await api.post<unknown>('/checkins', { mood });
    return expect<SubmitCheckInResult>(raw, ['checkIn', 'post'], 'submit');
  }
}
