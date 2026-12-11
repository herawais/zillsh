import Link from "next/link";

// Any URL outside the app's pages: in Zillsh's look, never the framework's default.
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col items-start justify-center gap-3 px-6">
      <p className="text-xs font-medium text-muted-foreground">404</p>
      <h1 className="text-title">Page not found</h1>
      <p className="text-muted-foreground">This page does not exist, or you do not have access to it.</p>
      <Link
        href="/teams"
        className="mt-1 inline-flex h-7 items-center rounded-lg bg-primary px-2.5 font-medium text-primary-foreground hover:bg-primary/90"
      >
        Go to your teams
      </Link>
    </main>
  );
}
