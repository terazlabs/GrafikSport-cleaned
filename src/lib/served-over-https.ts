/**
 * Whether the app is served only over HTTPS. Every Vercel deployment is, and
 * Vercel sets VERCEL=1 both when it builds and when it runs the app. A
 * production build run on plain HTTP (`pnpm start`, the end-to-end tests)
 * is not.
 *
 * HTTPS-only settings depend on this, not on NODE_ENV: Safari's engine loads
 * nothing when `upgrade-insecure-requests` is sent over `http://localhost`,
 * and on Linux it refuses Secure cookies there (found with the iPhone
 * end-to-end tests).
 */
export function servedOverHttps(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  return environment["VERCEL"] === "1";
}
