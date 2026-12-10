import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { PageSkeleton, SectionSkeleton } from "./page-skeleton";

afterEach(cleanup);

const classes = (element: Element) => [element, ...element.querySelectorAll("*")].flatMap((el) => [...el.classList]);

test("PageSkeleton and SectionSkeleton take the page's full width", () => {
  for (const skeleton of [<PageSkeleton key="page" />, <SectionSkeleton key="section" />]) {
    const { container, unmount } = render(skeleton);
    const root = container.firstElementChild!;
    expect(root.getAttribute("aria-busy")).toBe("true");
    expect(root.classList.contains("w-full")).toBe(true);
    expect(classes(root).filter((name) => name.includes("max-w"))).toEqual([]);
    unmount();
  }
});
