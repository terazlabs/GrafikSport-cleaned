/**
 * Password length limits, shared by the server (src/lib/auth/auth.ts) and the
 * forms that explain them. 8 is Better Auth's default and NIST SP 800-63B's
 * minimum; long passphrases are welcome.
 */
export const minPasswordLength = 8;
export const maxPasswordLength = 128;
