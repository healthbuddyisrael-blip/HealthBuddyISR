"use server";
import { screenshotPolicyError } from "@/lib/pilot/image";
import {
  baselineRequired,
  baselineRequiredMessage,
} from "@/lib/activity/model";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  getCurrentProfile,
  requireAuthenticatedUser,
  requireRole,
} from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import {
  alertCoverageCompatible,
  dayCheckCompatible,
  optionalScreenshotsCompatible,
  weeklyWorkflowCompatible,
} from "@/lib/pilot/compatibility";
import { dailyDateAllowed, dailyEvidenceBucket } from "@/lib/pilot/daily";
import { imageExtension, screenshotLimit } from "@/lib/pilot/model";
import { businessDate, dateSchema } from "@/lib/steps/model";
import {
  conversationInputSchema,
  conversationWeek,
  dayRef,
  detachInputSchema,
  evidenceInputSchema,
  finalizeInputSchema,
  resolveInputSchema,
} from "@/lib/weekly/model";

type Result = { ok: boolean; message: string; conflict?: boolean };
const refresh = () => {
  for (const p of ["/app", "/admin", "/coach"]) revalidatePath(p, "layout");
};
const conflictMessage = "הנתונים השתנו בינתיים. רעננו את העמוד ונסו שוב.";

/** Trainee for self, or the currently assigned coach (the database repeats this). */
async function reportingActor(traineeId: string) {
  await requireAuthenticatedUser();
  const actor = await getCurrentProfile();
  if (!actor || !["trainee", "coach"].includes(actor.role)) return null;
  const c = await createClient();
  if (actor.role === "trainee" && traineeId !== actor.id) return null;
  if (actor.role === "coach") {
    const owned = await c
      .from("coach_trainees")
      .select("trainee_id")
      .eq("trainee_id", traineeId)
      .eq("coach_id", actor.id)
      .maybeSingle();
    if (owned.error || !owned.data) return null;
  }
  const version = await c.rpc("reporting_capabilities");
  if (version.error || !weeklyWorkflowCompatible(version.data)) return null;
  return { actor, c };
}

/**
 * Upload one screenshot for one already-saved day and attach it. Safe to retry:
 * the object name is derived from a client-generated upload id, an existing
 * identical object is reused and an already-attached path returns success.
 */
export async function attachDayEvidence(form: FormData): Promise<Result> {
  let meta: unknown;
  try {
    meta = JSON.parse(String(form.get("meta")));
  } catch {
    return { ok: false, message: "נתוני התמונה אינם תקינים." };
  }
  const parsed = evidenceInputSchema.safeParse(meta);
  if (!parsed.success)
    return { ok: false, message: "נתוני התמונה אינם תקינים." };
  const v = parsed.data;
  const ctx = await reportingActor(v.trainee_id);
  if (!ctx) return { ok: false, message: "אין הרשאה לצרף צילום למתאמן זה." };
  const { c } = ctx;
  const [member, current] = await Promise.all([
    c
      .from("pilot_participants")
      .select("starts_on,ends_on")
      .eq("trainee_id", v.trainee_id)
      .maybeSingle(),
    c
      .from("daily_steps")
      .select("revision,screenshot_path")
      .eq("trainee_id", v.trainee_id)
      .eq("date", v.date)
      .maybeSingle(),
  ]);
  if (
    member.error ||
    !member.data ||
    current.error ||
    !dailyDateAllowed(
      v.date,
      businessDate(),
      member.data.starts_on,
      member.data.ends_on,
    )
  )
    return { ok: false, message: "אפשר לצרף צילום רק ליום בתקופת הדיווח." };
  if (!current.data)
    return {
      ok: false,
      message: `ל${dayRef(v.date)} אין עדיין נתוני צעדים. שמרו קודם את נתוני היום.`,
    };
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0)
    return { ok: false, message: "לא נבחרה תמונה." };
  if (file.size > screenshotLimit)
    return { ok: false, message: "התמונה צריכה להיות עד 3MB." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  let extension: string;
  try {
    extension = imageExtension(bytes, file.type);
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  // New uploads must be the compressed size the app produces.
  const policy = screenshotPolicyError(bytes);
  if (policy) return { ok: false, message: policy };
  const path = `${v.trainee_id}/${v.date}/${v.upload_id}.${extension}`;
  if (current.data.screenshot_path === path)
    return { ok: true, message: `הצילום כבר משויך ל${dayRef(v.date)}.` };
  if (current.data.screenshot_path && !v.replace)
    return {
      ok: false,
      message: `ל${dayRef(v.date)} כבר יש צילום. יש לאשר החלפה.`,
    };
  const upload = await c.storage
    .from(dailyEvidenceBucket)
    .upload(path, bytes, { contentType: file.type, upsert: false });
  if (upload.error) {
    // A retry after a lost response: reuse the identical, already stored object.
    const existing = await c.storage
      .from(dailyEvidenceBucket)
      .createSignedUrl(path, 10);
    if (existing.error || !existing.data)
      return { ok: false, message: "העלאת התמונה נכשלה. אפשר לנסות שוב." };
  }
  const saved = await c.rpc("set_daily_evidence", {
    p_trainee_id: v.trainee_id,
    p_date: v.date,
    p_screenshot_path: path,
    p_expected_revision: v.revision,
    p_replace: v.replace,
  });
  if (saved.error) {
    // The object stays private and unreferenced (no delete policy by design).
    console.error("evidence attach failed", { code: saved.error.code });
    return {
      ok: false,
      conflict: saved.error.code === "PT409",
      message:
        saved.error.code === "PT409"
          ? conflictMessage
          : baselineRequired(saved.error)
            ? baselineRequiredMessage
            : "שיוך התמונה נכשל. בדקו את היום שנבחר ונסו שוב.",
    };
  }
  refresh();
  return { ok: true, message: `הצילום נשמר ל${dayRef(v.date)}.` };
}

/** Detach the current screenshot; the image and prior revisions are retained. */
export async function detachDayEvidence(input: unknown): Promise<Result> {
  const parsed = detachInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "הבקשה אינה תקינה." };
  const v = parsed.data;
  const ctx = await reportingActor(v.trainee_id);
  if (!ctx) return { ok: false, message: "אין הרשאה לעדכן מתאמן זה." };
  const saved = await ctx.c.rpc("set_daily_evidence", {
    p_trainee_id: v.trainee_id,
    p_date: v.date,
    p_screenshot_path: null,
    p_expected_revision: v.revision,
    p_replace: false,
  });
  if (saved.error)
    return {
      ok: false,
      conflict: saved.error.code === "PT409",
      message:
        saved.error.code === "PT409"
          ? conflictMessage
          : baselineRequired(saved.error)
            ? baselineRequiredMessage
            : "ההסרה נכשלה. נסו שוב.",
    };
  refresh();
  return {
    ok: true,
    message: `הצילום הוסר מ${dayRef(v.date)}. הוא נשמר בהיסטוריית הגרסאות.`,
  };
}

export async function saveWeeklyConversation(input: unknown): Promise<Result> {
  await requireRole("coach");
  const parsed = conversationInputSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "יש להשלים את פרטי השיחה.",
    };
  const v = parsed.data;
  const today = businessDate();
  if (conversationWeek(v.reporting_week) > today)
    return {
      ok: false,
      message: "את השיחה מתעדים אחרי סוף שבוע הדיווח (מיום ראשון שאחריו).",
    };
  if (v.status === "held") {
    const week = conversationWeek(v.reporting_week);
    const last = new Date(
      new Date(`${week}T12:00:00Z`).getTime() + 6 * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    if (v.call_date < week || v.call_date > last || v.call_date > today)
      return {
        ok: false,
        message: "תאריך השיחה צריך להיות בשבוע שאחרי שבוע הדיווח, ולא בעתיד.",
      };
  }
  const c = await createClient();
  const version = await c.rpc("reporting_capabilities");
  if (version.error || !weeklyWorkflowCompatible(version.data))
    return { ok: false, message: "גרסת מסד הנתונים אינה תואמת." };
  const held = v.status === "held";
  const { error } = await c.rpc("save_weekly_conversation", {
    p_trainee_id: v.trainee_id,
    p_reporting_week: v.reporting_week,
    p_status: v.status,
    p_call_date: held ? v.call_date : null,
    p_method: held ? v.method : null,
    p_duration: held ? v.duration : null,
    p_what_worked: held ? v.what_worked : null,
    p_difficulties: held ? v.difficulties : null,
    p_next_week_goal: held ? v.next_week_goal : null,
    p_medical_issue: held ? v.medical_issue : null,
    p_note: v.note,
    p_not_held_reason: held ? null : v.reason,
    p_expected_revision: v.revision,
  });
  if (error) {
    console.error("weekly conversation save failed", { code: error.code });
    return {
      ok: false,
      conflict: error.code === "PT409",
      message:
        error.code === "PT409"
          ? conflictMessage
          : baselineRequired(error)
            ? baselineRequiredMessage
            : error.code === "42501"
              ? "רק הסטודנט המלווה המשויך שתיעד את השיחה יכול לעדכן אותה."
              : error.details === "legacy_call"
                ? "לשבוע השיחה כבר קיים תיעוד שיחה קודם (מהטופס הישן), והוא שייך לשבוע אחר. לא ניתן לדרוס אותו; מנהל יכול לאשר את החוסר."
                : "לא הצלחנו לשמור את השיחה. בדקו את הפרטים ונסו שוב.",
    };
  }
  refresh();
  return { ok: true, message: "תיעוד השיחה נשמר." };
}

export async function finalizeWeeklyReport(input: unknown): Promise<Result> {
  await requireRole("coach");
  const parsed = finalizeInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "הבקשה אינה תקינה." };
  const v = parsed.data;
  const c = await createClient();
  const version = await c.rpc("reporting_capabilities");
  // Missing screenshots must not block closing: require the database rule
  // that accepts them (20261214000100), never fall back to the old one.
  if (version.error || !optionalScreenshotsCompatible(version.data))
    return { ok: false, message: "גרסת מסד הנתונים אינה תואמת." };
  const { error } = await c.rpc("finalize_weekly_report", {
    p_trainee_id: v.trainee_id,
    p_week_start: v.week_start,
    p_acknowledged_missing: v.acknowledged_missing,
    p_expected_revision: v.revision,
  });
  if (error) {
    console.error("weekly finalization failed", { code: error.code });
    return {
      ok: false,
      conflict: error.code === "PT409",
      message:
        error.code === "PT409"
          ? conflictMessage
          : baselineRequired(error)
            ? baselineRequiredMessage
            : error.code === "42501"
              ? "רק הסטודנט המלווה המשויך יכול לסגור את הדיווח השבועי."
              : "לא ניתן לסגור עדיין: יש להשלים את הדרישות המסומנות.",
    };
  }
  refresh();
  return { ok: true, message: "הדיווח השבועי נסגר." };
}

/**
 * A fresh short-lived link to one day's current screenshot, created on demand
 * so it never expires while the page is open. Both reads run as the caller:
 * RLS limits them to the trainee, the assigned student companion or an admin.
 */
export async function dayEvidenceUrl(
  input: unknown,
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  await requireAuthenticatedUser();
  const parsed = z
    .object({ trainee_id: z.uuid(), date: z.iso.date() })
    .strict()
    .safeParse(input);
  if (!parsed.success) return { ok: false, message: "הבקשה אינה תקינה." };
  const c = await createClient();
  const day = await c
    .from("daily_steps")
    .select("screenshot_path")
    .eq("trainee_id", parsed.data.trainee_id)
    .eq("date", parsed.data.date)
    .maybeSingle();
  const path = day.data?.screenshot_path as string | null | undefined;
  if (day.error || !path) return { ok: false, message: "אין צילום ליום זה." };
  const signed = await c.storage
    .from(dailyEvidenceBucket)
    .createSignedUrl(path, 300);
  if (signed.error || !signed.data)
    return { ok: false, message: "לא הצלחנו לטעון את הצילום. נסו שוב." };
  return { ok: true, url: signed.data.signedUrl };
}

/**
 * Administrator approval of a missing-data or weekly alert. The database
 * stores one resolution per occurrence (idempotent) and never creates data.
 */
export async function resolveAlerts(input: unknown): Promise<Result> {
  await requireRole("admin");
  const parsed = resolveInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "הבקשה אינה תקינה." };
  const v = parsed.data;
  const c = await createClient();
  const version = await c.rpc("reporting_capabilities");
  if (version.error || !alertCoverageCompatible(version.data))
    return { ok: false, message: "גרסת מסד הנתונים אינה תואמת." };
  const { error } = await c.rpc("resolve_alerts", {
    p_trainee_id: v.trainee_id,
    p_occurrence_date: v.occurrence_date,
    p_alert_types: v.alert_types,
    p_reason: v.reason,
  });
  if (error) {
    console.error("alert resolution failed", { code: error.code });
    return {
      ok: false,
      message:
        error.code === "42501"
          ? "רק מנהל יכול לסמן התראות כמטופלות."
          : error.code === "23514"
            ? "המצב השתנה בינתיים (למשל הנתון כבר דווח). רעננו ובדקו שוב."
            : "האישור לא נשמר. נסו שוב.",
    };
  }
  refresh();
  return { ok: true, message: "ההתראה סומנה כמטופלת ונשמרה." };
}

const dayCheckSchema = z
  .object({
    trainee_id: z.uuid(),
    date: dateSchema,
    checked: z.boolean(),
  })
  .strict();
/**
 * Administrator's one-click day check (toggle). Checking a day without a
 * photo also approves the missing photo; unchecking undoes exactly that.
 */
export async function setDayChecked(input: unknown): Promise<Result> {
  await requireRole("admin");
  const parsed = dayCheckSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "הבקשה אינה תקינה." };
  const v = parsed.data;
  const c = await createClient();
  const version = await c.rpc("reporting_capabilities");
  if (version.error || !dayCheckCompatible(version.data))
    return { ok: false, message: "גרסת מסד הנתונים אינה תואמת." };
  const { error } = await c.rpc("set_day_checked", {
    p_trainee_id: v.trainee_id,
    p_date: v.date,
    p_checked: v.checked,
  });
  if (error) {
    console.error("day check failed", { code: error.code });
    return {
      ok: false,
      message:
        error.code === "23514"
          ? "היום השתנה בינתיים. רעננו ונסו שוב."
          : "הסימון לא נשמר. נסו שוב.",
    };
  }
  refresh();
  return { ok: true, message: v.checked ? "היום סומן כנבדק." : "הסימון בוטל." };
}
