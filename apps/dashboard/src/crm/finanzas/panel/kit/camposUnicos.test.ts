import { describe, expect, it } from "vitest";

/** Every amount and every date of the section goes through `MontoInput` / `FechaInput` (one reading, one way to refuse): no raw date or number boxes, no second amount reader. */
const fuentes = import.meta.glob("../**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const propios = Object.entries(fuentes).filter(([ruta]) => !/\.test\.tsx$/.test(ruta) && !ruta.endsWith("/kit/FechaInput.tsx"));

describe("one amount box and one date box", () => {
  it("finds the section's sources", () => expect(propios.length).toBeGreaterThan(40));
  it.each([["type=\"date\""], ["type=\"number\""], ["amountEcho"], ["<DayInput"]])("no file of the panel uses %s", (texto) => {
    expect(propios.filter(([, s]) => s.includes(texto)).map(([r]) => r)).toEqual([]);
  });
});
