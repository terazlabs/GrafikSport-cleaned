"use client";

import { createAuthClient } from "better-auth/react";

/** The browser side of sign-in: talks to /api/auth on this site. */
export const authClient = createAuthClient();
