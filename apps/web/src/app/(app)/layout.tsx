import { Suspense } from "react";
import { AppShell } from "@/components/app-shell";
import { NotificationBell } from "@/components/notification-bell";
import { TeamNav } from "@/components/team-nav";
import { Skeleton } from "@/components/ui/skeleton";
import { UserMenu } from "@/components/user-menu";
import { getCurrentUser } from "@/lib/current-user";

// Every page that needs a session lives in this group; src/proxy.ts sends
// visitors without a session cookie to /login before they get here.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AppShell
      teamNav={
        <Suspense fallback={<Skeleton className="m-2 h-12" />}>
          <CurrentTeamNav />
        </Suspense>
      }
      notifications={
        // It reads the team from the URL, which is known only at request time.
        <Suspense fallback={<div className="size-8" />}>
          <NotificationBell />
        </Suspense>
      }
      userMenu={
        <Suspense fallback={<Skeleton className="h-8 w-28" />}>
          <CurrentUserMenu />
        </Suspense>
      }
    >
      {children}
    </AppShell>
  );
}

async function CurrentTeamNav() {
  const { teams } = await getCurrentUser();
  return <TeamNav teams={teams.map(({ id, name }) => ({ id, name }))} />;
}

async function CurrentUserMenu() {
  const { name, email } = await getCurrentUser();
  return <UserMenu name={name} email={email} />;
}
