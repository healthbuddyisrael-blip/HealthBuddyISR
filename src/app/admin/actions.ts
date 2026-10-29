"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createPrivilegedClient } from "@/lib/supabase/privileged";
import { personDeleteCompatible } from "@/lib/pilot/compatibility";

type Result = { ok: boolean; message: string };
const deletedSchema = z.object({
  people: z.array(z.uuid()).min(1),
  files: z.array(z.object({ bucket: z.string(), name: z.string() })),
});

/**
 * Permanent deletion of a coach (with all assigned trainees) or a trainee.
 * The database deletes every record atomically first; the photos and Auth
 * accounts of the deleted people are then removed through the service APIs.
 */
export async function deletePerson(input: unknown): Promise<Result> {
  await requireRole("admin");
  const id = z.uuid().safeParse(input);
  if (!id.success) return { ok: false, message: "הבקשה אינה תקינה." };
  const c = await createClient();
  const version = await c.rpc("reporting_capabilities");
  if (version.error || !personDeleteCompatible(version.data))
    return { ok: false, message: "גרסת מסד הנתונים אינה תואמת." };
  const { data, error } = await c.rpc("delete_person", {
    p_person_id: id.data,
  });
  if (error) {
    console.error("person delete failed", { code: error.code });
    return {
      ok: false,
      message:
        error.code === "P0002"
          ? "המשתמש כבר נמחק."
          : error.code === "23503"
            ? "לא ניתן למחוק: קיימים נתונים של משתמשים אחרים שנרשמו על ידי משתמש זה."
            : error.code === "42501"
              ? "רק מנהל יכול למחוק משתמשים."
              : "המחיקה נכשלה. נסו שוב.",
    };
  }
  const deleted = deletedSchema.safeParse(data);
  // The records are already gone; cleanup failures are logged, not shown.
  if (deleted.success) {
    const privileged = createPrivilegedClient();
    const buckets = Map.groupBy(deleted.data.files, (f) => f.bucket);
    for (const [bucket, files] of buckets)
      for (let i = 0; i < files.length; i += 500) {
        const removed = await privileged.storage
          .from(bucket)
          .remove(files.slice(i, i + 500).map((f) => f.name));
        if (removed.error)
          console.error("deleted person files not removed", { bucket });
      }
    for (const person of deleted.data.people) {
      const removed = await privileged.auth.admin.deleteUser(person);
      if (removed.error)
        console.error("deleted person account not removed", {
          status: removed.error.status,
        });
    }
  } else console.error("person delete returned an unexpected result");
  revalidatePath("/admin", "layout");
  revalidatePath("/coach", "layout");
  const count = deleted.success ? deleted.data.people.length : 1;
  return {
    ok: true,
    message: count > 1 ? `נמחקו ${count} משתמשים.` : "המשתמש נמחק.",
  };
}
