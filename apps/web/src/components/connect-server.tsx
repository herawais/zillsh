"use client";

import { useState } from "react";
import { CopyField } from "@/components/copy-field";
import { FormSection } from "@/components/kit/form-section";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Server = components["schemas"]["ServerDto"];
export type Run = components["schemas"]["RunDto"];

/** Zillsh's public key for the server, and the command that installs it. */
export function InstallKey({ server }: { server: Server }) {
  const command = `mkdir -p ~/.ssh && chmod 700 ~/.ssh && echo '${server.publicKey}' >> ~/.ssh/authorized_keys`;
  return (
    <div className="flex flex-col gap-4">
      <CopyField label="Zillsh's public key" value={server.publicKey} />
      <CopyField label="Command that installs it" value={command} />
      <p className="text-xs text-muted-foreground">
        Run the command on {server.host} as {server.user}. Zillsh made this key for this server
        only.
      </p>
    </div>
  );
}

/**
 * Steps 3 and 4 of adding a server: show the host key the server offers, then
 * trust it and start the bootstrap.
 */
export function ConnectServer({
  teamId,
  server,
  onBootstrapped,
}: {
  teamId: string;
  server: Server;
  onBootstrapped: (run: Run) => void;
}) {
  const hydrated = useHydrated();
  const scan = useApiCall();
  const bootstrap = useApiCall();
  const [fingerprint, setFingerprint] = useState<string>();
  const path = { teamId, serverId: server.id };

  return (
    <>
      <FormSection
        title="Check the connection"
        description={<>Zillsh asks {server.host} for its host key, so you can confirm it is your server.</>}
      >
        <Button
          className="self-start"
          variant={fingerprint ? "outline" : "default"}
          disabled={!hydrated || scan.pending}
          onClick={() =>
            scan.run(
              () => api.POST("/teams/{teamId}/servers/{serverId}/host-key/scan", { params: { path } }),
              (key) => setFingerprint(key.fingerprint),
            )
          }
        >
          {scan.pending ? "Checking…" : "Check connection"}
        </Button>
        {scan.error && (
          <Alert variant="destructive">
            <AlertDescription>{scan.error}</AlertDescription>
          </Alert>
        )}
        {fingerprint && (
          <>
            <CopyField label="Host key fingerprint" value={fingerprint} />
            <p className="text-xs text-muted-foreground">
              To confirm it, run{" "}
              <code className="font-mono">ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>{" "}
              on the server: it must show the same fingerprint.
            </p>
          </>
        )}
      </FormSection>

      {fingerprint && (
        <FormSection
          title="Trust and bootstrap"
          description="From now on Zillsh connects only while the server offers this host key. Bootstrapping installs what Odoo needs and takes a few minutes."
        >
          <Button
            className="self-start"
            disabled={!hydrated || bootstrap.pending}
            onClick={() =>
              bootstrap.run(
                () =>
                  api.POST("/teams/{teamId}/servers/{serverId}/bootstrap", {
                    params: { path },
                    body: { fingerprint },
                  }),
                onBootstrapped,
              )
            }
          >
            {bootstrap.pending ? "Starting…" : "Trust and bootstrap"}
          </Button>
          {bootstrap.error && (
            <Alert variant="destructive">
              <AlertDescription>{bootstrap.error}</AlertDescription>
            </Alert>
          )}
        </FormSection>
      )}
    </>
  );
}
