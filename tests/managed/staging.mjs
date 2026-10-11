// Every remote operation is bound to the provisioned synthetic staging project.
import { readFileSync, writeFileSync } from "node:fs";
import { token } from "../../scripts/supabase-management-auth.mjs";
import { createClient } from "@supabase/supabase-js";
export const directory = ".local-postgres/managed-staging-verification";
export const secretsFile = directory + "/staging-secrets.json";
export const secrets = JSON.parse(readFileSync(secretsFile, "utf8"));
export const reference = secrets.projectRef;
if (
  reference !== "aemholwekauwfaiotjqg" ||
  reference === "jvfevkatchjmajrioxod"
)
  throw new Error(
    "Only the explicitly provisioned staging target is permitted",
  );
export const url = `https://${reference}.supabase.co`;
let credential;
export async function management(path = "", method = "GET", body) {
  credential ??= token();
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${reference}${path}`,
    {
      method,
      headers: {
        Authorization: "Bearer " + credential,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    },
  );
  if (!response.ok) {
    // Never echo provider errors that might include SQL or configuration values.
    let detail = "";
    if (path === "/database/query") {
      const data = await response.json().catch(() => null);
      detail = String(data?.message ?? data?.error ?? "");
      for (const value of Object.values(secrets).filter(
        (v) => typeof v === "string" && v.length > 16,
      ))
        detail = detail.split(value).join("[REDACTED]");
      detail = detail.slice(0, 600);
    }
    throw new Error(
      `Staging Management ${path} returned HTTP ${response.status} ${detail}`,
    );
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
export async function assertIdentity() {
  const project = await management();
  if (
    project.id !== reference ||
    project.name !== "health-buddy-staging" ||
    project.organization_id !== "cirbnzaxtdbddpsoesit"
  )
    throw new Error("Staging metadata does not match allowlist");
}
export async function sql(query) {
  return management("/database/query", "POST", {
    query: query.replace(/^\uFEFF/, ""),
  });
}
export const literal = (v) =>
  v === null || v === undefined
    ? "null"
    : typeof v === "number" || typeof v === "boolean"
      ? String(v)
      : "'" + String(v).replaceAll("'", "''") + "'";
export function persistSecrets() {
  writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });
}
export function client(key = secrets.publishableKey) {
  return createClient(url, key, {
    global: {
      fetch: (input, init = {}) =>
        fetch(input, {
          ...init,
          signal: init.signal ?? AbortSignal.timeout(25000),
        }),
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
export async function login(email) {
  const session = client();
  const result = await session.auth.signInWithPassword({
    email,
    password: secrets.testPassword,
  });
  if (result.error)
    throw new Error("Synthetic Auth login failed: " + result.error.code);
  return session;
}
