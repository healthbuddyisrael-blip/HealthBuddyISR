import { dateSchema } from "../steps/model.ts";
export const requiredReportingVersion = 3;
export const requiredWeeklyWorkflow = 1;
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
/** Weekly workflow RPCs (migration 20261020000100) are an additive flag. */
export function weeklyWorkflowCompatible(value: unknown) {
  return (
    reportingSchemaCompatible(value) &&
    (value as Record<string, unknown>).weekly_workflow ===
      requiredWeeklyWorkflow
  );
}
/** Alert resolutions + reporting-week call mapping (migration 20261025000100). */
export function alertLifecycleCompatible(value: unknown) {
  return (
    weeklyWorkflowCompatible(value) &&
    (value as Record<string, unknown>).alert_lifecycle === 1
  );
}
