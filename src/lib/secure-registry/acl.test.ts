import { strict as assert } from "assert";
import { test } from "node:test";

import { icaclsArgs, restrictToCurrentUser } from "./acl";

test("does nothing outside Windows", () => {
  const calls: string[] = [];
  restrictToCurrentUser("/tmp/x", "linux", (file) => {
    calls.push(file);
    return "";
  });
  assert.deepEqual(calls, []);
});

test("removes inheritance and grants the current user, SYSTEM and Administrators", () => {
  const calls: Array<[string, string[]]> = [];
  restrictToCurrentUser("C:\\t\\f.npmrc", "win32", (file, args) => {
    calls.push([file, args]);
    return file === "whoami"
      ? '"nt authority\\network service","S-1-5-20"\r\n'
      : "";
  });
  assert.deepEqual(calls[1], [
    "icacls",
    icaclsArgs("C:\\t\\f.npmrc", "S-1-5-20"),
  ]);
  assert.deepEqual(icaclsArgs("f", "S-1-5-20"), [
    "f",
    "/inheritance:r",
    "/grant:r",
    "*S-1-5-20:(F)",
    "*S-1-5-18:(F)",
    "*S-1-5-32-544:(F)",
  ]);
});

test("fails when the current user cannot be resolved", () => {
  assert.throws(() => restrictToCurrentUser("f", "win32", () => "not a sid"));
});
