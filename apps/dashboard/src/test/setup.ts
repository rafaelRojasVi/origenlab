import { afterEach } from "vitest";
import { noteWrite } from "../api/operatorClient";
import { resetSegUi } from "../crm/segStore";
import { clearResourceCache } from "../crm/useResource";

// Pages remember their last answer per signed-in operator (`useResource`). Tests render many
// pages as the same invented operator, so each test starts with that memory empty — and so does
// «Seguimiento»'s screen memory (open forms, drafts: `segStore`). `noteWrite` also forgets the GETs
// still on the wire, which a test must not hand to the next one.
afterEach(() => {
  noteWrite();
  clearResourceCache();
  resetSegUi();
});
