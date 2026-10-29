// LOCAL TEST HARNESS. Auth and Storage HTTP behavior is simulated; all data
// queries and Storage metadata authorization execute real PostgreSQL RLS.
// This is deliberately not an application module or a replacement for Supabase.
import { createServer } from "node:http";
import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { asUser, literal, sql, assertLocalDatabase } from "./database.mjs";

// `logins` (preview only): extra {email: realEmail} shortcuts and `password`.
export async function startGateway(database, directory, logins = null) {
  assertLocalDatabase(database);
  const secret = randomBytes(32),
    files = resolve(directory, "objects");
  mkdirSync(files, { recursive: true });
  const password = "Isolated-test-password-123!";
  const users = JSON.parse(
    sql(
      database,
      "select jsonb_agg(jsonb_build_object('id',id,'email',email,'email_confirmed_at',email_confirmed_at,'aud','authenticated','role','authenticated','app_metadata',jsonb_build_object('provider','email'),'user_metadata','{}'::jsonb,'identities','[]'::jsonb,'created_at',now())) from auth.users where email like 'isolated-%@example.test'",
    ),
  );
  const signature = (text) =>
    createHmac("sha256", secret).update(text).digest("base64url");
  const equal = (a, b) =>
    a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  const tokens = (user) => {
    const now = Math.floor(Date.now() / 1000),
      body = Buffer.from(
        JSON.stringify({
          sub: user.id,
          email: user.email,
          role: "authenticated",
          aud: "authenticated",
          iss: "http://127.0.0.1:54321/auth/v1",
          iat: now,
          exp: now + 3600,
          session_id: "11111111-1111-4111-8111-111111111111",
        }),
      ).toString("base64url");
    const unsigned =
      Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
        "base64url",
      ) +
      "." +
      body;
    return {
      access_token: unsigned + "." + signature(unsigned),
      token_type: "bearer",
      expires_in: 3600,
      expires_at: now + 3600,
      refresh_token: user.id + "." + signature(user.id),
      user,
    };
  };
  const identify = (request) => {
    const token = request.headers.authorization?.replace(/^Bearer /i, "");
    if (!token) return null;
    try {
      const [a, b, c] = token.split(".");
      if (!equal(signature(a + "." + b), c)) return null;
      const claims = JSON.parse(Buffer.from(b, "base64url"));
      return claims.exp > Date.now() / 1000
        ? (users.find((u) => u.id === claims.sub) ?? null)
        : null;
    } catch {
      return null;
    }
  };
  // Service-role calls (account deletion cleanup) carry the local .env key.
  const serviceKey = readFileSync(".env.local", "utf8").match(
    /^SUPABASE_SERVICE_ROLE_KEY=(.+)$/m,
  )?.[1];
  const service = (request) =>
    !!serviceKey &&
    request.headers.authorization === "Bearer " + serviceKey.trim();
  const identifier = (s) => {
    if (!/^[a-z_][a-z_0-9]*$/i.test(s)) throw new Error("Invalid identifier");
    return '"' + s + '"';
  };
  const tables = new Set([
    "profiles",
    "coach_trainees",
    "pilot_participants",
    "pilot_weekly_reports",
    "pilot_weekly_figures",
    "daily_steps",
    "daily_report_revisions",
    "daily_evidence_reviews",
    "step_targets",
    "weekly_activity",
    "weekly_coaching_checkins",
    "activity_baselines",
    "weekly_report_finalizations",
    "weekly_report_finalization_events",
    "reporting_week_conversations",
    "alert_resolutions",
  ]);
  const functions = new Set([
    "reporting_capabilities",
    "set_daily_evidence",
    "save_weekly_conversation",
    "finalize_weekly_report",
    "resolve_alerts",
    "set_day_checked",
    "delete_person",
    "get_weekly_report_statuses",
    "get_weekly_alerts",
    "get_weekly_coaching_overview",
    "get_pilot_activity_summary",
    "get_trainee_daily_overview",
    "get_pilot_week_overview",
    "get_admin_week_analytics",
    "get_admin_coach_week_detail",
    "get_admin_trainee_week_analytics",
    "create_activity_baseline",
    "set_today_step_target",
    "save_daily_report",
    "review_daily_evidence",
    "get_weekly_call_history",
    "save_weekly_coaching_checkin",
    "save_pilot_weekly_report",
    "get_trainee_activity_progress",
    "get_coach_trainees",
    "get_admin_trainees",
    "get_admin_coaches",
    "get_admin_analytics",
    "get_coach_analytics",
    "get_trainee_profile",
    "get_coach_dashboard",
    "get_admin_coach_analytics",
    "get_admin_coach_detail",
    "get_admin_trainee_analytics",
    "save_weekly_checkin",
  ]);
  const objectPath = (bucket, path) => {
    if (
      !["trainee-daily-evidence", "pilot-weekly-screenshots"].includes(
        bucket,
      ) ||
      !/^[0-9a-f-]{36}\/[0-9]{4}-[0-9]{2}-[0-9]{2}\/[0-9a-f-]{36}\.(png|jpg|webp)$/.test(
        path,
      )
    )
      throw new Error("Invalid private evidence path");
    return join(files, bucket, ...path.split("/"));
  };
  const accessible = (user, bucket, path) =>
    asUser(
      database,
      user?.id,
      `select to_jsonb(exists(select 1 from storage.objects where bucket_id=${literal(bucket)} and name=${literal(path)}))`,
    );
  const sign = (user, bucket, path, seconds) => {
    if (!accessible(user, bucket, path))
      throw Object.assign(new Error("Evidence access denied"), { status: 403 });
    const expiry =
        Math.floor(Date.now() / 1000) + Math.min(Number(seconds) || 120, 3600),
      data = bucket + "/" + path + ":" + expiry;
    return (
      "/object/sign/" +
      bucket +
      "/" +
      path +
      "?expires=" +
      expiry +
      "&token=" +
      signature(data)
    );
  };
  const server = createServer(async (req, res) => {
    const reply = (status, value, headers = {}) => {
      res.writeHead(status, {
        "content-type": "application/json",
        "access-control-allow-origin": "http://localhost:3114",
        "access-control-allow-headers":
          "authorization,apikey,content-type,x-client-info,x-upsert,prefer,range,accept,accept-profile,content-profile",
        "access-control-expose-headers": "content-range",
        ...headers,
      });
      res.end(JSON.stringify(value));
    };
    try {
      const url = new URL(req.url, "http://127.0.0.1:54321"),
        path = url.pathname,
        user = identify(req);
      if (req.method === "OPTIONS") {
        reply(200, {});
        return;
      }
      const chunks = [];
      for await (const c of req) {
        chunks.push(c);
        if (chunks.reduce((n, b) => n + b.length, 0) > 4 * 1024 * 1024)
          throw new Error("Request too large");
      }
      const raw = Buffer.concat(chunks);
      const body = () => (raw.length ? JSON.parse(raw.toString()) : {});
      if (path === "/health") {
        reply(200, { isolated: true });
        return;
      }
      if (path === "/auth/v1/token") {
        const b = body(),
          found =
            url.searchParams.get("grant_type") === "refresh_token"
              ? users.find(
                  (u) => b.refresh_token === u.id + "." + signature(u.id),
                )
              : users.find(
                  (u) =>
                    (u.email === b.email && b.password === password) ||
                    (logins &&
                      logins.aliases[b.email] === u.email &&
                      b.password === logins.password),
                );
        reply(
          found ? 200 : 400,
          found
            ? tokens(found)
            : {
                code: "invalid_credentials",
                message: "Invalid local test credentials",
              },
        );
        return;
      }
      if (path === "/auth/v1/user") {
        reply(user ? 200 : 401, user ?? { message: "Authentication required" });
        return;
      }
      if (path === "/auth/v1/logout") {
        reply(200, {});
        return;
      }
      if (path.startsWith("/rest/v1/rpc/")) {
        const name = path.slice("/rest/v1/rpc/".length);
        if (!functions.has(name))
          throw new Error("Unsupported local RPC " + name);
        const args = Object.entries(body())
          .map(
            ([key, value]) =>
              identifier(key) +
              "=>" +
              literal(
                Array.isArray(value)
                  ? // PostgREST maps JSON arrays to PostgreSQL array arguments.
                    "{" +
                      value
                        .map(
                          (v) =>
                            '"' + String(v).replace(/["\\]/g, "\\$&") + '"',
                        )
                        .join(",") +
                      "}"
                  : value !== null && typeof value === "object"
                    ? JSON.stringify(value)
                    : value,
              ),
          )
          .join(",");
        reply(
          200,
          asUser(
            database,
            user?.id,
            `select to_jsonb(public.${identifier(name)}(${args}))`,
          ),
        );
        return;
      }
      if (path.startsWith("/rest/v1/")) {
        const table = path.slice("/rest/v1/".length);
        if (!tables.has(table) || !["GET", "HEAD"].includes(req.method))
          throw new Error("Unsupported local table operation");
        const select = url.searchParams.get("select") ?? "*",
          columns =
            select === "*" ? "*" : select.split(",").map(identifier).join(",");
        const filters = [];
        for (const [key, value] of url.searchParams) {
          if (["select", "order", "limit", "offset"].includes(key)) continue;
          const column = identifier(key),
            pos = value.indexOf("."),
            op = value.slice(0, pos),
            v = value.slice(pos + 1);
          if (["eq", "gte", "lte", "gt", "lt", "neq"].includes(op))
            filters.push(
              column +
                { eq: "=", gte: ">=", lte: "<=", gt: ">", lt: "<", neq: "<>" }[
                  op
                ] +
                literal(v),
            );
          else if (op === "in" && v.startsWith("(") && v.endsWith(")"))
            filters.push(
              column +
                " in(" +
                v.slice(1, -1).split(",").map(literal).join(",") +
                ")",
            );
          else throw new Error("Unsupported local filter");
        }
        const where = filters.length ? " where " + filters.join(" and ") : "";
        const order = url.searchParams
          .get("order")
          ?.split(",")
          .map((v) => {
            const [column, dir] = v.split(".");
            return identifier(column) + (dir === "desc" ? " desc" : " asc");
          })
          .join(",");
        const offset = Number(url.searchParams.get("offset") ?? 0),
          limit = Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000);
        if (
          !Number.isInteger(offset) ||
          offset < 0 ||
          !Number.isInteger(limit) ||
          limit < 0
        )
          throw new Error("Invalid local pagination");
        const query = `select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(q)) from(select ${columns} from public.${identifier(table)}${where}${order ? " order by " + order : ""} limit ${limit} offset ${offset})q),'[]'::jsonb),'total',(select count(*) from public.${identifier(table)}${where}))`;
        const result = asUser(database, user?.id, query),
          single = req.headers.accept?.includes(
            "application/vnd.pgrst.object+json",
          );
        if (single && result.rows.length !== 1) {
          reply(406, {
            code: "PGRST116",
            details: "The result contains " + result.rows.length + " rows",
            message: "JSON object requested, multiple (or no) rows returned",
          });
          return;
        }
        reply(200, single ? result.rows[0] : result.rows, {
          "content-range": `${offset}-${offset + result.rows.length - 1}/${result.total}`,
        });
        return;
      }
      if (
        path.startsWith("/storage/v1/object/sign/") &&
        req.method === "POST"
      ) {
        const parts = path.slice("/storage/v1/object/sign/".length).split("/"),
          bucket = parts.shift(),
          b = body();
        if (parts.length) {
          const object = parts.join("/");
          objectPath(bucket, object);
          reply(200, { signedURL: sign(user, bucket, object, b.expiresIn) });
        } else
          reply(
            200,
            b.paths.map((p) => {
              objectPath(bucket, p);
              return {
                path: p,
                signedURL: sign(user, bucket, p, b.expiresIn),
                error: null,
              };
            }),
          );
        return;
      }
      if (path.startsWith("/storage/v1/object/sign/") && req.method === "GET") {
        const parts = path.slice("/storage/v1/object/sign/".length).split("/"),
          bucket = parts.shift(),
          object = parts.join("/"),
          expiry = Number(url.searchParams.get("expires")),
          token = url.searchParams.get("token") ?? "";
        if (
          expiry < Date.now() / 1000 ||
          !equal(signature(bucket + "/" + object + ":" + expiry), token)
        ) {
          reply(403, { message: "Signed URL expired or invalid" });
          return;
        }
        const file = objectPath(bucket, object);
        res.writeHead(200, {
          "content-type": file.endsWith(".png")
            ? "image/png"
            : file.endsWith(".jpg")
              ? "image/jpeg"
              : "image/webp",
          "cache-control": "private,no-store",
        });
        res.end(readFileSync(file));
        return;
      }
      if (path.startsWith("/storage/v1/object/") && req.method === "POST") {
        const parts = path.slice("/storage/v1/object/".length).split("/"),
          bucket = parts.shift(),
          object = parts.join("/"),
          file = objectPath(bucket, object);
        if (
          // Mirrors hosted Storage: the bucket's own file_size_limit applies.
          raw.length >
            Number(
              sql(
                database,
                `select file_size_limit from storage.buckets where id=${literal(bucket)}`,
              ),
            ) ||
          !["image/png", "image/jpeg", "image/webp"].includes(
            req.headers["content-type"],
          )
        )
          throw new Error("Image size/type rejected");
        asUser(
          database,
          user?.id,
          `insert into storage.objects(bucket_id,name,owner_id,metadata) values(${literal(bucket)},${literal(object)},${literal(user?.id)},${literal(JSON.stringify({ mimetype: req.headers["content-type"], size: raw.length }))}::jsonb) returning to_jsonb(objects)`,
        );
        mkdirSync(resolve(file, ".."), { recursive: true });
        writeFileSync(file, raw, { flag: "wx" });
        reply(200, { Key: bucket + "/" + object, Id: object });
        return;
      }
      if (path.startsWith("/auth/v1/admin/users/") && req.method === "DELETE") {
        if (!service(req))
          throw Object.assign(new Error("Service role required"), {
            status: 403,
          });
        const id = path.slice("/auth/v1/admin/users/".length);
        sql(database, `delete from auth.users where id=${literal(id)}`);
        const at = users.findIndex((u) => u.id === id);
        if (at >= 0) users.splice(at, 1);
        reply(200, {});
        return;
      }
      if (path.startsWith("/storage/v1/object/") && req.method === "DELETE") {
        if (!service(req))
          throw Object.assign(new Error("Service role required"), {
            status: 403,
          });
        const bucket = path.slice("/storage/v1/object/".length);
        const removed = [];
        for (const name of body().prefixes ?? []) {
          const file = objectPath(bucket, name);
          sql(
            database,
            `delete from storage.objects where bucket_id=${literal(bucket)} and name=${literal(name)}`,
          );
          rmSync(file, { force: true });
          removed.push({ name, bucket_id: bucket });
        }
        reply(200, removed);
        return;
      }
      reply(404, { message: "Unsupported local endpoint" });
    } catch (error) {
      const pg = String(error.stderr ?? ""),
        match = pg.match(/ERROR:\s+(?:([0-9A-Z]{5}):\s+)?([^\r\n]+)/);
      const code = match?.[1] ?? "TEST_GATEWAY";
      const message = match?.[2] ?? error.message;
      reply(
        (error.status >= 400 ? error.status : undefined) ??
          (code === "42501"
            ? 403
            : code === "PT409"
              ? 409
              : code === "PT428"
                ? 428
                : 400),
        { code, message },
      );
    }
  });
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(54321, "127.0.0.1", done);
  });
  return {
    server,
    password,
    users,
    tokens,
    close: () =>
      new Promise((done) => {
        server.close(done);
        server.closeAllConnections();
      }),
  };
}
