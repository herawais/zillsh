import { notFound } from "next/navigation";

// Any team URL no page matches: the team's own not-found page, inside the app's header.
export default function MissingPage(): never {
  notFound();
}
