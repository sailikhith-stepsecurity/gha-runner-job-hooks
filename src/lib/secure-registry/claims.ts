import { readJsonFile } from "../files";

export type DeclaredClaims = Record<string, string>;

const CLAIM_ENV: ReadonlyArray<[claim: string, env: string]> = [
  ["repository", "GITHUB_REPOSITORY"],
  ["repository_id", "GITHUB_REPOSITORY_ID"],
  ["repository_owner", "GITHUB_REPOSITORY_OWNER"],
  ["repository_owner_id", "GITHUB_REPOSITORY_OWNER_ID"],
  ["run_id", "GITHUB_RUN_ID"],
  ["run_attempt", "GITHUB_RUN_ATTEMPT"],
  ["runner_environment", "RUNNER_ENVIRONMENT"],
  ["workflow_ref", "GITHUB_WORKFLOW_REF"],
  ["sha", "GITHUB_SHA"],
  ["event_name", "GITHUB_EVENT_NAME"],
  ["ref", "GITHUB_REF"],
  ["head_ref", "GITHUB_HEAD_REF"],
  ["actor", "GITHUB_ACTOR"],
  ["actor_id", "GITHUB_ACTOR_ID"],
];

export function buildDeclaredClaims(env: NodeJS.ProcessEnv): DeclaredClaims {
  const claims: DeclaredClaims = {};
  for (const [claim, name] of CLAIM_ENV) {
    const value = env[name];
    if (value) {
      claims[claim] = value;
    }
  }

  const visibility = repositoryVisibility(env.GITHUB_EVENT_PATH || "");
  if (visibility) {
    claims.repository_visibility = visibility;
  }
  return claims;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function repositoryVisibility(eventPath: string): string {
  if (!eventPath) {
    return "";
  }
  const repository = readJsonFile(eventPath)?.repository;
  if (!repository || typeof repository !== "object") {
    return "";
  }

  const { visibility, private: isPrivate } = repository as Record<
    string,
    unknown
  >;
  if (typeof visibility === "string" && visibility) {
    return visibility;
  }
  if (typeof isPrivate === "boolean") {
    return isPrivate ? "private" : "public";
  }
  return "";
}
