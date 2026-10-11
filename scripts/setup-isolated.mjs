import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
// Deliberately replace, never copy or print, existing production credentials.
let compiler = "";
try {
  compiler =
    readFileSync(".env.local", "utf8")
      .split(/\r?\n/)
      .find((x) => x.startsWith("NEXT_TEST_WASM_DIR=")) ?? "";
} catch {}
const values = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
    "sb_publishable_isolated_local_test_only",
  NEXT_PUBLIC_APP_URL: "http://localhost:3114",
  SUPABASE_SERVICE_ROLE_KEY: "isolated-local-service-not-a-hosted-key",
  AUTH_CONTEXT_SECRET: randomBytes(32).toString("base64url"),
  ADMIN_EMAIL: "admin@example.test",
  GMAIL_USER: "mail@example.test",
  GMAIL_APP_PASSWORD: "isolated-placeholder-no-delivery",
  EMAIL_FROM: "Health Buddy <mail@example.test>",
};
writeFileSync(
  ".env.local",
  Object.entries(values)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n") +
    "\n" +
    compiler +
    "\n",
);
console.log(
  "Local configuration isolated: loopback API, test-only credentials, no production secrets retained.",
);
