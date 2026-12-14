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
/** Coach-attention/no-coach resolutions + review policy (migration 20261026000100). */
export function alertCoverageCompatible(value: unknown) {
  return (
    alertLifecycleCompatible(value) &&
    (value as Record<string, unknown>).alert_coverage === 1 &&
    typeof (value as Record<string, unknown>).evidence_review_required ===
      "boolean"
  );
}
/** Manual day check by an administrator (migration 20261029000100). */
export const dayCheckCompatible = (value: unknown) =>
  alertCoverageCompatible(value) &&
  (value as Record<string, unknown>).day_check === 1;
/** Permanent coach/trainee deletion (migration 20261029000200). */
export const personDeleteCompatible = (value: unknown) =>
  dayCheckCompatible(value) &&
  (value as Record<string, unknown>).person_delete === 1;
/** Closing a week with missing screenshots (migration 20261214000100). */
export const optionalScreenshotsCompatible = (value: unknown) =>
  personDeleteCompatible(value) &&
  (value as Record<string, unknown>).optional_screenshots === 1;
/** Manual screenshot verification is configuration-controlled (default off). */
export const evidenceReviewRequired = (value: unknown) =>
  alertCoverageCompatible(value) &&
  (value as Record<string, unknown>).evidence_review_required === true;
/** Alert resolutions + reporting-week call mapping (migration 20261025000100). */
export function alertLifecycleCompatible(value: unknown) {
  return (
    weeklyWorkflowCompatible(value) &&
    (value as Record<string, unknown>).alert_lifecycle === 1
  );
}
