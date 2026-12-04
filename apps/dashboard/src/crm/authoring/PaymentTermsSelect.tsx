/**
 * «Condición de pago» and «Entrega estimada» of a case (`set-case-payment-terms`): what the finance
 * calendar needs to say when each cobro is expected. Both are saved together with «Guardar»; the API
 * stays the authority (a refusal is shown in Spanish, a stale version refetches the case).
 */
import { useRef, useState } from "react";
import { OperatorApiError } from "../../api/operatorClient";
import { caseRefusalText, isStaleRefusal, newCaseCommandKey, setCasePaymentTerms, useMayRunCaseCommands } from "../caseCommands";
import type { OpportunityCardData } from "../crmTypes";
import { DEFAULT_PAYMENT_TERMS, PAYMENT_TERMS, PAYMENT_TERMS_LABEL } from "../paymentTerms";
import { Button, FormField, SelectInput, TextInput, WRITE_DISABLED_REASON, toast } from "../ui";

export function PaymentTermsSelect({ card, onChanged }: { card: OpportunityCardData; onChanged: () => void }) {
  const mayDecide = useMayRunCaseCommands();
  const hasVersion = typeof card.version === "number";
  const currentTerms = card.payment_terms ?? DEFAULT_PAYMENT_TERMS;
  const currentDelivery = card.expected_delivery_on ?? "";
  const [terms, setTerms] = useState<string | undefined>(undefined);
  const [delivery, setDelivery] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newCaseCommandKey());

  const shownTerms = terms ?? currentTerms;
  const shownDelivery = delivery ?? currentDelivery;
  const changed = shownTerms !== currentTerms || shownDelivery !== currentDelivery;
  const reason = !mayDecide ? WRITE_DISABLED_REASON : !hasVersion ? "El API no informó la versión del caso" : null;

  async function save() {
    if (!changed || busy || !hasVersion) return;
    setBusy(true);
    setError(null);
    try {
      await setCasePaymentTerms(
        {
          opportunity_id: card.opportunity_id,
          opportunity_version: card.version as number,
          payment_terms: shownTerms,
          expected_delivery_on: shownDelivery || null,
        },
        key.current,
      );
      key.current = newCaseCommandKey();
      toast("Condición de pago guardada.");
      setTerms(undefined);
      setDelivery(undefined);
      onChanged();
    } catch (err) {
      // A definite refusal frees the key; a lost connection keeps it, so a retry cannot record twice.
      if (err instanceof OperatorApiError) key.current = newCaseCommandKey();
      setError(caseRefusalText(err));
      if (isStaleRefusal(err)) onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2" data-testid="payment-terms-select">
      <FormField label="Condición de pago" htmlFor="case-payment-terms" hint={reason ?? "Dice cuándo esperamos cobrar en el Calendario de Finanzas."}>
        <SelectInput
          id="case-payment-terms"
          value={shownTerms}
          onChange={(v) => {
            setError(null);
            setTerms(v);
          }}
          options={PAYMENT_TERMS.map((t) => ({ value: t, label: PAYMENT_TERMS_LABEL[t] }))}
          disabled={reason !== null || busy}
        />
      </FormField>
      <FormField label="Entrega estimada" htmlFor="case-expected-delivery">
        <TextInput
          id="case-expected-delivery"
          type="date"
          value={shownDelivery}
          onChange={(v) => {
            setError(null);
            setDelivery(v);
          }}
          disabled={reason !== null || busy}
        />
      </FormField>
      {changed ? (
        <div className="flex justify-end">
          <Button variant="primary" onClick={save} busy={busy} busyLabel="Guardando…">
            Guardar condición de pago
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-[11px] text-bad">
          {error}
        </p>
      ) : null}
    </div>
  );
}
