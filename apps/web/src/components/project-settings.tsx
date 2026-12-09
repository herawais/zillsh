"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { CopyField } from "@/components/copy-field";
import { DangerZone } from "@/components/kit/danger-zone";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { RemoveProjectDialog } from "@/components/remove-project-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Project = Pick<
  components["schemas"]["ProjectDto"],
  "id" | "name" | "gitUrl" | "odooVersion" | "deployKey" | "webhookUrl"
>;

/**
 * A project's Settings tab: its name and repository, what Zillsh needs added to
 * the repository, and removing the project. Owners and admins change them;
 * developers see them.
 */
export function ProjectSettings({
  teamId,
  project,
  serverName,
  canEdit,
}: {
  teamId: string;
  project: Project;
  serverName: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty, reset, markSaved } = useDirtyForm();
  const save = useApiCall();
  const [saved, setSaved] = useState(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = { name: String(data.get("name")).trim(), gitUrl: String(data.get("gitUrl")).trim() };
    setSaved(false);
    save.run(
      () => api.PATCH("/teams/{teamId}/projects/{projectId}", { params: { path: { teamId, projectId: project.id } }, body }),
      () => {
        markSaved();
        setSaved(true);
        router.refresh(); // the header shows the new name and repository
      },
    );
  }

  return (
    <div className="flex w-full max-w-[720px] flex-col gap-5">
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-5">
        {save.error && (
          <Alert variant="destructive">
            <AlertDescription>{save.error}</AlertDescription>
          </Alert>
        )}
        {saved && !dirty && (
          <Alert>
            <AlertDescription>Saved.</AlertDescription>
          </Alert>
        )}
        <FormSection title="General" description="The project's name and where its code comes from.">
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
            <Input id={`${id}-name`} name="name" defaultValue={project.name} required maxLength={64} disabled={!canEdit} />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-repo`}>Repository</FieldLabel>
            <Input
              id={`${id}-repo`}
              name="gitUrl"
              defaultValue={project.gitUrl}
              required
              className="font-mono"
              spellCheck={false}
              disabled={!canEdit}
              aria-describedby={`${id}-repo-hint`}
            />
            <FieldDescription id={`${id}-repo-hint`}>
              SSH uses the deploy key below; HTTPS works for public repositories. The next build uses it.
            </FieldDescription>
          </Field>
          <div className="grid gap-[18px] sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor={`${id}-odoo`}>Odoo version</FieldLabel>
              <NativeSelect id={`${id}-odoo`} disabled aria-describedby={`${id}-fixed`}>
                <NativeSelectOption>{project.odooVersion}</NativeSelectOption>
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-server`}>Server</FieldLabel>
              <NativeSelect id={`${id}-server`} disabled aria-describedby={`${id}-fixed`}>
                <NativeSelectOption>{serverName}</NativeSelectOption>
              </NativeSelect>
            </Field>
            <FieldDescription id={`${id}-fixed`} className="sm:col-span-2">
              Both are set when the project is created: its instances are built for them.
            </FieldDescription>
          </div>
        </FormSection>
        <FormSection
          title="Git access"
          description="Add the deploy key to your git host as a read-only key, and the webhook so that pushes build."
        >
          <CopyField label="Deploy key" value={project.deployKey} />
          <div className="flex flex-col gap-2">
            <CopyField label="Webhook URL" value={project.webhookUrl} />
            <p className="text-[13px] text-muted-foreground">Its secret was shown once, when the project was created.</p>
          </div>
        </FormSection>
        {canEdit ? (
          <FormFooter dirty={dirty} saving={save.pending} onCancel={reset} />
        ) : (
          <p className="text-muted-foreground">Only owners and admins can change this project&apos;s settings.</p>
        )}
      </form>

      {canEdit && (
        <DangerZone
          items={[
            {
              title: "Remove project",
              description: `Removes ${project.name} from Zillsh. Remove its branches with instances first.`,
              action: <RemoveProjectDialog teamId={teamId} project={project} trigger="Remove project…" />,
            },
          ]}
        />
      )}
    </div>
  );
}
