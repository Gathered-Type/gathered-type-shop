import { notFound } from "next/navigation";
// Any other address inside a shop shows the shop's own missing page rather
// than the framework's default.
export default function Missing() {
  notFound();
}
