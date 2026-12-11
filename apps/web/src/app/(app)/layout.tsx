import { Suspense } from "react";
import { AppShell } from "@/components/app-sidebar";
import { CommandMenu } from "@/components/command-menu";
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
    <>
      {/* The sidebar and the top bar wait for each of these behind its own Suspense boundary. */}
      <AppShell
        teamSwitcher={<CurrentTeamSwitcher />}
        live={<LiveIndicator />}
        notifications={<NotificationBell />}
        userMenu={<CurrentUserMenu />}
        commandMenu={<CurrentCommandMenu />}
      >
        {/*
          The page, under the top bar: every band in it (the page bar, a list, a form
          section) spans its full width and insets its content by --inset, 24px, or
          16px below 768px, which the shell's content area sets; main pads the rest
          by the same.
        */}
        <main className="flex flex-1 flex-col px-(--inset)">
          {children}
        </main>
      </AppShell>
      {/*
        The current team's event stream, which keeps every page here live. It reads the
        team from the URL, so it waits behind its own boundary; it renders nothing, and
        shares its state through a store the top bar's indicator and the bell read.
      */}
      <Suspense>
        <TeamLiveProvider />
      </Suspense>
      <LiveToasts />
    </>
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

async function CurrentCommandMenu() {
  const { teams } = await getCurrentUser();
  return <CommandMenu teams={teams.map(({ id, name, role }) => ({ id, name, role }))} />;
}
