import { strict as assert } from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as http from "http";
import { AddressInfo } from "net";
import * as os from "os";
import * as path from "path";
import { after, before, beforeEach, describe, test } from "node:test";

import { cleanupSecureRegistry } from "./cleanup";
import { setupSecureRegistry } from "./setup";
import { NPMRC_NAME } from "./state";

type Recorded = {
  method: string;
  url: string;
  authorization: string;
  runner: string;
  body: Record<string, unknown>;
};

let sessionReply: { status: number; body: unknown } = { status: 201, body: {} };
let requests: Recorded[] = [];
let server: http.Server;
let baseUrl = "";

before(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      requests.push({
        method: req.method || "",
        url: req.url || "",
        authorization: String(req.headers.authorization || ""),
        runner: String(req.headers["x-stepsecurity-runner"] || ""),
        body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
      });
      const reply = (status: number, body?: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(body === undefined ? "" : JSON.stringify(body));
      };
      switch (`${req.method} ${req.url}`) {
        case "POST /v1/secure-registry/sessions":
          return reply(sessionReply.status, sessionReply.body);
        case "GET /v1/secure-registry/sessions/summary":
          return reply(200, {
            held: [{ name: "left-pad" }],
            blocked: [],
            markdown: "### Secure registry\n",
          });
        case "POST /v1/secure-registry/sessions/revoke":
          return reply(204);
        default:
          return reply(404, { code: "not_found" });
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

after(() => {
  server.close();
});

beforeEach(() => {
  requests = [];
  sessionReply = {
    status: 201,
    body: {
      token: "run-token-123",
      registries: { npm: "https://sr.example.com/npm/", pypi: "https://x/" },
      config: { npm: { lockfile_resolved: "omit" } },
    },
  };
});

function jobEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sr-setup-"));
  const runnerTemp = path.join(root, "_temp");
  const home = path.join(root, "home");
  fs.mkdirSync(runnerTemp);
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, ".npmrc"), "fund=false");
  fs.writeFileSync(path.join(runnerTemp, "set_env"), "EXISTING=1");
  fs.writeFileSync(path.join(runnerTemp, "summary.md"), "");
  return {
    RUNNER_TEMP: runnerTemp,
    GITHUB_ENV: path.join(runnerTemp, "set_env"),
    GITHUB_STEP_SUMMARY: path.join(runnerTemp, "summary.md"),
    HOME: home,
    npm_config_globalconfig: path.join(root, "no-global-npmrc"),
    GITHUB_REPOSITORY: "test-org/widgets",
    GITHUB_REPOSITORY_OWNER: "test-org",
    GITHUB_RUN_ID: "303",
    ...extra,
  };
}

describe("setupSecureRegistry", () => {
  test("does nothing when the policy leaves it off", async () => {
    const got = await setupSecureRegistry({
      enabled: false,
      correlationId: "c-1",
      env: jobEnv(),
      apiBaseUrl: baseUrl,
    });
    assert.equal(got.status, "off");
    assert.equal(requests.length, 0);
  });

  test("writes the job npmrc and exports it", async () => {
    const env = jobEnv();
    const got = await setupSecureRegistry({
      enabled: true,
      correlationId: "0b6f2c9e-4a1d-4d3c-9f57-2f7a8c1e5d40",
      apiKey: "tenant-key",
      env,
      apiBaseUrl: baseUrl,
    });

    assert.equal(got.status, "configured");
    const npmrc = path.join(env.RUNNER_TEMP!, NPMRC_NAME);
    assert.equal(
      fs.readFileSync(npmrc, "utf8"),
      "fund=false\n" +
        "registry=https://sr.example.com/npm/\n" +
        "//sr.example.com/npm/:_authToken=run-token-123\n" +
        "omit-lockfile-registry-resolved=true\n",
    );
    assert.equal(fs.statSync(npmrc).mode & 0o777, 0o600);
    assert.equal(
      fs.readFileSync(env.GITHUB_ENV!, "utf8"),
      `EXISTING=1\nNPM_CONFIG_USERCONFIG=${npmrc}\n`,
    );

    assert.equal(requests.length, 1);
    const [req] = requests;
    assert.equal(req.authorization, "vm-api-key tenant-key");
    assert.equal(req.runner, "", "VM sessions carry no runner header");
    assert.equal(
      req.body.correlation_id,
      "0b6f2c9e-4a1d-4d3c-9f57-2f7a8c1e5d40",
    );
    assert.equal(req.body.config, "");
    assert.deepEqual(req.body.claims, {
      repository: "test-org/widgets",
      repository_owner: "test-org",
      run_id: "303",
    });
  });

  test("sends no Authorization header without an API key", async () => {
    await setupSecureRegistry({
      enabled: true,
      correlationId: "arc-runner-abcde",
      env: jobEnv(),
      apiBaseUrl: baseUrl,
    });
    assert.equal(requests[0].authorization, "");
  });

  test("marks ARC sessions with the runner header", async () => {
    await setupSecureRegistry({
      enabled: true,
      correlationId: "arc-scaleset-runner-abcde",
      runner: "arc",
      env: jobEnv(),
      apiBaseUrl: baseUrl,
    });
    assert.equal(requests[0].runner, "arc");
    assert.equal(requests[0].body.correlation_id, "arc-scaleset-runner-abcde");
  });

  const skipped: Array<{ name: string; extra: NodeJS.ProcessEnv }> = [
    {
      name: "skips when npm already points at another registry",
      extra: { NPM_CONFIG_REGISTRY: "https://npm.example.com/" },
    },
    { name: "skips without GITHUB_ENV", extra: { GITHUB_ENV: "" } },
  ];
  for (const c of skipped) {
    test(c.name, async () => {
      const got = await setupSecureRegistry({
        enabled: true,
        correlationId: "c-1",
        env: jobEnv(c.extra),
        apiBaseUrl: baseUrl,
      });
      assert.equal(got.status, "skipped");
      assert.equal(requests.length, 0);
    });
  }

  const refused: Array<{
    name: string;
    reply: { status: number; body: unknown };
    want: string;
  }> = [
    {
      name: "refused session",
      reply: { status: 403, body: { code: "api_key_invalid", error: "no" } },
      want: "failed",
    },
    {
      name: "server error",
      reply: { status: 503, body: { code: "unavailable" } },
      want: "failed",
    },
    {
      name: "every ecosystem off",
      reply: { status: 200, body: { registries: {} } },
      want: "no-npm",
    },
    {
      name: "npm off, other ecosystems on",
      reply: {
        status: 201,
        body: { token: "t", registries: { pypi: "https://x/" } },
      },
      want: "no-npm",
    },
    {
      name: "non-https registry",
      reply: {
        status: 201,
        body: { token: "t", registries: { npm: "http://sr.example.com/" } },
      },
      want: "failed",
    },
  ];
  for (const c of refused) {
    test(`${c.name} leaves npm alone`, async () => {
      sessionReply = c.reply;
      const env = jobEnv();
      const got = await setupSecureRegistry({
        enabled: true,
        correlationId: "c-1",
        env,
        apiBaseUrl: baseUrl,
      });
      assert.equal(got.status, c.want);
      assert.equal(
        fs.existsSync(path.join(env.RUNNER_TEMP!, NPMRC_NAME)),
        false,
      );
      assert.equal(fs.readFileSync(env.GITHUB_ENV!, "utf8"), "EXISTING=1");
    });
  }

  test("replaces a symlink planted at the npmrc path", async () => {
    const env = jobEnv();
    const target = path.join(env.HOME!, "victim");
    fs.writeFileSync(target, "untouched");
    fs.symlinkSync(target, path.join(env.RUNNER_TEMP!, NPMRC_NAME));

    const got = await setupSecureRegistry({
      enabled: true,
      correlationId: "c-1",
      env,
      apiBaseUrl: baseUrl,
    });

    assert.equal(got.status, "configured");
    assert.equal(fs.readFileSync(target, "utf8"), "untouched");
    assert.equal(
      fs.lstatSync(path.join(env.RUNNER_TEMP!, NPMRC_NAME)).isSymbolicLink(),
      false,
    );
  });
});

describe("cleanupSecureRegistry", () => {
  test("removes the npmrc, adds the summary and revokes the token", async () => {
    const env = jobEnv();
    await setupSecureRegistry({
      enabled: true,
      correlationId: "c-1",
      env,
      apiBaseUrl: baseUrl,
    });
    requests = [];

    const previous = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_STEP_SUMMARY = env.GITHUB_STEP_SUMMARY;
    try {
      await cleanupSecureRegistry({ env, apiBaseUrl: baseUrl });
    } finally {
      process.env.GITHUB_STEP_SUMMARY = previous;
    }

    assert.equal(fs.existsSync(path.join(env.RUNNER_TEMP!, NPMRC_NAME)), false);
    assert.equal(
      fs.readFileSync(env.GITHUB_STEP_SUMMARY!, "utf8"),
      "### Secure registry\n",
    );
    assert.deepEqual(
      requests.map((r) => `${r.method} ${r.url} ${r.authorization}`),
      [
        "GET /v1/secure-registry/sessions/summary Bearer run-token-123",
        "POST /v1/secure-registry/sessions/revoke Bearer run-token-123",
      ],
    );
    assert.deepEqual(fs.readdirSync(env.RUNNER_TEMP!).sort(), [
      "set_env",
      "summary.md",
    ]);
  });

  test("starts the section on a new block after earlier summary content", async () => {
    const env = jobEnv();
    fs.writeFileSync(
      env.GITHUB_STEP_SUMMARY!,
      "- [Insights](https://example.com)",
    );
    await setupSecureRegistry({
      enabled: true,
      correlationId: "c-1",
      env,
      apiBaseUrl: baseUrl,
    });

    const previous = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_STEP_SUMMARY = env.GITHUB_STEP_SUMMARY;
    try {
      await cleanupSecureRegistry({ env, apiBaseUrl: baseUrl });
    } finally {
      process.env.GITHUB_STEP_SUMMARY = previous;
    }

    assert.equal(
      fs.readFileSync(env.GITHUB_STEP_SUMMARY!, "utf8"),
      "- [Insights](https://example.com)\n\n### Secure registry\n",
    );
  });

  test("ignores a state file that is a symlink", async () => {
    const env = jobEnv();
    const fake = path.join(env.HOME!, "fake-state.json");
    fs.writeFileSync(fake, JSON.stringify({ token: "stolen" }));
    fs.symlinkSync(
      fake,
      path.join(env.RUNNER_TEMP!, ".stepsecurity-sr-state.json"),
    );

    await cleanupSecureRegistry({ env, apiBaseUrl: baseUrl });

    assert.equal(requests.length, 0);
  });

  test("ignores a state file that is a FIFO", async () => {
    const env = jobEnv();
    execFileSync("mkfifo", [
      path.join(env.RUNNER_TEMP!, ".stepsecurity-sr-state.json"),
    ]);

    await cleanupSecureRegistry({ env, apiBaseUrl: baseUrl });

    assert.equal(requests.length, 0);
  });

  test("keeps going when the npmrc path is a directory", async () => {
    const env = jobEnv();
    await setupSecureRegistry({
      enabled: true,
      correlationId: "c-1",
      env,
      apiBaseUrl: baseUrl,
    });
    const npmrc = path.join(env.RUNNER_TEMP!, NPMRC_NAME);
    fs.rmSync(npmrc);
    fs.mkdirSync(path.join(npmrc, "nested"), { recursive: true });
    requests = [];

    await cleanupSecureRegistry({ env, apiBaseUrl: baseUrl });

    assert.ok(
      requests.some((r) => r.url.endsWith("/sessions/revoke")),
      "the token is still revoked",
    );
  });

  test("does nothing after a job without secure-registry", async () => {
    await cleanupSecureRegistry({ env: jobEnv(), apiBaseUrl: baseUrl });
    assert.equal(requests.length, 0);
  });
});
