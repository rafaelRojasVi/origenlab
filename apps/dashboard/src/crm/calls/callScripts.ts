/**
 * «Guion»: what to say per segment (the canvas `Main.dc.html`, clínico text). One opening, the four
 * qualification questions and the close. Never «representante», never a catalogue offer: the call
 * is to learn what the lab needs and who decides, not to read a price list.
 */
export interface CallScript {
  opening: string;
  questions: string[];
  close: string;
}

const QUESTIONS = [
  "¿Qué equipo les está dando problemas o piensan renovar?",
  "¿Tienen presupuesto este año? ¿Depende de un ciclo o licitación?",
  "¿Para cuándo lo necesitan?",
  "¿Quién aprueba la compra?",
];
const CLOSE = "Cierre: pedir nombre, cargo y correo de quien decide.";

const opening = (who: string) =>
  `«Buenos días, le habla [su nombre] de OrigenLab. Importamos directamente equipos de laboratorio. ${who}»`;

export const CALL_SCRIPTS: Record<string, CallScript> = {
  clinico: { opening: opening("¿Con quién puedo hablar sobre los equipos del laboratorio?"), questions: QUESTIONS, close: CLOSE },
  agua_ambiente: { opening: opening("¿Con quién puedo hablar sobre los equipos de análisis de agua y muestreo?"), questions: QUESTIONS, close: CLOSE },
  alimentos_agro: { opening: opening("¿Con quién puedo hablar sobre los equipos del laboratorio de calidad?"), questions: QUESTIONS, close: CLOSE },
  pesca_acuicultura: { opening: opening("¿Con quién puedo hablar sobre los equipos del laboratorio de la planta o del centro de cultivo?"), questions: QUESTIONS, close: CLOSE },
  mineria: { opening: opening("¿Con quién puedo hablar sobre los equipos del laboratorio químico o metalúrgico?"), questions: QUESTIONS, close: CLOSE },
  investigacion_universidad: {
    opening: opening("¿Con quién puedo hablar sobre los equipos del laboratorio o de un proyecto con fondos?"),
    questions: [QUESTIONS[0], "¿La compra va con un proyecto o fondo? ¿Cuándo se rinde?", QUESTIONS[2], QUESTIONS[3]],
    close: CLOSE,
  },
  industria_quimica_farma: { opening: opening("¿Con quién puedo hablar sobre los equipos del laboratorio de control de calidad?"), questions: QUESTIONS, close: CLOSE },
  apr_cooperativa: { opening: opening("¿Con quién puedo hablar sobre los equipos para medir la calidad del agua?"), questions: QUESTIONS, close: CLOSE },
  otro: { opening: opening("¿Con quién puedo hablar sobre los equipos del laboratorio?"), questions: QUESTIONS, close: CLOSE },
};

export const scriptFor = (segment: string | null): CallScript => CALL_SCRIPTS[segment ?? "otro"] ?? CALL_SCRIPTS.otro;
