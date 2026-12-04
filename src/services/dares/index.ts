import { ApiDareService } from './ApiDareService';
import type { DareService } from './DareService';

/**
 * Live: the /api/dares backend ships in the same change as this UI. Swap to
 * `new MockDareService()` (from './MockDareService') for local-only UI work
 * when the backend isn't reachable. Screens import `dareService` from here and
 * never touch either implementation directly.
 */
export const dareService: DareService = new ApiDareService();

export type { DareService } from './DareService';
export type { Dare, DareStatus, Page } from './types';
