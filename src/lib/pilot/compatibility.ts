import { dateSchema } from "../steps/model.ts";
export const requiredReportingVersion = 3;
export function reportingSchemaCompatible(
  value: unknown,
): value is { version: number; manual_week_cutover: string } {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.version === requiredReportingVersion &&
    dateSchema.safeParse(v.manual_week_cutover).success
  );
}
