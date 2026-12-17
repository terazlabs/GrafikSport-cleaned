import type { FacilityTransaction } from "@/lib/db/facility-scope";
import { fillFreedPlaces } from "@/lib/sessions/session-places";

/**
 * What the freed-place event receives: the transaction it runs in, the session,
 * and the moment it happens.
 */
export type PlaceFreedHook = (
  tx: FacilityTransaction,
  session: { readonly id: string },
  now: Date,
) => Promise<void>;

export const onPlaceFreed: PlaceFreedHook = (tx, session, now) =>
  fillFreedPlaces(tx, { sessionId: session.id, now });
