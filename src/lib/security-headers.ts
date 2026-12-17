export interface SecurityHeader {
  readonly key: string;
  readonly value: string;
}

export interface SecurityHeaderOptions {
  /** A production build (`next build`): adds HSTS and leaves out the dev-only `unsafe-eval`. */
  readonly production: boolean;
  readonly servedOverHttps?: boolean;
}

/** One year, without `preload`: preloading is hard to undo and needs the final domain. */
const hstsMaxAgeSeconds = 31_536_000;

export function contentSecurityPolicy({
  production,
  servedOverHttps = production,
}: SecurityHeaderOptions): string {
  const directives: Record<string, readonly string[]> = {
    "default-src": ["'self'"],
    // React's development build evaluates code for its error overlay and
    // call stacks; production never needs `unsafe-eval`.
    "script-src": production
      ? ["'self'", "'unsafe-inline'"]
      : ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'"],
    "connect-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    // Only a response header can set this (a <meta> CSP ignores it): no other
    // site may show GrafikSport in a frame, so it can't be used for clickjacking.
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives).map(
    ([name, sources]) => `${name} ${sources.join(" ")}`,
  );
  if (servedOverHttps) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

export function securityHeaders(options: SecurityHeaderOptions): SecurityHeader[] {
  const headers: SecurityHeader[] = [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ];
  // Only in production builds; `next dev` serves plain HTTP, where HSTS means
  // nothing. No `includeSubDomains` until the production domain and its
  // subdomains are decided.
  if (options.production) {
    headers.push({
      key: "Strict-Transport-Security",
      value: `max-age=${String(hstsMaxAgeSeconds)}`,
    });
  }
  return headers;
}
