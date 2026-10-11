// Explicitly authorized free staging ONLY. No production or billing mutations.
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { token } from "./supabase-management-auth.mjs";

const directory = ".local-postgres/managed-staging-verification";
const secretFile = directory + "/staging-secrets.json";
const organization = "cirbnzaxtdbddpsoesit";
const production = "jvfevkatchjmajrioxod";
const credential = token();
async function request(path, method = "GET", body) {
  if (path.includes(production)) throw new Error("Production target forbidden");
  const response = await fetch("https://api.supabase.com/v1" + path, {
    method,
    headers: {
      Authorization: "Bearer " + credential,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok)
    throw new Error("Staging provisioning returned HTTP " + response.status);
  return response.json();
}
try {
  const org = await request("/organizations/" + organization);
  if (org.plan !== "free")
    throw new Error("Paid or unknown organization plan: provisioning stopped");
  const projects = await request("/projects");
  const existing = projects.find(
    (p) =>
      p.name === "health-buddy-staging" && p.organization_id === organization,
  );
  if (existing) {
    if (!existsSync(secretFile))
      throw new Error(
        "Existing staging found; secure configuration must be recovered before continuing",
      );
    const saved = JSON.parse(readFileSync(secretFile, "utf8"));
    if (saved.projectRef !== existing.id || existing.id === production)
      throw new Error("Staging identity mismatch");
    console.log(
      JSON.stringify({
        created: false,
        projectRef: existing.id,
        name: existing.name,
        status: existing.status,
      }),
    );
  } else {
    if (projects.length >= 2)
      throw new Error(
        "Free project allowance cannot be confirmed: provisioning stopped",
      );
    mkdirSync(directory, { recursive: true });
    const secrets = {
      databasePassword: randomBytes(36).toString("base64url"),
      authContextSecret: randomBytes(32).toString("base64url"),
    };
    // Persist privately before sending, so credentials survive an interrupted request.
    writeFileSync(secretFile, JSON.stringify(secrets), {
      mode: 0o600,
      flag: "wx",
    });
    const project = await request("/projects", "POST", {
      organization_slug: organization,
      name: "health-buddy-staging",
      db_pass: secrets.databasePassword,
      region: "ap-southeast-2",
    });
    if (!project.id || project.id === production)
      throw new Error("Unexpected staging project identity");
    secrets.projectRef = project.id;
    writeFileSync(secretFile, JSON.stringify(secrets), { mode: 0o600 });
    const evidence = {
      checkedAt: new Date().toISOString(),
      created: true,
      projectRef: project.id,
      name: project.name,
      status: project.status,
      region: project.region,
      organization,
      plan: org.plan,
      productionModified: false,
    };
    writeFileSync(
      directory + "/provisioning.json",
      JSON.stringify(evidence, null, 2) + "\n",
    );
    console.log(JSON.stringify(evidence, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
