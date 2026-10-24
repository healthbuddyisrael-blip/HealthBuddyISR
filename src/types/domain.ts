/** Persisted roles will be trusted only after server-side verification and RLS. */
export type UserRole = "admin" | "coach" | "trainee";

// Add database-generated types after the first schema migration.
// Do not invent a database schema or permissions in UI components.

/**
 * User-facing role names. Internal identifiers ("coach" etc.), enums, RLS and
 * API fields are unchanged; only the display terminology lives here.
 * "coach" = a student who accompanies older adults, not a fitness coach.
 */
export const roleLabels: Record<UserRole, string> = {
  admin: "מנהל",
  coach: "סטודנט מלווה",
  trainee: "מתאמן",
};
export const roleLabelsPlural: Record<UserRole, string> = {
  admin: "מנהלים",
  coach: "סטודנטים מלווים",
  trainee: "מתאמנים",
};
