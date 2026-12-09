// Key programming helpers shared with the daemon's rules (apps/edge-daemon/src/immo).

/** The daemon treats the sandbox virtual adapter as the sandbox dongle. */
export function canonicalDeviceId(adapterId: string): string {
  return adapterId === "virtual-sandbox-immo" || adapterId === "RC-DONGLE-SANDBOX" ? "RC-DONGLE-SANDBOX" : adapterId;
}

/** Which virtual adapter simulates which allow-listed profile. */
export function adapterMatchesProfile(adapterId: string, profileId: string): boolean {
  if (adapterId.startsWith("virtual-")) return adapterId.slice("virtual-".length) === profileId;
  return true; // Real dongles: the cloud and daemon check the device binding.
}

export const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;

export const OPERATION_LABEL: Record<string, string> = {
  add_key_onboard: "Add a key (on-board learn)",
};

export const IMMO_SESSION_KEY = "rootcause.immoSession";

/** What the technician fills in before key work; the API checks it again. */
export interface OwnerForm {
  owner_name: string;
  owner_contact: string;
  authorised_by: string;
  ownership_proof: string;
  ownership_proof_note: string;
  photo_id_sighted: boolean;
  declared: boolean;
}

export const EMPTY_OWNER_FORM: OwnerForm = {
  owner_name: "",
  owner_contact: "",
  authorised_by: "OWNER",
  ownership_proof: "",
  ownership_proof_note: "",
  photo_id_sighted: false,
  declared: false,
};

/** The first thing stopping the owner authorisation from being recorded, if any. */
export function ownerFormProblem(f: OwnerForm): string | null {
  if (f.owner_name.trim().length < 2) return "Enter the name of the owner, or of the person authorising for them.";
  if (!f.authorised_by) return "Say whether the owner or their agent authorised the work.";
  if (!f.ownership_proof) return "Choose the proof of ownership you sighted.";
  if (f.ownership_proof === "OTHER" && f.ownership_proof_note.trim().length < 3) return "Describe the proof of ownership you sighted.";
  if (!f.photo_id_sighted) return "Sight the photo ID of the person authorising the work.";
  if (!f.declared) return "Tick the declaration.";
  return null;
}
