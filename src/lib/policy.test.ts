import { strict as assert } from "assert";
import { test } from "node:test";

import { parseWorkflowPolicyCheckResponse } from "./policy";

const cases: Array<{ name: string; body: string; want: boolean }> = [
  {
    name: "flag on",
    body: '{"has_policy":true,"secure_registry_enabled":true}',
    want: true,
  },
  { name: "flag off", body: '{"secure_registry_enabled":false}', want: false },
  {
    name: "older API without the flag",
    body: '{"has_policy":true}',
    want: false,
  },
  {
    name: "not a boolean",
    body: '{"secure_registry_enabled":"true"}',
    want: false,
  },
  { name: "not JSON", body: "oops", want: false },
];

for (const c of cases) {
  test(`secure_registry_enabled: ${c.name}`, () => {
    assert.equal(
      parseWorkflowPolicyCheckResponse(c.body).secureRegistryEnabled,
      c.want,
    );
  });
}
