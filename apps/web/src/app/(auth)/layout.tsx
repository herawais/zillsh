// Pages for visitors without a session: centered, without the header. The column
// is wide enough for a form footer (the invite); the login and setup cards are narrower.
export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 p-6">
      <span className="flex items-center gap-2 text-[17px] font-bold">
        <span
          aria-hidden
          className="inline-flex size-[26px] items-center justify-center rounded-[7px] bg-primary text-[15px] text-primary-foreground"
        >
          Z
        </span>
        Zillsh
      </span>
      <div className="w-full max-w-lg">{children}</div>
    </main>
  );
}
