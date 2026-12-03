"use server";
import { revalidatePath } from "next/cache";
import {
  getCurrentProfile,
  requireAuthenticatedUser,
} from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { baselineInputSchema, latestProgramStart } from "@/lib/activity/model";
import { formatDate } from "@/lib/steps/model";

export async function createActivityBaseline(input: unknown) {
  await requireAuthenticatedUser();
  const profile = await getCurrentProfile();
  if (!profile || !["coach", "admin"].includes(profile.role))
    return { ok: false, message: "אין הרשאה לשמור נתוני בסיס." };
  const parsed = baselineInputSchema.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message:
        "יש להזין את שלושת הערכים (0 ומעלה; עד 7 אימונים בשבוע) ותאריכי תוכנית של 14 ימים לפחות.",
    };
  const v = parsed.data;
  const latestStart = latestProgramStart();
  if (v.programStart > latestStart)
    return {
      ok: false,
      message: `נתוני הבסיס הם השבוע שלפני תחילת התוכנית, ולכן תאריך התחלה יכול להיות לכל המאוחר ${formatDate(latestStart)}. אפשר לבחור תאריך מוקדם יותר או לשמור ביום שלפני תחילת התוכנית.`,
    };
  const client = await createClient();
  const { error } = await client.rpc("create_activity_baseline", {
    p_trainee_id: v.traineeId,
    p_program_start: v.programStart,
    p_program_end: v.programEnd,
    p_manual_steps: v.manualSteps,
    p_strength: v.strength,
    p_cardio: v.cardio,
  });
  if (error) {
    console.error("activity baseline creation failed", { code: error.code });
    return {
      ok: false,
      message:
        error.code === "23505"
          ? "נתוני הבסיס של המתאמן כבר נשמרו ואינם ניתנים לשינוי."
          : error.code === "42501"
            ? "רק הסטודנט המלווה המשויך או מנהל יכולים לשמור נתוני בסיס."
            : "השמירה נכשלה. בדקו את הערכים ואת תאריכי התוכנית ונסו שוב.",
    };
  }
  revalidatePath("/app");
  revalidatePath("/coach", "layout");
  revalidatePath("/admin", "layout");
  return {
    ok: true,
    message: "נתוני הבסיס נשמרו. אפשר להתחיל לדווח עבור המתאמן.",
  };
}
