/** «Cuenta» on the organisation page: people by buying role, what is missing, and the latest call's qualification. */
import "@testing-library/jest-dom";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { NoteRow, OrgPersonRow } from "../authoring/crmAuthoringApi";
import { AccountSections } from "./AccountSections";

const person = (over: Partial<OrgPersonRow> = {}): OrgPersonRow => ({
  person_id: "p1", display_name: "Persona Ficticia", role_title: "Jefa de laboratorio", valid_from: null, valid_to: null,
  affiliation_id: "a1", buyer_roles: ["technical"], ...over,
});
const call = (over: Partial<NoteRow> = {}): NoteRow => ({
  id: "n1", root_note_id: "n1", revision_no: 1, body: "Llamada ficticia", author_operator_id: "op", author_name: "Ventas",
  created_at: "2026-12-19T13:00:00Z", status: "active", archived_at: null, archive_reason: null, version: 1, is_latest: true,
  note_kind: "llamada", call_outcome: "interesado", occurred_at: null, call_next_at: null, call_reason: null,
  qualification: { necesidad: { valor: "si", nota: "Balanza analítica" }, quien_decide: { valor: "nose", nota: "" } }, ...over,
});

describe("AccountSections", () => {
  it("lista cada rol de compra con su persona y dice qué falta", () => {
    render(<AccountSections people={[person()]} notes={[call()]} />);
    const roles = screen.getByRole("list", { name: "Personas y su rol" });
    expect(within(roles).getByText("Jefe/a de laboratorio").closest("li")).toHaveTextContent("Persona Ficticia");
    expect(within(roles).getByText("Compras").closest("li")).toHaveTextContent("Falta");
    expect(screen.getByText("Falta quién decide la compra.")).toBeInTheDocument();
  });

  it("muestra la calificación de la última llamada", () => {
    render(<AccountSections people={[]} notes={[call({ id: "old", created_at: "2026-12-01T13:00:00Z",
      qualification: { necesidad: { valor: "no", nota: "" }, quien_decide: { valor: "no", nota: "" } } }), call()]} />);
    const q = screen.getByRole("list", { name: "Calificación" });
    expect(within(q).getByText("Necesidad").closest("li")).toHaveTextContent("Sí · Balanza analítica");
    expect(within(q).getByText("Quién decide").closest("li")).toHaveTextContent("No sé");
    expect(within(q).getByText("Plazo").closest("li")).toHaveTextContent("Sin respuesta");
  });

  it("una nota corregida no cuenta: solo la última revisión", () => {
    render(<AccountSections people={[]} notes={[call({ id: "rev1", is_latest: false, created_at: "2026-12-20T13:00:00Z",
      qualification: { necesidad: { valor: "no", nota: "" }, quien_decide: { valor: "no", nota: "" } } }), call()]} />);
    expect(within(screen.getByRole("list", { name: "Calificación" })).getByText("Necesidad").closest("li")).toHaveTextContent("Sí");
  });

  it("sin llamadas no inventa una calificación", () => {
    render(<AccountSections people={[]} notes={[]} />);
    expect(screen.getByText("Aún no hay una llamada con calificación.")).toBeInTheDocument();
  });
});
