/** The CRM's `Badge` at 12 px (the shared one is 11 px and not ours to change): same props, same tones. */
import type { ComponentProps } from "react";
import { Badge as BadgeBase } from "../../../ui";

export function Badge(props: ComponentProps<typeof BadgeBase>) {
  return <span className="contents [&>span]:text-xs"><BadgeBase {...props} /></span>;
}
