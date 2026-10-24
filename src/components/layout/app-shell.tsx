import Link from "next/link";
import { Footprints, LogOut } from "lucide-react";
import { APP_NAME } from "@/lib/config";
import { Button } from "@/components/ui/button";
import { getCurrentProfile } from "@/lib/auth/session";
import { RoleNavigation } from "./role-navigation";
import { roleLabels } from "@/types/domain";
import { logout } from "@/app/auth/actions";

export async function AppShell({ children }: { children: React.ReactNode }) {
  const profile = await getCurrentProfile();
  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-card p-4 focus:not-sr-only focus:absolute focus:start-4 focus:top-4"
      >
        דילוג לתוכן הראשי
      </a>
      <header className="sticky top-0 z-30 border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80">
        <div className="mx-auto flex min-h-14 max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 sm:px-6">
          <Link
            href="/"
            className="flex min-h-10 items-center gap-2 rounded-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Footprints className="size-[18px]" aria-hidden="true" />
            </span>
            <bdi dir="ltr">{APP_NAME}</bdi>
            {profile && (
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                {roleLabels[profile.role]}
              </span>
            )}
          </Link>
          {profile ? (
            <div className="flex flex-wrap items-center gap-1">
              <RoleNavigation role={profile.role} />
              <form action={logout}>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                >
                  <LogOut aria-hidden="true" className="rtl:-scale-x-100" />
                  התנתקות
                </Button>
              </form>
            </div>
          ) : (
            <Button asChild variant="ghost" size="sm">
              <Link href="/login">כניסה למערכת</Link>
            </Button>
          )}
        </div>
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-4 py-6 outline-none sm:px-6 sm:py-8"
      >
        {children}
      </main>
      <footer className="px-5 py-6 text-center text-xs text-muted-foreground">
        <bdi dir="ltr">{APP_NAME}</bdi> · צעד קטן, בכל יום
      </footer>
    </div>
  );
}
