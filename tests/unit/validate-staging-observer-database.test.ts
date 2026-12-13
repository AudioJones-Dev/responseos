import { describe, expect, test } from "vitest";

import { CANONICAL_STAGING_VERCEL } from "@/scripts/staging-vercel-custom-environment.mjs";
import { CANONICAL_STAGING_DATABASE } from "@/scripts/validate-staging-env.mjs";
import { validateStagingObserverDatabase } from "@/scripts/validate-staging-observer-database.mjs";

const ENDPOINT_ID = CANONICAL_STAGING_DATABASE.endpointId;
const OBSERVER_URL = `postgresql://observer:observer-secret@${ENDPOINT_ID}.us-west-2.aws.neon.tech/${CANONICAL_STAGING_DATABASE.databaseName}?sslmode=require`;

const NEON_METADATA = {
  project: { project: { id: CANONICAL_STAGING_DATABASE.projectId, name: CANONICAL_STAGING_DATABASE.projectName } },
  branch: {
    branch: {
      id: CANONICAL_STAGING_DATABASE.branchId,
      project_id: CANONICAL_STAGING_DATABASE.projectId,
      name: CANONICAL_STAGING_DATABASE.branchName,
    },
  },
  endpoints: {
    endpoints: [{
      id: ENDPOINT_ID,
      project_id: CANONICAL_STAGING_DATABASE.projectId,
      branch_id: CANONICAL_STAGING_DATABASE.branchId,
      type: "read_write",
      disabled: false,
    }],
  },
  databases: { databases: [{ name: CANONICAL_STAGING_DATABASE.databaseName, branch_id: CANONICAL_STAGING_DATABASE.branchId }] },
};

const DEPLOYMENT_CREATED_AT = 1_793_500_000_000;

function envEntry(key: string, updatedAt: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `env_${key}`,
    key,
    type: "encrypted",
    target: [],
    customEnvironmentIds: [CANONICAL_STAGING_VERCEL.customEnvironmentId] as string[],
    updatedAt,
    ...overrides,
  };
}

const BOUND_NAMES = ["DATABASE_URL", "DIRECT_URL", "RESPONSEOS_DATABASE_IDENTITY"];

function binding(updatedAt: Record<string, number> = {}, deployment: Record<string, unknown> = { createdAt: DEPLOYMENT_CREATED_AT }) {
  return {
    deployment,
    envMetadata: { envs: BOUND_NAMES.map((name) => envEntry(name, updatedAt[name] ?? DEPLOYMENT_CREATED_AT - 60_000)) },
  };
}

describe("A10 observer database binding", () => {
  test("accepts the canonical endpoint and database when the deployment postdates its database variables", () => {
    expect(validateStagingObserverDatabase(OBSERVER_URL, NEON_METADATA, binding())).toEqual([]);
  });

  test("rejects another endpoint, another database, or an unparseable URL without echoing it", () => {
    const wrongEndpoint = validateStagingObserverDatabase(OBSERVER_URL.replace(ENDPOINT_ID, "ep-other-a1b2c3d4"), NEON_METADATA, binding());
    expect(wrongEndpoint).toContain("STAGING_READONLY_DATABASE_URL must use the canonical Neon staging endpoint");
    const wrongDatabase = validateStagingObserverDatabase(OBSERVER_URL.replace("/neondb", "/otherdb"), NEON_METADATA, binding());
    expect(wrongDatabase).toContain("STAGING_READONLY_DATABASE_URL must use the canonical Neon staging database");
    const unparseable = validateStagingObserverDatabase("not a url", NEON_METADATA, binding());
    expect(unparseable).toEqual(["STAGING_READONLY_DATABASE_URL must resolve to an identifiable Neon endpoint and database"]);
    for (const message of [...wrongEndpoint, ...wrongDatabase]) expect(message).not.toContain("observer-secret");
  });

  test("rejects Neon evidence that does not bind the endpoint to the staging branch", () => {
    const errors = validateStagingObserverDatabase(OBSERVER_URL, {
      ...NEON_METADATA,
      endpoints: { endpoints: [{ ...NEON_METADATA.endpoints.endpoints[0], branch_id: "br-other" }] },
    }, binding());
    expect(errors).toContain("Neon endpoint evidence does not bind the canonical endpoint to the staging branch");
  });

  test("rejects a database binding that changed after the tested deployment was created", () => {
    for (const name of BOUND_NAMES) {
      const errors = validateStagingObserverDatabase(OBSERVER_URL, NEON_METADATA, binding({ [name]: DEPLOYMENT_CREATED_AT + 1 }));
      expect(errors).toEqual([`${name} changed after the tested deployment was created; its database binding is stale`]);
    }
  });

  test("fails closed on missing deployment or revision evidence", () => {
    expect(validateStagingObserverDatabase(OBSERVER_URL, NEON_METADATA, binding({}, {}))).toEqual([
      "Tested deployment evidence has no creation time to bind its database variables to",
    ]);
    expect(validateStagingObserverDatabase(OBSERVER_URL, NEON_METADATA, undefined)).toEqual([
      "Tested deployment evidence has no creation time to bind its database variables to",
    ]);
    expect(validateStagingObserverDatabase(OBSERVER_URL, NEON_METADATA, {
      deployment: { createdAt: DEPLOYMENT_CREATED_AT },
      envMetadata: {},
    })).toEqual(["Vercel environment metadata must contain an envs array"]);

    const withoutIdentity = binding();
    withoutIdentity.envMetadata.envs = withoutIdentity.envMetadata.envs.filter((entry) => entry.key !== "RESPONSEOS_DATABASE_IDENTITY");
    expect(validateStagingObserverDatabase(OBSERVER_URL, NEON_METADATA, withoutIdentity)).toEqual([
      "Missing unique Vercel revision metadata for RESPONSEOS_DATABASE_IDENTITY",
    ]);

    const duplicated = binding();
    duplicated.envMetadata.envs.push(envEntry("DATABASE_URL", DEPLOYMENT_CREATED_AT - 1, { id: "env_dup" }));
    expect(validateStagingObserverDatabase(OBSERVER_URL, NEON_METADATA, duplicated)).toEqual([
      "Missing unique Vercel revision metadata for DATABASE_URL",
    ]);
  });

  test("ignores revisions that belong to another environment", () => {
    const otherEnvironment = binding({ DIRECT_URL: DEPLOYMENT_CREATED_AT + 1 });
    otherEnvironment.envMetadata.envs = otherEnvironment.envMetadata.envs.map((entry) =>
      entry.key === "DIRECT_URL" ? { ...entry, customEnvironmentIds: ["env_other"] } : entry,
    );
    expect(validateStagingObserverDatabase(OBSERVER_URL, NEON_METADATA, otherEnvironment)).toEqual([
      "Missing unique Vercel revision metadata for DIRECT_URL",
    ]);
  });
});
