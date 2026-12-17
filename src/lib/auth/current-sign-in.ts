import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { cache } from "react";

import { auth } from "./auth";
import { type SignedIn, toSignedIn } from "./signed-in";

/**
 * Who is signed in for this request, or null. Requests without a session
 * cookie never touch the database. Cached per request, as the layout, the
 * language and the page all ask.
 */
export const currentSignIn = cache(async (): Promise<SignedIn | null> => {
  const requestHeaders = await headers();
  if (getSessionCookie(requestHeaders) === null) return null;

  const session = await auth().api.getSession({ headers: requestHeaders });
  return session === null ? null : toSignedIn(session.user);
});
