"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

// The shell supplies the role from the verified server-side profile.
export function RoleNavigation({
  role,
}: {
  role: "admin" | "coach" | "trainee";
}) {
  const pathname = usePathname() ?? "";
  const links: [string, string][] =
    role === "admin"
      ? [
          ["/admin", "סקירה"],
          ["/admin/pilot", "דיווחים שבועיים"],
          ["/admin/coaching", "שיחות שבועיות"],
          ["/admin/invitations", "הזמנות סטודנטים מלווים"],
        ]
      : role === "coach"
        ? [
            ["/coach", "המתאמנים שלי"],
            ["/coach/invitations", "הזמנות"],
          ]
        : [
            ["/app", "הדיווח שלי"],
            ["/app/progress", "ההתקדמות שלי"],
          ];
  const active = (href: string) =>
    pathname === href ||
    (pathname.startsWith(href + "/") &&
      !links.some(
        ([other]) =>
          other !== href &&
          other.startsWith(href) &&
          pathname.startsWith(other),
      ));
  return (
    <nav aria-label="ניווט ראשי" className="flex flex-wrap items-center gap-1">
      {links.map(([href, label]) => (
        <Link
          key={href}
          href={href}
          aria-current={active(href) ? "page" : undefined}
          className={cn(
            "inline-flex min-h-9 items-center rounded-lg px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            active(href) && "bg-accent text-info hover:bg-accent",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
