"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { PageIntro } from "@/components/kit/page-intro";
import { NewAccountFields, readNewAccount } from "@/components/new-account-fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { withArticle, type Role } from "@/lib/roles";

/**
 * Accepts an invite: in one click when logged in, or by creating an account.
 * `expires` comes formatted from the server, so both render the same date.
 */
export function JoinTeam({
  token,
  teamName,
  role,
  expires,
  userName,
}: {
  token: string;
  teamName: string;
  role: Role;
  expires: string;
  userName?: string;
}) {
  const router = useRouter();
  const { formRef, dirty } = useDirtyForm();
  const { pending, error, run } = useApiCall();
  const [mismatch, setMismatch] = useState(false);

  function join(body: components["schemas"]["AcceptInviteDto"]) {
    run(
      () => api.POST("/invites/{token}/accept", { params: { path: { token } }, body }),
      (team) => {
        router.replace(`/teams/${team.id}`);
        router.refresh();
      },
    );
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (userName) return join({});
    const { account, matches } = readNewAccount(new FormData(event.currentTarget));
    setMismatch(!matches);
    if (matches) join(account);
  }

  const failed = error && (
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );

  return (
    <InviteCard>
      <PageIntro
        title={`Join ${teamName}`}
        description={`You are invited as ${withArticle(role)}. The link expires on ${expires}.`}
      />
      {/* POST, so that even a native submit never puts the password in the URL. */}
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col">
        {userName ? (
          <FormSection title="Your account">
            {failed}
            <p>You are logged in as {userName}.</p>
          </FormSection>
        ) : (
          <FormSection
            title="Your account"
            description={
              <>
                Already have an account?{" "}
                <Link
                  href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}
                  className="font-medium text-primary hover:underline"
                >
                  Log in
                </Link>{" "}
                and you come back here to join.
              </>
            }
          >
            {failed}
            <NewAccountFields mismatch={mismatch} />
          </FormSection>
        )}
        <FormFooter
          dirty={dirty}
          saving={pending}
          onCancel={() => router.push(userName ? "/" : "/login")}
          submitLabel={userName ? "Join" : "Create account and join"}
          savingLabel="Joining…"
          requireChanges={!userName}
        />
      </form>
    </InviteCard>
  );
}

/** An invite link that cannot be used: the API's reason, and what to do. */
export function InviteNotValid({ message }: { message: string }) {
  return (
    <InviteCard>
      <div className="pb-6">
        <PageIntro
          title={message}
          description="An invite link works once and expires after 7 days. Ask the person who sent it for a new one."
        />
      </div>
    </InviteCard>
  );
}

/** The invite's card in the narrow centered column: its sections and footer are bands across it. */
function InviteCard({ children }: { children: ReactNode }) {
  return <div className="overflow-clip rounded-xl border bg-card px-(--inset) [--inset:--spacing(5)]">{children}</div>;
}
