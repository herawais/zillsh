import type { ReactNode } from "react";
import { PageBar, type PageBarProps } from "./page-bar";
import { PageIntro } from "./page-intro";

/**
 * The Form page template (New team, New instance, Add server): the page bar,
 * a short intro with the page's heading, then the form's FormSections and its
 * FormFooter in `children`.
 */
export function FormPage({
  bar,
  title,
  description,
  children,
}: {
  bar: PageBarProps;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <PageBar {...bar} heading={false} />
      <PageIntro title={title} description={description} />
      {children}
    </div>
  );
}
