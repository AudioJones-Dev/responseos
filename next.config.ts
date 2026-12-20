import type { NextConfig } from "next";
import { isHostedVercel } from "./lib/auth/auth-required";

if (isHostedVercel(process.env)) {
  if (!/^(1|true|yes|on)$/i.test(process.env.RESPONSEOS_REQUIRE_AUTH ?? "")) {
    throw new Error("Hosted builds require RESPONSEOS_REQUIRE_AUTH=true.");
  }
  if (process.env.RESPONSEOS_PUBLIC_AUDIT_INTAKE_ENABLED === "true") {
    throw new Error("Public audit intake is on hold pending reviewed WAF 429 evidence (ADR-0047).");
  }
}

/**
 * Security headers for the public demo deploy (D6, gap doc
 * docs/GTM_GAP_AND_DEPLOYMENT_PLAN.md). Conservative, host-agnostic defaults;
 * tune per compliance lane at go-live. Applied to every route.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const nextConfig: NextConfig = {
  env: {
    RESPONSEOS_BUILD_SHA:
      process.env.RESPONSEOS_BUILD_SHA ??
      process.env.VERCEL_GIT_COMMIT_SHA ??
      "local",
  },
  // Don't advertise the framework.
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
