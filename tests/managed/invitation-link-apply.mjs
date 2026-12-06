// Applies 20261206000100 to the synthetic STAGING project only (the helper
// refuses any other reference) and proves stored data is unchanged.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { assertIdentity, directory, sql } from "./staging.mjs";

const file = "20261206000100_invitation_link_copy.sql";
await assertIdentity();
const tables = [
  "profiles",
  "coach_trainees",
  "daily_steps",
  "step_targets",
  "activity_baselines",
  "pilot_participants",
  "alert_resolutions",
];
// Invitations are fingerprinted by their pre-existing columns: the migration
// adds link_nonce (null for every existing row), which must change nothing else.
const invitationColumns =
  "id,email,role,token_hash,coach_id,invited_by,created_at,expires_at,accepted_at,revoked_at,initial_target_steps";
const fingerprint = async () =>
  (
    await sql(
      `select jsonb_object_agg(t, f) as f from (${[
        ...tables.map(
          (t) =>
            `select '${t}' as t, (select count(*)::text||':'||coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from public.${t} x) as f`,
        ),
        `select 'invitations' as t, (select count(*)::text||':'||coalesce(md5(string_agg(x::text,'|' order by x::text)),'') from (select ${invitationColumns} from public.invitations) x) as f`,
      ].join(" union all ")}) s`,
    )
  )[0].f;
const versions = async () =>
  (
    await sql(
      "select version from supabase_migrations.schema_migrations order by version",
    )
  ).map((r) => r.version);

const before = await fingerprint();
const startVersions = await versions();
const version = file.split("_")[0];
const results = { at: new Date().toISOString(), file, startVersions };
if (startVersions.includes(version)) results.skipped = "already applied";
else {
  assert.equal(startVersions.at(-1) < version, true, "Unexpected order");
  const contents = readFileSync("supabase/migrations/" + file, "utf8");
  results.sha256 = createHash("sha256").update(contents).digest("hex");
  await sql(
    contents.replace(
      /commit;\s*$/i,
      `insert into supabase_migrations.schema_migrations(version,name) values('${version}','${file.slice(15, -4)}'); commit;`,
    ),
  );
  await sql("notify pgrst, 'reload schema'");
  console.log("APPLIED staging " + file + " sha256=" + results.sha256);
}
assert.deepEqual(await fingerprint(), before, "Stored data changed");
const [shape] = await sql(`select
  (select count(*)::int from public.invitations where link_nonce is not null) as with_nonce,
  to_regprocedure('public.invitation_link_nonce(uuid)') is not null as lookup,
  to_regprocedure('public.reissue_expired_invitation(uuid,text,text)') is not null as reissue,
  has_column_privilege('authenticated','public.invitations','link_nonce','select') as exposed`);
assert.equal(shape.lookup, true);
assert.equal(shape.reissue, true);
assert.equal(shape.exposed, false, "link_nonce must not be selectable");
results.endVersions = await versions();
assert.equal(results.endVersions.at(-1), version);
results.dataFingerprintUnchanged = true;
results.existingInvitationsWithNonce = shape.with_nonce;
writeFileSync(
  directory + "/invitation-link-apply.json",
  JSON.stringify(results, null, 2),
);
console.log(
  "PASS staging migration applied; data unchanged; versions",
  results.endVersions.length,
);
