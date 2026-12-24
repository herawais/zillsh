"use client";

import { Mail as MailIcon, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useState, useTransition } from "react";
import { EmptyState } from "@/components/kit/empty-state";
import { listCard } from "@/components/kit/surface";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";

type MailSummary = components["schemas"]["MailSummaryDto"];
type Mail = components["schemas"]["MailDto"];

const when = (date: string | null) =>
  date
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(date))
    : "Unknown";

/** The mail the instance sent, caught by its server's or the cluster's mail catcher (docs/api/web-shell.md). */
export function InstanceMail({
  teamId,
  instanceId,
  cluster = false,
}: {
  teamId: string;
  instanceId: string;
  /** In the cluster, whose catcher keeps less. For its words alone. */
  cluster?: boolean;
}) {
  const hydrated = useHydrated();
  const [mails, setMails] = useState<MailSummary[]>();
  const [listError, setListError] = useState<string>();
  const [refreshing, startRefresh] = useTransition();
  const [message, setMessage] = useState<Mail>();
  const [messageError, setMessageError] = useState<string>();
  const [opening, startOpening] = useTransition();

  const load = useCallback(
    () =>
      api
        .GET("/teams/{teamId}/instances/{instanceId}/mail", { params: { path: { teamId, instanceId } } })
        .catch(() => undefined)
        .then((result) => {
          if (result?.data) {
            setMails(result.data);
            setListError(undefined);
          } else {
            setListError(result ? apiErrorMessage(result.error) : "The dashboard cannot be reached.");
          }
        }),
    [teamId, instanceId],
  );

  useEffect(() => {
    load();
  }, [load]);

  function open(messageId: string) {
    startOpening(async () => {
      const result = await api
        .GET("/teams/{teamId}/instances/{instanceId}/mail/{messageId}", {
          params: { path: { teamId, instanceId, messageId } },
        })
        .catch(() => undefined);
      if (result?.data) {
        setMessage(result.data);
        setMessageError(undefined);
      } else {
        setMessageError(result ? apiErrorMessage(result.error) : "The dashboard cannot be reached.");
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-[1_1_16rem] text-muted-foreground">
          Mail this instance sends is caught here instead of being delivered.
          {cluster &&
            " The cluster keeps the newest 500 of all its instances, until its mail catcher is replaced."}
        </p>
        <Button
          variant="outline"
          disabled={!hydrated || refreshing}
          onClick={() => startRefresh(load)}
        >
          <RefreshCw className={refreshing ? "animate-spin" : undefined} />
          Refresh
        </Button>
      </div>
      {listError && (
        <Alert variant="destructive">
          <AlertDescription>{listError}</AlertDescription>
        </Alert>
      )}
      {mails === undefined ? (
        !listError && <p className="text-muted-foreground">Loading the mail…</p>
      ) : mails.length === 0 ? (
        <div className={listCard}>
          <EmptyState icon={MailIcon}>No mail yet.</EmptyState>
        </div>
      ) : (
        <Table containerClassName={listCard}>
          <TableHeader>
            <TableRow>
              <TableHead>Subject</TableHead>
              <TableHead>From</TableHead>
              <TableHead>To</TableHead>
              <TableHead>Received</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {mails.map((mail) => (
              <TableRow key={mail.id} data-state={message?.id === mail.id ? "selected" : undefined}>
                <TableCell className="max-w-64 truncate">
                  <button
                    type="button"
                    disabled={!hydrated || opening}
                    onClick={() => open(mail.id)}
                    className="text-left font-medium underline-offset-4 hover:underline"
                  >
                    {mail.subject || "(no subject)"}
                  </button>
                </TableCell>
                <TableCell className="max-w-48 truncate">{mail.from}</TableCell>
                <TableCell className="max-w-48 truncate">{mail.to.join(", ")}</TableCell>
                <TableCell className="whitespace-nowrap">{when(mail.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {messageError && (
        <Alert variant="destructive">
          <AlertDescription>{messageError}</AlertDescription>
        </Alert>
      )}
      {message && <MailMessage key={message.id} mail={message} />}
    </div>
  );
}

/**
 * The document the message's HTML is shown in. The frame is sandboxed without
 * scripts or same-origin, and this policy keeps it from loading anything over the
 * network or posting a form. Links target a new window, which the sandbox refuses,
 * so clicking one opens nothing.
 */
export function mailDocument(html: string) {
  return (
    "<!doctype html>" +
    '<meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'">` +
    '<meta name="color-scheme" content="light">' +
    '<base target="_blank">' +
    html
  );
}

/** One message: its headers, and its HTML in a sandboxed frame or its text. */
function MailMessage({ mail }: { mail: Mail }) {
  const id = useId();
  const subject = mail.subject || "(no subject)";
  const text = (
    <pre className="max-h-[32rem] overflow-auto rounded-lg border bg-rail p-3 font-mono text-mono whitespace-pre-wrap">
      {mail.text || "This message has no text part."}
    </pre>
  );

  return (
    <article aria-labelledby={`${id}-subject`} className="flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs">
      <h3 id={`${id}-subject`} className="text-emphasis font-semibold">
        {subject}
      </h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        <dt className="text-muted-foreground">From</dt>
        <dd className="break-all">{mail.from}</dd>
        <dt className="text-muted-foreground">To</dt>
        <dd className="break-all">{mail.to.join(", ")}</dd>
        <dt className="text-muted-foreground">Date</dt>
        <dd>{when(mail.date)}</dd>
      </dl>
      {mail.html ? (
        <Tabs defaultValue="html">
          <TabsList variant="line" aria-label="Show the message as">
            <TabsTrigger value="html">HTML</TabsTrigger>
            <TabsTrigger value="text">Text</TabsTrigger>
          </TabsList>
          <TabsContent value="html">
            {/* Untrusted HTML: never in the dashboard's own DOM, only in this frame. */}
            <iframe
              sandbox=""
              srcDoc={mailDocument(mail.html)}
              title={`Message: ${subject}`}
              className="h-[32rem] w-full rounded-lg border"
            />
          </TabsContent>
          <TabsContent value="text">{text}</TabsContent>
        </Tabs>
      ) : (
        text
      )}
    </article>
  );
}
