import Link from "next/link";

// Shown for a team that does not exist and for one the user does not belong to,
// alike, so the page does not tell which teams exist.
export default function TeamNotFound() {
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold tracking-tight">Team not found</h1>
      <p className="text-muted-foreground">
        This team does not exist, or you are not a member of it.{" "}
        <Link href="/" className="underline underline-offset-4">
          Go to your teams
        </Link>
      </p>
    </div>
  );
}
