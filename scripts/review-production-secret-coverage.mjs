// Read existing production environment privately; emit checks and paths only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { validateServerEnv } from "../src/lib/env/schema.ts";
const cli = ".npm-cache/_npx/69f9afb961c37556/node_modules/vercel/dist/vc.js";
const project = "prj_bklAVENLvlS19AuDlcxoiXQqYNaX";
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
const result = {
  at: new Date().toISOString(),
  readOnly: true,
  productionModified: false,
  status: "UNKNOWN",
  limitations: [],
};
let step = "list";
try {
  const entries = get("/v9/projects/" + project + "/env").envs.filter((e) =>
    e.target?.includes("production"),
  );
  const keys = [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "NEXT_PUBLIC_APP_URL",
    "ADMIN_EMAIL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "AUTH_CONTEXT_SECRET",
    "GMAIL_USER",
    "GMAIL_APP_PASSWORD",
    "EMAIL_FROM",
    "HEALTHBUDDY_ENVIRONMENT",
    "HEALTHBUDDY_STAGING_PROJECT_REF",
    "NEXT_TEST_WASM_DIR",
  ];
  const values = { VERCEL_ENV: "production" };
  for (const key of keys) {
    step = "read " + key;
    const e = entries.find((e) => e.key === key);
    if (e) values[key] = get("/v9/projects/" + project + "/env/" + e.id).value;
  }
  const unreadable = keys
    .slice(0, 9)
    .filter((key) => typeof values[key] !== "string");
  result.unreadableConfiguredFields = unreadable.filter((key) =>
    entries.some((e) => e.key === key),
  );
  if (unreadable.length) {
    result.productionConfigurationAcceptedByCandidate = null;
    result.secretValuesCompared = 0;
    result.limitations.push(
      "Mandatory values are configured as sensitive and are not returned by GET. Full configuration validation and comparison against actual production secrets are UNKNOWN; this does not imply missing or invalid production configuration.",
    );
    writeFileSync(
      ".local-postgres/production-prerequisites/secret-coverage.json",
      JSON.stringify(result, null, 2),
    );
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
  }
  step = "schema validation";
  try {
    validateServerEnv(values);
  } catch (error) {
    // validateServerEnv emits field names and validation reasons only.
    result.productionConfigurationAcceptedByCandidate = false;
    result.configurationIssues = error.message;
  }
  if (result.productionConfigurationAcceptedByCandidate !== false)
    result.productionConfigurationAcceptedByCandidate = true;
  const secrets = [
    "SUPABASE_SERVICE_ROLE_KEY",
    "AUTH_CONTEXT_SECRET",
    "GMAIL_APP_PASSWORD",
  ]
    .flatMap((key) =>
      key === "GMAIL_APP_PASSWORD"
        ? [values[key], values[key]?.replace(/\s/g, "")]
        : [values[key]],
    )
    .filter((v) => typeof v === "string" && v.length >= 8);
  result.secretValuesCompared = secrets.length;
  const files = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const file = dir + "/" + e.name;
      if (e.isDirectory()) walk(file);
      else files.push(file);
    }
  };
  for (const dir of ["src", "scripts", "tests", "docs", "supabase/migrations"])
    walk(dir);
  for (const file of [
    "README.md",
    ".env.example",
    "package.json",
    "package-lock.json",
    "next.config.mts",
    ".npmrc",
    "components.json",
  ])
    if (existsSync(file)) files.push(file);
  const findings = files.filter((f) => {
    const text = readFileSync(f, "utf8");
    return secrets.some((s) => text.includes(s));
  });
  result.status = findings.length ? "FAIL" : "PASS";
  result.filesComparedAgainstActualProductionSecrets = files.length;
  result.findings = findings;
  result.limitations = [
    "No Git history for the unversioned candidate; future production build must receive its own credential scan.",
    "This comparison covers existing service/context/mail secrets; no database password or OAuth-provider secret was acquired.",
  ];
} catch {
  result.status = "UNKNOWN";
  result.limitations.push(
    "Private comparison could not complete at " +
      step +
      "; provider error suppressed to protect credentials.",
  );
}
writeFileSync(
  ".local-postgres/production-prerequisites/secret-coverage.json",
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result, null, 2));
