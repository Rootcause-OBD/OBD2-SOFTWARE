import { nrcText } from "@obd2/core/diag";

interface SessionReply {
  positive: boolean;
  nrc?: { code: number; name?: string } | null;
}

export interface SessionExit {
  ok: boolean;
  outcome: "response" | "refused" | "logged";
  message: string;
  nrc?: number;
}

/** Only a positive ECU response confirms return to the default session. */
export async function confirmSessionExit(send: () => Promise<SessionReply>): Promise<SessionExit> {
  try {
    const reply = await send();
    if (reply.positive) {
      return { ok: true, outcome: "response", message: "The module confirmed its default session." };
    }
    return {
      ok: false,
      outcome: "refused",
      nrc: reply.nrc?.code,
      message: `Return to default session was refused: ${nrcText(reply.nrc?.code ?? 0x10, reply.nrc?.name)}. Verify the module's state before continuing.`,
    };
  } catch (error) {
    return {
      ok: false,
      outcome: "logged",
      message: `Return to default session was not confirmed: ${error instanceof Error ? error.message : String(error)}. Verify the module's state before continuing.`,
    };
  }
}
