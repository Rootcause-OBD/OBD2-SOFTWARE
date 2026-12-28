import { bytesOf, dtcText, parseVin } from "@obd2/core/diag";
import { decodeMode01, decodeReadiness, PIDS, type PidValue, type Readiness } from "@obd2/core/obd-pids";
import { EdgeRequestError } from "@/lib/edge-client";
import { emissionsAddress, type DiagFn } from "@/lib/scan";
import type { BusProtocol } from "@/types/edge-protocol";

/** The connection's protocol: a 29-bit vehicle answers only on 29-bit ids. */
type Bus = BusProtocol | null | undefined;

export type ObdOutcome<T> =
  | { status: "ok"; value: T }
  | { status: "not_supported" }
  | { status: "failed"; reason: string };

/** Functional OBD (ISO 15765-4 0x7DF). J1850/K-line ELM has no 0x7E0 header. */
export const ENGINE_TX = 0x7df;
export const ENGINE_RX = 0x7e8;

function hexClean(hex: string): string {
  return hex.replace(/[^0-9a-fA-F]/g, "");
}

async function obdBytes(diag: DiagFn, payloadHex: string, bus: Bus, timeoutMs = 25_000): Promise<ObdOutcome<number[]>> {
  const engine = emissionsAddress(bus);
  const address = engine.tx > 0x7ff ? engine : { tx: ENGINE_TX, rx: ENGINE_RX };
  try {
    const res = await diag({
      ...address,
      protocol: "OBD",
      payloadHex,
      timeoutMs,
    });
    if (!res.positive) {
      if (res.nrc?.code === 0x11 || res.nrc?.code === 0x12 || res.nrc?.code === 0x31) {
        return { status: "not_supported" };
      }
      return { status: "failed", reason: res.nrc?.name || "The module refused the request." };
    }
    const b = bytesOf(hexClean(res.response_hex));
    if (b.length === 0) return { status: "failed", reason: "The car's reply was empty." };
    return { status: "ok", value: b };
  } catch (e) {
    if (e instanceof EdgeRequestError && (e.code === "TIMEOUT" || e.code === "CLIENT_TIMEOUT")) {
      return { status: "not_supported" };
    }
    return {
      status: "failed",
      reason: e instanceof EdgeRequestError ? `${e.message} ${e.hint}`.trim() : e instanceof Error ? e.message : String(e),
    };
  }
}

function asciiFrom(bytes: number[]): string {
  return String.fromCharCode(...bytes.filter((c) => c >= 0x20 && c <= 0x7e)).trim();
}

export async function readReadiness(diag: DiagFn, bus?: Bus): Promise<ObdOutcome<Readiness>> {
  const r = await obdBytes(diag, "0101", bus);
  if (r.status !== "ok") return r;
  if (r.value[0] !== 0x41 || r.value[1] !== 0x01 || r.value.length < 6) {
    return { status: "failed", reason: "Readiness reply was too short." };
  }
  return { status: "ok", value: decodeReadiness(r.value.slice(2, 6)) };
}

export async function readEngineVin(diag: DiagFn, bus?: Bus): Promise<ObdOutcome<string>> {
  const r = await obdBytes(diag, "0902", bus);
  if (r.status !== "ok") return r;
  const vin = parseVin(r.value.map((b) => b.toString(16).padStart(2, "0")).join(""));
  return vin
    ? { status: "ok", value: vin }
    : {
        status: "failed",
        reason: "The vehicle answered but didn't report a valid VIN. Type it from the plate.",
      };
}

export async function readCalid(diag: DiagFn, bus?: Bus): Promise<ObdOutcome<string>> {
  const r = await obdBytes(diag, "0904", bus);
  if (r.status !== "ok") return r;
  if (r.value[0] !== 0x49 || r.value[1] !== 0x04) return { status: "not_supported" };
  const text = asciiFrom(r.value.slice(3));
  return text ? { status: "ok", value: text } : { status: "not_supported" };
}

export async function readCvn(diag: DiagFn, bus?: Bus): Promise<ObdOutcome<string>> {
  const r = await obdBytes(diag, "0906", bus);
  if (r.status !== "ok") return r;
  if (r.value[0] !== 0x49 || r.value[1] !== 0x06) return { status: "not_supported" };
  const data = r.value.slice(3);
  if (!data.length) return { status: "not_supported" };
  return { status: "ok", value: data.map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase() };
}

export interface FreezeFrame {
  code: string | null;
  values: PidValue[];
}

export async function readFreezeFrame(diag: DiagFn, bus?: Bus): Promise<ObdOutcome<FreezeFrame>> {
  const first = await obdBytes(diag, "020200", bus);
  if (first.status !== "ok") return first;
  const b = first.value;
  if (b[0] !== 0x42 || b[1] !== 0x02) return { status: "not_supported" };
  const data = b[2] === 0x00 ? b.slice(3) : b.slice(2);
  const hi = data[0] ?? 0;
  const lo = data[1] ?? 0;
  if (hi === 0 && lo === 0) return { status: "not_supported" };
  const values: PidValue[] = [];
  for (const def of PIDS) {
    const pidHex = def.pid.toString(16).padStart(2, "0").toUpperCase();
    const r = await obdBytes(diag, `02${pidHex}00`, bus);
    if (r.status === "failed") return r;
    if (r.status !== "ok") continue;
    if (r.value[0] !== 0x42) continue;
    const rest = r.value[2] === 0x00 ? r.value.slice(3) : r.value.slice(2);
    values.push(...decodeMode01([0x41, r.value[1], ...rest]));
  }
  return { status: "ok", value: { code: dtcText(hi, lo), values } };
}

export function outcomeMessage(r: ObdOutcome<unknown>, empty: string): string {
  if (r.status === "not_supported") return empty;
  if (r.status === "failed") return r.reason;
  return "";
}
