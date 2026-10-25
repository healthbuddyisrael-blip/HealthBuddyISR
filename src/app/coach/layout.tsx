import { requireRole } from "@/lib/auth/session";
import { LiveRefresh } from "@/components/shared/live-refresh";
export default async function CoachLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireRole("coach");
  return (
    <>
      <LiveRefresh topic={`hb:coach:${profile.id}`} />
      {children}
    </>
  );
}
