"use server";
import { screenshotPolicyError } from "@/lib/pilot/image";
import {
  baselineRequired,
  baselineRequiredMessage,
} from "@/lib/activity/model";
import {
  evidenceReviewRequired,
  reportingSchemaCompatible,
} from "@/lib/pilot/compatibility";
import { missingEvidenceMessage } from "@/lib/weekly/model";
import { randomUUID } from "node:crypto";
import {
  dailyDateAllowed,
  dailyEvidenceBucket,
  dailyInputSchema,
  reviewInputSchema,
} from "@/lib/pilot/daily";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  requireRole,
  requireAuthenticatedUser,
  getCurrentProfile,
} from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { businessDate, weekBounds } from "@/lib/steps/model";
import { dateSchema, weekStart } from "@/lib/steps/model";
import {
  imageExtension,
  reportInputSchema,
  screenshotBucket,
  screenshotLimit,
} from "@/lib/pilot/model";
export async function savePilotReport(form: FormData) {
  const coach = await requireRole("coach");
  let input: unknown;
  try {
    input = JSON.parse(String(form.get("report")));
  } catch {
    return { ok: false, message: "נתוני הדיווח אינם תקינים." };
  }
  const parsed = reportInputSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "יש לבדוק את הנתונים.",
    };
  const v = parsed.data;
  if (
    weekBounds(v.week_start).end >= businessDate() ||
    (v.call_date && v.call_date > businessDate())
  )
    return {
      ok: false,
      message: "אפשר לדווח על שבוע שהסתיים ועל שיחה שכבר התקיימה.",
    };
  const client = await createClient();
  const owned = await client
    .from("coach_trainees")
    .select("trainee_id")
    .eq("trainee_id", v.trainee_id)
    .eq("coach_id", coach.id)
    .maybeSingle();
  if (owned.error || !owned.data)
    return { ok: false, message: "אין הרשאה לדווח עבור המתאמן." };
  const current = await client
    .from("pilot_weekly_reports")
    .select("screenshot_path,revision")
    .eq("trainee_id", v.trainee_id)
    .eq("week_start", v.week_start)
    .maybeSingle();
  if (current.error)
    return { ok: false, message: "לא הצלחנו לקרוא את הדיווח הקיים." };
  if ((current.data?.revision ?? null) !== v.revision)
    return {
      ok: false,
      message: "הדיווח השתנה. יש לרענן לפני שמירת תיקון.",
      conflict: true,
    };
  let path: string | null = current.data?.screenshot_path ?? null;
  let uploaded: string | null = null;
  const file = form.get("screenshot");
  if (file instanceof File && file.size > 0) {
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
    if (form.get("evidenceConfirmed") !== "true")
      return {
        ok: false,
        message: "יש לאשר שהתמונה מציגה את שבוע הדיווח הנבחר.",
      };
    uploaded = `${v.trainee_id}/${v.week_start}/${randomUUID()}.${extension}`;
    const upload = await client.storage
      .from(screenshotBucket)
      .upload(uploaded, bytes, { contentType: file.type, upsert: false });
    if (upload.error)
      return {
        ok: false,
        message: "העלאת התמונה נכשלה. הנתונים נשמרו בטופס; נסו שוב.",
      };
    path = uploaded;
  }
  if (v.status === "submitted" && !path)
    return { ok: false, message: "להגשה נדרשת תמונת צעדים. אפשר לשמור טיוטה." };
  const { revision, ...fields } = v;
  const saved = await client.rpc("save_pilot_weekly_report", {
    p_report: { ...fields, screenshot_path: path },
    p_expected_revision: revision,
  });
  if (saved.error) {
    if (uploaded) {
      const cleanup = await client.storage
        .from(screenshotBucket)
        .remove([uploaded]);
      if (cleanup.error)
        console.error("pilot failed-upload cleanup requires review", {
          code: cleanup.error.name,
        });
    }
    return {
      ok: false,
      message:
        saved.error.code === "PT409"
          ? "הדיווח השתנה. יש לרענן לפני שמירת תיקון."
          : baselineRequired(saved.error)
            ? baselineRequiredMessage
            : "לא הצלחנו לשמור. בדקו את הנתונים וההרשאה ונסו שוב.",
      conflict: saved.error.code === "PT409",
    };
  }
  let cleanupFailed = false;
  if (uploaded && current.data?.screenshot_path) {
    const cleanup = await client.storage
      .from(screenshotBucket)
      .remove([current.data.screenshot_path]);
    cleanupFailed = !!cleanup.error;
    if (cleanupFailed)
      console.error("pilot evidence cleanup failed", {
        code: cleanup.error?.name,
      });
  }
  for (const route of ["/coach", "/admin", "/app"])
    revalidatePath(route, "layout");
  return {
    ok: true,
    message: cleanupFailed
      ? "הדיווח נשמר. ניקוי התמונה הקודמת דורש בדיקת מנהל."
      : v.status === "submitted"
        ? "הדיווח השבועי הוגש."
        : "הטיוטה נשמרה.",
  };
}
export async function setPilotEnrollment(form: FormData) {
  await requireRole("admin");
  const parsed = z
    .object({
      traineeId: z.uuid(),
      start: dateSchema.refine((v) => weekStart(v) === v),
      end: dateSchema.nullable(),
    })
    .safeParse({
      traineeId: form.get("traineeId"),
      start: form.get("start"),
      end: form.get("end") || null,
    });
  if (!parsed.success)
    return { ok: false, message: "יש לבחור מתאמן ותאריכים." };
  const client = await createClient();
  const { error } = await client.rpc("set_pilot_enrollment", {
    p_trainee_id: parsed.data.traineeId,
    p_starts_on: parsed.data.start,
    p_ends_on: parsed.data.end,
  });
  if (error)
    return {
      ok: false,
      message:
        "לא נשמר. תחילת הדיווח צריכה להיות יום ראשון; יש לשמר תקופות שכבר דווחו.",
    };
  for (const route of ["/coach", "/admin", "/app"])
    revalidatePath(route, "layout");
  return { ok: true, message: "שיוך הפיילוט נשמר." };
}

export async function savePilotDailyReport(form: FormData) {
  await requireAuthenticatedUser();
  const actor = await getCurrentProfile();
  if (!actor || !["trainee", "coach"].includes(actor.role))
    return { ok: false, message: "אין הרשאה לדווח פעילות." };
  let input: unknown;
  try {
    input = JSON.parse(String(form.get("report")));
  } catch {
    return { ok: false, message: "נתוני הדיווח אינם תקינים." };
  }
  const parsed = dailyInputSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message: "יש להזין תאריך, צעדים ושתי תשובות פעילות מפורשות.",
    };
  const v = parsed.data,
    c = await createClient();
  if (actor.role === "trainee" && v.trainee_id !== actor.id)
    return { ok: false, message: "אפשר לדווח רק על הפעילות שלך." };
  if (actor.role === "coach") {
    const owned = await c
      .from("coach_trainees")
      .select("trainee_id")
      .eq("trainee_id", v.trainee_id)
      .eq("coach_id", actor.id)
      .maybeSingle();
    if (owned.error || !owned.data)
      return { ok: false, message: "אפשר לדווח רק למתאמן משויך." };
  }
  const [member, current, version] = await Promise.all([
    c
      .from("pilot_participants")
      .select("starts_on,ends_on")
      .eq("trainee_id", v.trainee_id)
      .maybeSingle(),
    c
      .from("daily_steps")
      .select("revision,screenshot_path")
      .eq("trainee_id", v.trainee_id)
      .eq("date", v.reporting_date)
      .maybeSingle(),
    c.rpc("reporting_capabilities"),
  ]);
  if (version.error || !reportingSchemaCompatible(version.data))
    return { ok: false, message: "גרסת מסד הנתונים אינה תואמת לדיווח היומי." };
  if (
    member.error ||
    !member.data ||
    current.error ||
    !dailyDateAllowed(
      v.reporting_date,
      businessDate(),
      member.data.starts_on,
      member.data.ends_on,
    )
  )
    return { ok: false, message: "אפשר לדווח רק על יום שהגיע בתקופת ההרשמה." };
  if ((current.data?.revision ?? null) !== v.revision)
    return { ok: false, message: "הדיווח השתנה. יש לרענן לפני תיקון." };
  // A missing screenshot never blocks a daily draft; null keeps current evidence.
  let path: string | null = null;
  const file = form.get("screenshot");
  if (file instanceof File && file.size > 0) {
    let extension: string;
    let bytes: Uint8Array;
    try {
      if (file.size > screenshotLimit)
        throw new Error("התמונה צריכה להיות עד 3MB.");
      bytes = new Uint8Array(await file.arrayBuffer());
      extension = imageExtension(bytes, file.type);
      // New uploads must be the compressed size the app produces.
      const policy = screenshotPolicyError(bytes);
      if (policy) throw new Error(policy);
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
    const uploaded =
      v.trainee_id +
      "/" +
      v.reporting_date +
      "/" +
      randomUUID() +
      "." +
      extension;
    const upload = await c.storage
      .from(dailyEvidenceBucket)
      .upload(uploaded, bytes, { contentType: file.type, upsert: false });
    if (upload.error)
      return { ok: false, message: "העלאת התמונה נכשלה. הנתונים נשארו בטופס." };
    path = uploaded;
  }
  const saved = await c.rpc("save_daily_report", {
    p_trainee_id: v.trainee_id,
    p_date: v.reporting_date,
    p_steps: v.steps,
    p_strength: v.strength_completed,
    p_aerobic: v.aerobic_completed,
    p_screenshot_path: path,
    p_expected_revision: v.revision,
  });
  if (saved.error)
    return {
      ok: false,
      message:
        saved.error.code === "PT409"
          ? "הדיווח השתנה. יש לרענן לפני תיקון."
          : baselineRequired(saved.error)
            ? baselineRequiredMessage
            : "השמירה נכשלה. בדקו את הנתונים ונסו שוב.",
    };
  for (const p of ["/app", "/admin", "/coach"]) revalidatePath(p, "layout");
  const evidence = path ?? current.data?.screenshot_path ?? null;
  return {
    ok: true,
    message: evidence
      ? evidenceReviewRequired(version.data)
        ? "הדיווח נשמר. התמונה ממתינה לבדיקה מחדש."
        : "הדיווח והצילום נשמרו."
      : `הנתונים נשמרו. ${missingEvidenceMessage(v.reporting_date)} — אפשר להעלות אותו בהמשך.`,
  };
}
export async function reviewDailyEvidence(input: unknown) {
  await requireRole("admin");
  const parsed = reviewInputSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: "בחרו החלטה והסבר לדחייה." };
  const c = await createClient(),
    v = parsed.data;
  const result = await c.rpc("review_daily_evidence", {
    p_report_id: v.report_id,
    p_revision: v.revision,
    p_status: v.status,
    p_reason: v.reason,
  });
  if (result.error)
    return {
      ok: false,
      message: baselineRequired(result.error)
        ? baselineRequiredMessage
        : "הדיווח השתנה או שכבר נבדק. יש לרענן.",
    };
  for (const p of ["/app", "/admin", "/coach"]) revalidatePath(p, "layout");
  return { ok: true, message: "החלטת האימות נשמרה לגרסה הנבחרת." };
}
