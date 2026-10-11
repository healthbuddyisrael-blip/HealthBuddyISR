// Read-only linked Vercel preview discovery. Only variable names, targets and
// public URL hostnames are emitted; no keys, decrypted secrets or tokens.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";

const cli = ".npm-cache/_npx/69f9afb961c37556/node_modules/vercel/dist/vc.js";
const result = {
  checkedAt: new Date().toISOString(),
  access: false,
  previewVariables: [],
  publicEndpoints: [],
  limitations: [],
};
function get(path) {
  const output = execFileSync(
    process.execPath,
    [cli, "api", path, "-X", "GET", "--scope", "hb-95c1"],
    {
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 25000,
    },
  );
  return JSON.parse(output);
}
try {
  if (!existsSync(cli)) throw new Error("CLI unavailable");
  const project = JSON.parse(readFileSync(".vercel/project.json", "utf8"));
  const environments = get(
    "/v9/projects/" + project.projectId + "/env?decrypt=false",
  );
  result.access = true;
  const preview = (environments.envs ?? []).filter((e) =>
    e.target?.includes("preview"),
  );
  result.previewVariables = preview.map((e) => ({
    key: e.key,
    branch: e.gitBranch ?? null,
    type: e.type,
  }));
  for (const env of preview.filter((e) =>
    ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_APP_URL"].includes(e.key),
  )) {
    try {
      const detail = get(
        "/v9/projects/" + project.projectId + "/env/" + env.id,
      );
      const host = new URL(detail.value).hostname;
      result.publicEndpoints.push({
        key: env.key,
        branch: env.gitBranch ?? null,
        hostname: host,
        knownProduction:
          host === "jvfevkatchjmajrioxod.supabase.co" ||
          host === "health-buddy-israel.vercel.app",
      });
    } catch {
      result.limitations.push("A preview public URL could not be inspected.");
    }
  }
} catch {
  result.limitations.push(
    "Vercel preview metadata unavailable to this process; no credentials printed.",
  );
}
const directory = ".local-postgres/managed-staging-verification";
mkdirSync(directory, { recursive: true });
writeFileSync(
  directory + "/preview-inventory.json",
  JSON.stringify(result, null, 2) + "\n",
);
console.log(JSON.stringify(result, null, 2));
if (!result.access) process.exitCode = 1;
