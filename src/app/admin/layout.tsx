import { requireRole } from "@/lib/auth/session";
import { LiveRefresh } from "@/components/shared/live-refresh";
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireRole("admin");
  return (
    <>
      <LiveRefresh topic="hb:admin" />
      {children}
    </>
  );
}
