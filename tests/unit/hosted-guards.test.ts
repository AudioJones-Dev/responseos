import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { isAuthRequired } from "@/lib/auth/auth-required";
import { isPublicAuditIntakeEnabled, isPublicPath } from "@/lib/auth/route-protection";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("RESPONSEOS_PUBLIC_AUDIT_INTAKE_ENABLED", undefined);
});
afterEach(() => { vi.unstubAllEnvs(); });

test.each([undefined, "", "0", "false", "off", " "])("hosted builds reject auth setting %s", async (value) => {
  vi.stubEnv("RESPONSEOS_REQUIRE_AUTH", value);
  await expect(import("../../next.config")).rejects.toThrow("RESPONSEOS_REQUIRE_AUTH");
});

test("hosted builds accept explicit auth with public intake closed", async () => {
  vi.stubEnv("RESPONSEOS_REQUIRE_AUTH", "true");
  await expect(import("../../next.config")).resolves.toHaveProperty("default");
});

test("hosted builds reject premature public intake", async () => {
  vi.stubEnv("RESPONSEOS_REQUIRE_AUTH", "1");
  vi.stubEnv("RESPONSEOS_PUBLIC_AUDIT_INTAKE_ENABLED", "true");
  await expect(import("../../next.config")).rejects.toThrow("WAF 429");
});

test.each([{ VERCEL_ENV: "preview" }, { VERCEL_ENV: "production" }, { VERCEL: "1" }])(
  "runtime guards survive environment drift on %o", (host) => {
    const env = { ...host, RESPONSEOS_REQUIRE_AUTH: "false", RESPONSEOS_PUBLIC_AUDIT_INTAKE_ENABLED: "true" };
    expect(isAuthRequired(env)).toBe(true);
    expect(isPublicAuditIntakeEnabled(env)).toBe(false);
    expect(isPublicPath("/api/audit-requests", env)).toBe(false);
    expect(isPublicPath("/audit", env)).toBe(true);
  },
);

test("local development preserves the mock and intake switches", () => {
  const env = { VERCEL: "1", VERCEL_ENV: "development", RESPONSEOS_PUBLIC_AUDIT_INTAKE_ENABLED: "true" };
  expect(isAuthRequired(env)).toBe(false);
  expect(isPublicPath("/api/audit-requests", env)).toBe(true);
});
