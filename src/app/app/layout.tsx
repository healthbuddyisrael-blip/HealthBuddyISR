import { requireRole } from "@/lib/auth/session";
import { LiveRefresh } from "@/components/shared/live-refresh";
export default async function TraineeLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const profile = await requireRole("trainee");
  return (
    <>
      <LiveRefresh topic={`hb:trainee:${profile.id}`} />
      {children}
    </>
  );
}
