import { getWithRetry, postJsonWithRetry, RetryOptions } from "../common";
import { DeclaredClaims } from "./claims";

export type SessionRequest = {
  claims: DeclaredClaims;
  correlationId: string;
  apiKey?: string;
  runner?: "arc";
};

export type SessionNotice = {
  code?: string;
  message: string;
};

export type SessionBody = {
  token?: string;
  registries?: Record<string, string>;
  config?: Record<string, { lockfile_resolved?: string }>;
  notices?: SessionNotice[];
  code?: string;
  error?: string;
  reason?: string;
};

export type SessionResult = {
  status: number;
  body: SessionBody;
  retryAfter?: string;
};

export type RunSummary = {
  heldCount: number;
  blockedCount: number;
  markdown: string;
};

export async function createSession(
  baseUrl: string,
  request: SessionRequest,
  retry: RetryOptions,
): Promise<SessionResult> {
  const headers: Record<string, string> = {};
  if (request.apiKey) {
    headers.authorization = `vm-api-key ${request.apiKey}`;
  }
  if (request.runner) {
    headers["x-stepsecurity-runner"] = request.runner;
  }

  const { statusCode, body } = await postJsonWithRetry(
    `${baseUrl}/secure-registry/sessions`,
    {
      claims: request.claims,
      correlation_id: request.correlationId,
      config: "",
    },
    { ...retry, headers },
  );
  return { status: statusCode, body: parseObject(body) as SessionBody };
}

export async function fetchRunSummary(
  baseUrl: string,
  token: string,
  retry: RetryOptions,
): Promise<RunSummary | { status: number }> {
  const { statusCode, body } = await getWithRetry(
    `${baseUrl}/secure-registry/sessions/summary`,
    { ...retry, headers: { authorization: `Bearer ${token}` } },
  );
  if (statusCode !== 200) {
    return { status: statusCode };
  }

  const parsed = parseObject(body);
  return {
    heldCount: arrayLength(parsed.held),
    blockedCount: arrayLength(parsed.blocked),
    markdown: typeof parsed.markdown === "string" ? parsed.markdown : "",
  };
}

export async function revokeSession(
  baseUrl: string,
  token: string,
  retry: RetryOptions,
): Promise<{ status: number; code: string }> {
  const { statusCode, body } = await postJsonWithRetry(
    `${baseUrl}/secure-registry/sessions/revoke`,
    undefined,
    { ...retry, headers: { authorization: `Bearer ${token}` } },
  );
  const code = parseObject(body).code;
  return { status: statusCode, code: typeof code === "string" ? code : "" };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseObject(body: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(body) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function arrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}
