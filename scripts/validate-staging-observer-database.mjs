import fs from "node:fs";
import { pathToFileURL } from "node:url";

import {
  CANONICAL_STAGING_DATABASE,
  DATABASE_IDENTITY_NAME,
  canonicalNeonMetadataErrors,
  matchingCustomEnvironmentEntries,
  parseNeonTarget,
} from "./validate-staging-env.mjs";

// Variables whose values a deployment captures at creation. If any changed after the
// tested deployment was created, the current attestation no longer describes it.
const DEPLOYMENT_BOUND_NAMES = ["DATABASE_URL", "DIRECT_URL", DATABASE_IDENTITY_NAME];

function deploymentBindingErrors(deployment, envMetadata) {
  const createdAt = deployment?.createdAt;
  if (!Number.isSafeInteger(createdAt)) {
    return ["Tested deployment evidence has no creation time to bind its database variables to"];
  }
  const entries = Array.isArray(envMetadata) ? envMetadata : envMetadata?.envs;
  if (!Array.isArray(entries)) {
    return ["Vercel environment metadata must contain an envs array"];
  }
  const errors = [];
  for (const name of DEPLOYMENT_BOUND_NAMES) {
    const matches = matchingCustomEnvironmentEntries(entries, name);
    if (matches.length !== 1 || !Number.isSafeInteger(matches[0].updatedAt)) {
      errors.push(`Missing unique Vercel revision metadata for ${name}`);
    } else if (matches[0].updatedAt > createdAt) {
      errors.push(`${name} changed after the tested deployment was created; its database binding is stale`);
    }
  }
  return errors;
}

// The A10 observer must read the same canonical staging database the tested deployment
// is bound to. Messages name the problem only; the URL is never echoed.
export function validateStagingObserverDatabase(observerUrl, neonMetadata, binding) {
  const errors = [];
  const target = parseNeonTarget(observerUrl);
  if (!target) {
    errors.push("STAGING_READONLY_DATABASE_URL must resolve to an identifiable Neon endpoint and database");
  } else {
    if (target.endpointId !== CANONICAL_STAGING_DATABASE.endpointId) {
      errors.push("STAGING_READONLY_DATABASE_URL must use the canonical Neon staging endpoint");
    }
    if (target.databaseName !== CANONICAL_STAGING_DATABASE.databaseName) {
      errors.push("STAGING_READONLY_DATABASE_URL must use the canonical Neon staging database");
    }
  }
  errors.push(...canonicalNeonMetadataErrors(neonMetadata));
  errors.push(...deploymentBindingErrors(binding?.deployment, binding?.envMetadata));
  return errors;
}

function main() {
  const paths = process.argv.slice(2);
  if (paths.length !== 6) {
    console.error(
      "Usage: node scripts/validate-staging-observer-database.mjs <project.json> <branch.json> <endpoints.json> <databases.json> <vercel-deployment.json> <vercel-env-unfiltered.json>",
    );
    process.exit(1);
  }
  const read = (path) => JSON.parse(fs.readFileSync(path, "utf8"));
  const names = ["project", "branch", "endpoints", "databases"];
  const neonMetadata = Object.fromEntries(names.map((name, index) => [name, read(paths[index])]));
  const errors = validateStagingObserverDatabase(process.env.STAGING_READONLY_DATABASE_URL, neonMetadata, {
    deployment: read(paths[4]),
    envMetadata: read(paths[5]),
  });
  if (errors.length > 0) {
    console.error(["Observer database verification failed:", ...errors].join("\n"));
    process.exit(1);
  }
  console.log(
    "Observer database verification passed: it resolves to the canonical Neon staging endpoint and database, and the database variables were last changed before the tested deployment was created.",
  );
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
