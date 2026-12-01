import * as childProcess from "child_process";

// Windows only: limit a file to the current user, SYSTEM and Administrators.
export function restrictToCurrentUser(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
  run: (file: string, args: string[]) => string = runQuiet,
): void {
  if (platform !== "win32") {
    return;
  }
  const sid = currentUserSid(run);
  run("icacls", icaclsArgs(filePath, sid));
}

export function icaclsArgs(filePath: string, sid: string): string[] {
  return [
    filePath,
    "/inheritance:r",
    "/grant:r",
    `*${sid}:(F)`,
    "*S-1-5-18:(F)",
    "*S-1-5-32-544:(F)",
  ];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function currentUserSid(run: (file: string, args: string[]) => string): string {
  const out = run("whoami", ["/user", "/fo", "csv", "/nh"]);
  const sid = out.trim().split(",").pop()?.replace(/"/g, "").trim() || "";
  if (!/^S-1-[0-9-]+$/.test(sid)) {
    throw new Error("could not resolve the current user");
  }
  return sid;
}

function runQuiet(file: string, args: string[]): string {
  return childProcess.execFileSync(file, args, {
    encoding: "utf8",
    timeout: 10000,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}
