import { ApiCheckInService } from './ApiCheckInService';
import type { CheckInService } from './CheckInService';

/**
 * Live: the /api/checkins backend ships in the same change as this UI. Swap to
 * `new MockCheckInService()` (from './MockCheckInService') for local-only UI
 * work when the backend isn't reachable. Screens import `checkInService` from
 * here and never touch either implementation directly.
 */
export const checkInService: CheckInService = new ApiCheckInService();

export type { CheckInService } from './CheckInService';
export type { CheckInPost, MoodCheckIn, MoodValue, SubmitCheckInResult, TodayCheckIn } from './types';
