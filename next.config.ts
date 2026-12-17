import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

import { securityHeaders } from "./src/lib/security-headers";
import { servedOverHttps } from "./src/lib/served-over-https";

// Points next-intl at src/i18n/request.ts, which picks each request's language.
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Baseline security headers on every page, route and file (src/lib/security-headers.ts).
  headers() {
    // Evaluated at build time: Vercel builds are HTTPS-only, a local
    // production build (`pnpm start`, end-to-end tests) is plain HTTP.
    const headers = securityHeaders({
      production: process.env.NODE_ENV === "production",
      servedOverHttps: servedOverHttps(),
    });
    return Promise.resolve([{ source: "/:path*", headers }]);
  },
};

export default withNextIntl(nextConfig);
