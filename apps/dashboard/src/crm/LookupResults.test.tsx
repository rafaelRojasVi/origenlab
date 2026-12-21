/** «¿Ya lo tenemos?»: an organisation finding opens «Llamadas» (or «Cuenta» once in the CRM), not «Prospectos». */
import "@testing-library/jest-dom";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LookupResults } from "./LookupResults";
import type { LookupResult } from "./lookup";

const F = "11111111-1111-4111-8111-111111111111";
const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const result = (prospects: LookupResult["prospects"]): LookupResult => ({
  query: "ficticio", kind: "name", found: true, people: [], organizations: [], addresses: [], mail: null, controls: [], prospects,
});

describe("LookupResults: organisation findings", () => {
  it("links an organisation finding to its «Llamadas» card", () => {
    render(<LookupResults result={result([{ finding_id: F, person_name: null, organization_name: "Instituto Ficticio", kind: "organizacion", organization_id: null }])} onOpenProspect={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Instituto Ficticio" })).toHaveAttribute("href", `#/ventas/llamadas/${F}`);
  });

  it("links a promoted one to its account", () => {
    render(<LookupResults result={result([{ finding_id: F, person_name: null, organization_name: "Instituto Ficticio", kind: "organizacion", organization_id: ORG }])} />);
    expect(screen.getByRole("link", { name: "Instituto Ficticio" })).toHaveAttribute("href", `#/ventas/clientes/${ORG}`);
  });
});
