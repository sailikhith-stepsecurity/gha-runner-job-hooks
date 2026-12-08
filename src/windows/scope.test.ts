import { strict as assert } from "assert";
import { test } from "node:test";

import { prejobPolicySignal } from "./scope";

function decode(signal: string): string {
  const prefix = "step_policy_prejob_";
  assert.ok(signal.startsWith(prefix));
  return Buffer.from(signal.slice(prefix.length), "base64").toString("utf8");
}

test("carries the owner the policy check used", () => {
  const cases = [
    { owner: "acme", want: "acme/app/.github/workflows/ci.yml/42|c-1" },
    {
      owner: "cust::ghes.example.com::acme",
      want: "cust::ghes.example.com::acme/app/.github/workflows/ci.yml/42|c-1",
    },
  ];
  for (const { owner, want } of cases) {
    const payload = decode(
      prejobPolicySignal(owner, "app", ".github/workflows/ci.yml", "42", "c-1"),
    );
    assert.equal(payload, want);
    // The agent takes the owner as everything before the first slash.
    assert.equal(payload.slice(0, payload.indexOf("/")), owner);
  }
});
