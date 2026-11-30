import { strict as assert } from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { test } from "node:test";

import { buildDeclaredClaims } from "./claims";

const baseEnv: NodeJS.ProcessEnv = {
  GITHUB_REPOSITORY: "test-org/widgets",
  GITHUB_REPOSITORY_ID: "101",
  GITHUB_REPOSITORY_OWNER: "test-org",
  GITHUB_REPOSITORY_OWNER_ID: "202",
  GITHUB_RUN_ID: "303",
  GITHUB_RUN_ATTEMPT: "1",
  RUNNER_ENVIRONMENT: "self-hosted",
  GITHUB_WORKFLOW_REF:
    "test-org/widgets/.github/workflows/ci.yml@refs/heads/main",
  GITHUB_SHA: "abc123",
  GITHUB_EVENT_NAME: "push",
  GITHUB_REF: "refs/heads/main",
  GITHUB_HEAD_REF: "",
  GITHUB_ACTOR: "octo",
  GITHUB_ACTOR_ID: "404",
};

function eventFile(payload: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-claims-"));
  const file = path.join(dir, "event.json");
  fs.writeFileSync(file, JSON.stringify(payload));
  return file;
}

const cases: Array<{
  name: string;
  payload?: unknown;
  wantVisibility?: string;
}> = [
  {
    name: "visibility from the payload",
    payload: { repository: { visibility: "internal", private: true } },
    wantVisibility: "internal",
  },
  {
    name: "private flag when visibility is missing",
    payload: { repository: { private: false } },
    wantVisibility: "public",
  },
  { name: "no repository in the payload", payload: {} },
  { name: "no event file" },
];

for (const c of cases) {
  test(c.name, () => {
    const env = { ...baseEnv };
    if (c.payload !== undefined) {
      env.GITHUB_EVENT_PATH = eventFile(c.payload);
    }

    const claims = buildDeclaredClaims(env);

    assert.equal(claims.repository, "test-org/widgets");
    assert.equal(claims.repository_owner_id, "202");
    assert.equal(claims.runner_environment, "self-hosted");
    assert.equal(claims.actor_id, "404");
    assert.equal("head_ref" in claims, false, "empty values are left out");
    assert.equal(claims.repository_visibility, c.wantVisibility);
  });
}
