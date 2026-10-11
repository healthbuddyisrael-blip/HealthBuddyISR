// Credential acquisition only. No project URLs, API calls or secret logging.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
export function token() {
  let value = process.env.SUPABASE_ACCESS_TOKEN;
  if (!value && existsSync(".local-postgres/supabase-credential.ps1")) {
    value = execFileSync(
      "powershell.exe",
      ["-NoProfile", "-File", ".local-postgres/supabase-credential.ps1"],
      {
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    ).trim();
  }
  if (!value || !/^sbp_[A-Za-z0-9_-]+$/.test(value))
    throw new Error("Secure Supabase management credential unavailable");
  return value;
}
