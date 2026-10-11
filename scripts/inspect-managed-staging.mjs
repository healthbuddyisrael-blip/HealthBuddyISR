// Read-only discovery. This script never sends POST/PATCH/DELETE and never
// prints API credentials, environment values, participant data or database URLs.
import { mkdirSync, writeFileSync } from "node:fs";
import { token } from "./supabase-management-auth.mjs";

const productionRef = "jvfevkatchjmajrioxod";
const result = {
  checkedAt: new Date().toISOString(),
  productionRef,
  managementAccess: false,
  projects: [],
  organizations: [],
  productionBranches: [],
  limitations: [],
};
let credential;
try {
  credential = token();
} catch {
  result.limitations.push(
    "Supabase Management API credential is unavailable to this process.",
  );
}
async function get(path) {
  const response = await fetch("https://api.supabase.com/v1" + path, {
    method: "GET",
    headers: { Authorization: "Bearer " + credential },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) return { status: response.status, data: null };
  return { status: response.status, data: await response.json() };
}
if (credential) {
  try {
    const projects = await get("/projects");
    if (projects.status === 200 && Array.isArray(projects.data)) {
      result.managementAccess = true;
      result.projects = projects.data.map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status,
        region: p.region,
        organizationId: p.organization_id,
        isKnownProduction: p.id === productionRef,
      }));
    } else
      result.limitations.push(
        "Project inventory returned HTTP " + projects.status,
      );
    // Branch inventory is metadata only; no query against production data.
    const inventory = await Promise.allSettled([
      get("/organizations"),
      result.projects.some((p) => p.isKnownProduction)
        ? get("/projects/" + productionRef + "/branches")
        : Promise.resolve({ status: 404, data: null }),
    ]);
    const organizations = inventory[0],
      branches = inventory[1];
    if (
      organizations.status === "fulfilled" &&
      Array.isArray(organizations.value.data)
    )
      result.organizations = organizations.value.data.map((o) => ({
        id: o.id,
        name: o.name,
      }));
    else result.limitations.push("Organization inventory unavailable.");
    if (branches.status === "fulfilled" && Array.isArray(branches.value.data))
      result.productionBranches = branches.value.data.map((b) => ({
        id: b.id,
        name: b.name,
        projectRef: b.project_ref,
        parentProjectRef: b.parent_project_ref,
        isDefault: b.is_default,
        persistent: b.persistent,
        status: b.status,
      }));
    else
      result.limitations.push(
        "Branch inventory unavailable" +
          (branches.status === "fulfilled"
            ? " (HTTP " + branches.value.status + ")."
            : "."),
      );
  } catch {
    result.limitations.push(
      "Management discovery could not finish: network/access unavailable; no credentials printed.",
    );
  }
}
const directory = ".local-postgres/managed-staging-verification";
mkdirSync(directory, { recursive: true });
writeFileSync(
  directory + "/environment-inventory.json",
  JSON.stringify(result, null, 2) + "\n",
);
console.log(JSON.stringify(result, null, 2));
if (!result.managementAccess) process.exitCode = 1;
