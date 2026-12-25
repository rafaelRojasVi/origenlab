/**
 * Usage: `<EstBadge kind="estimado" />`. kind: real ✓ · estimado (dashed, «≈ estimado») · falta ! · vencido ✕.
 * Always glyph + word, never colour alone. `children` replaces the word («falta el costo»).
 */
import type { ReactNode } from "react";
import { Badge } from "../../../ui";

export type EstKind = "real" | "estimado" | "falta" | "vencido";

export function EstBadge({ kind, children }: { kind: EstKind; children?: ReactNode }) {
  if (kind === "estimado") {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-dashed border-line-strong bg-canvas-raised px-1.5 py-px text-[11px] font-medium leading-4 text-ink-muted">
        <span aria-hidden="true">≈</span>
        {children ?? "estimado"}
      </span>
    );
  }
  const tone = kind === "real" ? "good" : kind === "falta" ? "warn" : "bad";
  return <Badge tone={tone}>{children ?? kind}</Badge>;
}
