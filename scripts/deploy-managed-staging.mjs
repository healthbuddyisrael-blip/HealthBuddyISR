import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
  existsSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { resolve } from "node:path";
import {
  assertIdentity,
  secrets,
  persistSecrets,
  directory,
  reference,
  url,
} from "../tests/managed/staging.mjs";
const cli = resolve(
  ".npm-cache/_npx/69f9afb961c37556/node_modules/vercel/dist/vc.js",
);
const scope = "hb-95c1";
const productionProject = "prj_bklAVENLvlS19AuDlcxoiXQqYNaX";
function run(args, input, cwd) {
  return new Promise((accept, reject) => {
    const child = spawn(process.execPath, [cli, ...args, "--scope", scope], {
      cwd,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "",
      errors = "";
    child.stdout.on("data", (b) => (output += b));
    child.stderr.on("data", (b) => (errors += b));
    child.on("error", () => reject(new Error("Staging CLI launch failed")));
    child.on("close", (code) => {
      if (code === 0) return accept(output);
      for (const value of Object.values(secrets).filter(
        (v) => typeof v === "string" && v.length > 16,
      ))
        errors = errors.split(value).join("[REDACTED]");
      errors = errors
        .replace(
          /(?:sbp_|sb_secret_|sb_publishable_)[A-Za-z0-9_-]+/g,
          "[REDACTED]",
        )
        .replace(/eyJ[A-Za-z0-9_.-]+/g, "[REDACTED]");
      reject(
        new Error(
          "Staging CLI failed with exit " + code + ": " + errors.slice(-1800),
        ),
      );
    });
    child.stdin.end(input ?? "");
  });
}
async function api(path, method = "GET", body) {
  if (path.includes(productionProject))
    throw new Error("Production Vercel target forbidden");
  console.log("Staging Vercel " + method + " " + path.split("?")[0]);
  const input = resolve(directory, "private-vercel-request.json");
  if (body) writeFileSync(input, JSON.stringify(body), { mode: 0o600 });
  try {
    return JSON.parse(
      await run([
        "api",
        path,
        "-X",
        method,
        ...(body
          ? ["--input", input, "--header", "Content-Type: application/json"]
          : []),
      ]),
    );
  } finally {
    if (body) unlinkSync(input);
  }
}
try {
  await assertIdentity();
  if (!secrets.publishableKey || !secrets.serviceKey)
    throw new Error("Staging Supabase preparation must finish first");
  const team = await api("/v2/teams/team_z0KETHp3VJgMrQmIl3xCpk9s");
  if (team.billing?.plan !== "hobby")
    throw new Error("Only confirmed free Hobby deployments are authorized");
  let project;
  if (secrets.vercelProjectId)
    project = await api("/v9/projects/" + secrets.vercelProjectId);
  else {
    const projects = await api("/v9/projects?limit=100");
    project = projects.projects.find((p) => p.name === "health-buddy-staging");
    if (!project)
      project = await api("/v10/projects", "POST", {
        name: "health-buddy-staging",
        framework: "nextjs",
        buildCommand: "npm run build",
        installCommand: "npm ci",
      });
  }
  if (
    project.id === productionProject ||
    project.name !== "health-buddy-staging"
  )
    throw new Error("Vercel staging identity mismatch");
  secrets.vercelProjectId = project.id;
  secrets.appURL = "https://health-buddy-staging.vercel.app";
  persistSecrets();
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secrets.publishableKey,
    SUPABASE_SERVICE_ROLE_KEY: secrets.serviceKey,
    NEXT_PUBLIC_APP_URL: secrets.appURL,
    AUTH_CONTEXT_SECRET: secrets.authContextSecret,
    HEALTHBUDDY_ENVIRONMENT: "staging",
    HEALTHBUDDY_STAGING_PROJECT_REF: reference,
    ADMIN_EMAIL: secrets.users.admin.email,
    GMAIL_USER: "staging-mail@example.test",
    GMAIL_APP_PASSWORD: "synthetic-staging-no-delivery",
    EMAIL_FROM: "staging-mail@example.test",
  };
  for (const [key, value] of Object.entries(env))
    await api("/v10/projects/" + project.id + "/env?upsert=true", "POST", {
      key,
      value,
      type:
        key.startsWith("NEXT_PUBLIC_") || key.startsWith("HEALTHBUDDY_")
          ? "plain"
          : "encrypted",
      target: ["production", "preview"],
    });
  const configured = await api(
    "/v9/projects/" + project.id + "/env?decrypt=true",
  );
  const targets = configured.envs.filter((e) =>
    e.target?.includes("production"),
  );
  for (const [key, value] of Object.entries(env)) {
    const configuredVariable = targets.find((e) => e.key === key);
    if (!configuredVariable)
      throw new Error("Staging variable missing: " + key);
    const actual =
      configuredVariable.type === "plain"
        ? configuredVariable
        : await api(
            "/v9/projects/" + project.id + "/env/" + configuredVariable.id,
          );
    if (actual.value !== value)
      throw new Error("Staging environment attestation failed for " + key);
  }
  writeFileSync(
    directory + "/environment-attestation.json",
    JSON.stringify(
      {
        at: new Date().toISOString(),
        projectId: project.id,
        supabaseRef: reference,
        appURL: secrets.appURL,
        variablesVerified: Object.keys(env),
        secretsEncrypted: targets
          .filter((e) =>
            [
              "SUPABASE_SERVICE_ROLE_KEY",
              "AUTH_CONTEXT_SECRET",
              "GMAIL_APP_PASSWORD",
            ].includes(e.key),
          )
          .every((e) => e.type === "encrypted" || e.type === "sensitive"),
        productionEndpointsDenied: true,
        mail: "Synthetic non-delivering placeholders; no production mail credentials",
      },
      null,
      2,
    ),
  );
  const mode = process.argv[2] ?? "current";
  if (!["current", "rollback"].includes(mode))
    throw new Error("Unknown staging deploy mode");
  const application = resolve(directory, "application-" + mode);
  mkdirSync(application, { recursive: true });
  const source =
    mode === "rollback"
      ? resolve(".local-postgres/healthbuddyisr-deployment-repo")
      : // A clean export of the commit under test (git archive), not the
        // workspace root, which may hold an older working copy.
        resolve(process.env.HEALTHBUDDY_STAGING_SOURCE ?? ".");
  for (const name of [
    "src",
    "public",
    "package.json",
    "package-lock.json",
    "next.config.mts",
    "postcss.config.mjs",
    "tsconfig.json",
    "next-env.d.ts",
    "components.json",
    ".npmrc",
    // Functions run next to the Supabase database (ap-southeast-2).
    "vercel.json",
  ]) {
    if (existsSync(resolve(source, name)))
      cpSync(resolve(source, name), resolve(application, name), {
        recursive: true,
      });
  }
  writeFileSync(
    resolve(application, "staging-preflight.mjs"),
    `const e=process.env;if(e.HEALTHBUDDY_ENVIRONMENT!=='staging'||e.HEALTHBUDDY_STAGING_PROJECT_REF!=='${reference}'||e.NEXT_PUBLIC_SUPABASE_URL!=='${url}'||e.NEXT_PUBLIC_APP_URL!=='${secrets.appURL}'||(e.VERCEL_PROJECT_ID&&e.VERCEL_PROJECT_ID!=='${project.id}')||!e.GMAIL_USER.endsWith('@example.test'))throw Error('Isolated staging configuration mismatch');console.log('PASS staging service isolation');\n`,
  );
  await api("/v9/projects/" + project.id, "PATCH", {
    buildCommand: "node staging-preflight.mjs && npm run build",
  });
  const manifest = [];
  function fingerprint(path, relative) {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const name = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isDirectory()) fingerprint(resolve(path, entry.name), name);
      else
        manifest.push({
          file: name,
          sha256: createHash("sha256")
            .update(readFileSync(resolve(path, entry.name)))
            .digest("hex"),
        });
    }
  }
  fingerprint(resolve(application, "src"), "src");
  for (const name of [
    "package.json",
    "package-lock.json",
    "next.config.mts",
    "postcss.config.mjs",
    "tsconfig.json",
    "staging-preflight.mjs",
  ])
    manifest.push({
      file: name,
      sha256: createHash("sha256")
        .update(readFileSync(resolve(application, name)))
        .digest("hex"),
    });
  manifest.sort((a, b) => a.file.localeCompare(b.file));
  const sourceSHA256 = createHash("sha256")
    .update(JSON.stringify(manifest))
    .digest("hex");
  writeFileSync(
    directory + "/source-" + mode + "-manifest.json",
    JSON.stringify({ sourceSHA256, files: manifest }, null, 2),
  );
  writeFileSync(
    resolve(application, ".vercelignore"),
    ".env*\n.vercel/\n.next/\nnode_modules/\n*.tsbuildinfo\n",
  );
  mkdirSync(resolve(application, ".vercel"), { recursive: true });
  writeFileSync(
    resolve(application, ".vercel/project.json"),
    JSON.stringify({
      projectId: project.id,
      orgId: team.id,
      projectName: project.name,
    }),
  );
  console.log(
    "Deploying " + mode + " source to isolated Hobby project " + project.name,
  );
  const output = await run(
    ["deploy", "--prod", "--yes"],
    undefined,
    application,
  );
  const deploymentURL = output
    .trim()
    .split(/\s+/)
    .find((x) => /^https:\/\/health-buddy-staging-.*\.vercel\.app$/.test(x));
  const latest = await api(
    "/v6/deployments?projectId=" + project.id + "&limit=1",
  );
  const deployment = latest.deployments[0];
  const evidence = {
    checkedAt: new Date().toISOString(),
    mode,
    projectId: project.id,
    projectName: project.name,
    plan: team.billing.plan,
    supabaseRef: reference,
    appURL: secrets.appURL,
    deploymentId: deployment.uid,
    state: deployment.state,
    deploymentURL: deploymentURL ?? "https://" + deployment.url,
    productionModified: false,
    sourceSHA256,
  };
  writeFileSync(
    directory + "/deployment-" + mode + ".json",
    JSON.stringify(evidence, null, 2) + "\n",
  );
  console.log(JSON.stringify(evidence, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
