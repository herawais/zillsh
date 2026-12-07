"use client";

import { useRouter } from "next/navigation";
import { useId, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";

/** Queues a build of a branch's head and opens its log. */
function useDeploy(teamId: string, projectId: string) {
  const router = useRouter();
  const { pending, error, run } = useApiCall();
  function deploy(branch: string) {
    run(
      () =>
        api.POST("/teams/{teamId}/projects/{projectId}/branches/{branch}/builds", {
          params: { path: { teamId, projectId, branch } },
        }),
      (build) => router.push(`/teams/${teamId}/projects/${projectId}/builds/${build.id}`),
    );
  }
  return { pending, error, deploy };
}

export function DeployButton({
  teamId,
  projectId,
  branch,
}: {
  teamId: string;
  projectId: string;
  branch: string;
}) {
  const hydrated = useHydrated();
  const { pending, error, deploy } = useDeploy(teamId, projectId);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Deploy ${branch}`}
        disabled={!hydrated || pending}
        onClick={() => deploy(branch)}
      >
        {pending ? "Deploying…" : "Deploy"}
      </Button>
      {error && (
        <p role="alert" className="mt-1 text-sm whitespace-normal text-destructive">
          {error}
        </p>
      )}
    </>
  );
}

/** Deploys a branch by name, also one Zill has not seen yet. */
export function DeployForm({ teamId, projectId }: { teamId: string; projectId: string }) {
  const hydrated = useHydrated();
  const id = useId();
  const { pending, error, deploy } = useDeploy(teamId, projectId);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    deploy(String(new FormData(event.currentTarget).get("branch")).trim());
  }

  return (
    <div className="space-y-3">
      <form method="post" onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
        <Field className="w-64">
          <FieldLabel htmlFor={`${id}-branch`}>Branch</FieldLabel>
          <Input id={`${id}-branch`} name="branch" required placeholder="main" />
        </Field>
        <Button type="submit" disabled={!hydrated || pending}>
          {pending ? "Deploying…" : "Deploy branch"}
        </Button>
      </form>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
