import { Suspense } from "react";
import { AppHeader } from "@/components/app-header";
import { LiveIndicator } from "@/components/live/live-indicator";
import { TeamLiveProvider } from "@/components/live/live-provider";
import { LiveToasts } from "@/components/live/toasts";
import { NotificationBell } from "@/components/notification-bell";
import { TeamSwitcher } from "@/components/team-switcher";
import { UserMenu } from "@/components/user-menu";
import { getCurrentUser } from "@/lib/current-user";

// Every page that needs a session lives in this group; src/proxy.ts sends
// visitors without a session cookie to /login before they get here.
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-svh flex-col">
      {/* The header waits for each of these behind its own Suspense boundary. */}
      <AppHeader
        teamSwitcher={<CurrentTeamSwitcher />}
        live={<LiveIndicator />}
        notifications={<NotificationBell />}
        userMenu={<CurrentUserMenu />}
      />
      <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 pt-7 pb-12 sm:px-6">{children}</main>
      {/*
        The current team's event stream, which keeps every page here live. It reads the
        team from the URL, so it waits behind its own boundary; it renders nothing, and
        shares its state through a store the header's indicator and the bell read.
      */}
      <Suspense>
        <TeamLiveProvider />
      </Suspense>
      <LiveToasts />
    </div>
  );
}

async function CurrentTeamSwitcher() {
  const { teams } = await getCurrentUser();
  return <TeamSwitcher teams={teams.map(({ id, name }) => ({ id, name }))} />;
}

async function CurrentUserMenu() {
  const { name, email } = await getCurrentUser();
  return <UserMenu name={name} email={email} />;
}
