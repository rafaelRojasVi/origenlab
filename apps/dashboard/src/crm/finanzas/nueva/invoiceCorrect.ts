/**
 * «Corregir» a client payment: the API has no edit in place, so it is «quitar ese pago» and then «registrar el correcto»,
 * run as one user action. If the second step fails the invoice stays visibly unpaid and the answer says so.
 */
export type Correction = { ok: true } | { ok: false; step: 1 | 2; error: unknown };

export async function correctPayment(steps: { unpay: () => Promise<unknown>; versionNow: () => Promise<number>; pay: (version: number) => Promise<unknown> }): Promise<Correction> {
  try { await steps.unpay(); } catch (error) { return { ok: false, step: 1, error }; }
  try { await steps.pay(await steps.versionNow()); } catch (error) { return { ok: false, step: 2, error }; }
  return { ok: true };
}
