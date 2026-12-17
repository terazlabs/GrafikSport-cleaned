import { createHash, timingSafeEqual } from "node:crypto";

export function isCronRequest(authorization: string | null, secret: string | undefined): boolean {
  if (secret === undefined || secret === "") return false;
  if (authorization === null) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(authorization), digest(`Bearer ${secret}`));
}
