// GET-only provisioning preflight. Never emit credentials or full API payloads.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { token } from "./supabase-management-auth.mjs";

const result = {
  checkedAt: new Date().toISOString(),
  supabase: {},
  vercel: {},
  limitations: [],
};
try {
  const credential = token();
  async function get(path) {
    const response = await fetch("https://api.supabase.com/v1" + path, {
      method: "GET",
      headers: { Authorization: "Bearer " + credential },
      signal: AbortSignal.timeout(25000),
    });
    return {
      status: response.status,
      data: response.ok ? await response.json() : null,
    };
  }
  const inventory = await get("/projects");
  result.supabase.projects =
    inventory.data?.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
    })) ?? [];
  const paths = [
    "/organizations/cirbnzaxtdbddpsoesit",
    "/organizations/cirbnzaxtdbddpsoesit/entitlements",
  ];
  result.supabase.organizationChecks = [];
  for (const path of paths) {
    const response = await get(path);
    const d = response.data;
    // Organization/entitlement responses are billing metadata, not project keys.
    result.supabase.organizationChecks.push({
      path,
      status: response.status,
      fields: d ? Object.keys(d) : [],
      plan: d?.plan ?? d?.subscription_plan ?? null,
      name: d?.name ?? null,
      entitlements:
        d?.entitlements?.filter((e) =>
          /project|compute|backup|storage.max_file/.test(e.feature?.key ?? ""),
        ) ?? null,
    });
  }
} catch {
  result.limitations.push(
    "Supabase billing preflight unavailable; no credential printed.",
  );
}
try {
  const cli = ".npm-cache/_npx/69f9afb961c37556/node_modules/vercel/dist/vc.js";
  const get = (path) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [cli, "api", path, "-X", "GET", "--scope", "hb-95c1"],
        {
          encoding: "utf8",
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 30000,
        },
      ),
    );
  const team = get("/v2/teams/team_z0KETHp3VJgMrQmIl3xCpk9s");
  result.vercel = {
    teamId: team.id,
    slug: team.slug,
    plan: team.billing?.plan ?? null,
    billingStatus: team.billing?.status ?? null,
    trialEnd: team.billing?.trial?.end ?? null,
    role: team.membership?.role ?? null,
  };
} catch {
  result.limitations.push(
    "Vercel billing preflight unavailable; no credential printed.",
  );
}
const directory = ".local-postgres/managed-staging-verification";
mkdirSync(directory, { recursive: true });
writeFileSync(
  directory + "/billing-preflight.json",
  JSON.stringify(result, null, 2) + "\n",
);
console.log(JSON.stringify(result, null, 2));
