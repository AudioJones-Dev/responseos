export function isHostedVercel(env: Readonly<Record<string, string | undefined>>): boolean {
  return env.VERCEL_ENV === "production" || env.VERCEL_ENV === "preview" ||
    (env.VERCEL === "1" && env.VERCEL_ENV !== "development");
}

// Both the proxy and session resolver must reject the privileged dev fallback on hosted deployments.
export function isAuthRequired(
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (isHostedVercel(env)) return true;
  const value = env.RESPONSEOS_REQUIRE_AUTH;
  return Boolean(value && value !== "0" && value.toLowerCase() !== "false");
}
