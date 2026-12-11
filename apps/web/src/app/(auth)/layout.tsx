import { ZillshMark } from "@/components/kit/zillsh-mark";

// Pages for visitors without a session: a narrow centered column, without the
// sidebar. Wide enough for a form footer (the invite); the login and setup cards
// are narrower.
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-5 bg-rail p-6">
      <span className="flex items-center gap-2 text-emphasis font-semibold">
        <ZillshMark className="size-6" />
        Zillsh
      </span>
      <div className="w-full max-w-lg">{children}</div>
    </main>
  );
}
