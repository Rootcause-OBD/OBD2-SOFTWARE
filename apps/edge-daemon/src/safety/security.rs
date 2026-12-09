//! Security-sensitive operations (`packages/schemas/security_policy.json`).
//!
//! The safety interlock ([`super::interlock`]) decides *when* a request that
//! changes the vehicle may go out (stationary, hold-to-confirm, battery). This
//! module decides *whether this technician may send it at all*: SecurityAccess,
//! key routines, immobilizer identifier writes, flashing and memory access.
//!
//! - Every request is classified from its bytes and its target module, never
//!   from the protocol label the client chose: on the wire an "OBD" request
//!   starting `27` is SecurityAccess like any other.
//! - Deny by default. A service that is not on the read allow-list, the gated
//!   list in `safety_policy.json` or this policy is refused.
//! - The daemon does not know the make of a real vehicle, so a target is
//!   classified across every family in `module_catalog.json`: one family naming
//!   an id as a body/gateway/immobilizer module is enough to treat it as one,
//!   and an id no family names is treated as possibly holding immobilizer data.
//!
//! This module only restricts. It contains no seed/key algorithm, PIN or
//! key-data location, and no way around an ECU's own protection.

use std::{collections::HashMap, sync::OnceLock};

use serde::Deserialize;

/// Embedded policy (`packages/schemas/security_policy.json`).
pub const SECURITY_POLICY_JSON: &str =
    include_str!("../../../../packages/schemas/security_policy.json");
pub const SECURITY_POLICY_SCHEMA_JSON: &str =
    include_str!("../../../../packages/schemas/security_policy.schema.json");
/// Module ids per make family (`packages/schemas/module_catalog.json`).
pub const MODULE_CATALOG_JSON: &str =
    include_str!("../../../../packages/schemas/module_catalog.json");

/// BMW D-CAN tester id: every BMW module shares it, so those match on the id pair.
const BMW_TESTER: u32 = 0x6F1;

/// What a request is, for authorisation.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SecurityClass {
    /// Read-only, on the allow-list.
    Read,
    /// Changes the vehicle; the interlock's tier rules apply as before.
    Standard,
    /// Security access, flashing or memory access on a module that cannot
    /// hold immobilizer data: needs a Workshop or Fleet lease.
    Programming { what: String },
    /// Touches immobilizer or key data: needs a bound immobilizer lease.
    Immo { what: String },
    /// Never sent.
    Denied { what: String, reason: String },
    /// Not on any list (deny by default).
    Unclassified { sid: u8 },
}

impl SecurityClass {
    pub fn label(&self) -> &'static str {
        match self {
            Self::Read => "READ",
            Self::Standard => "STANDARD",
            Self::Programming { .. } => "PROGRAMMING",
            Self::Immo { .. } => "IMMO",
            Self::Denied { .. } => "DENIED",
            Self::Unclassified { .. } => "UNCLASSIFIED",
        }
    }
}

/// What the target module may be, from the module catalog.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TargetClass {
    /// The module the session's immobilizer lease names.
    ImmoLeaseEcu,
    /// Some family names this id as a body, gateway or keyless module.
    KeyControl,
    /// Some family names this id as an engine, hybrid, cluster or telematics module.
    ImmoRelevant,
    /// Known, and no family gives it a role that can hold immobilizer data.
    Other,
    /// Not in the catalog: treated as possibly holding immobilizer data.
    Unknown,
}

impl TargetClass {
    pub fn label(self) -> &'static str {
        match self {
            Self::ImmoLeaseEcu => "IMMO_LEASE_ECU",
            Self::KeyControl => "KEY_CONTROL",
            Self::ImmoRelevant => "IMMO_RELEVANT",
            Self::Other => "OTHER",
            Self::Unknown => "UNKNOWN",
        }
    }

    /// Engine, hybrid, cluster, body, gateway, keyless, or unknown.
    fn may_hold_immo_data(self) -> bool {
        !matches!(self, Self::Other)
    }
}

#[derive(Deserialize)]
struct Named {
    service_id: String,
    name: String,
}

#[derive(Deserialize)]
struct Denied {
    service_id: String,
    name: String,
    reason: String,
}

#[derive(Deserialize)]
struct Sub {
    service_id: String,
    sub_function: String,
    #[serde(default)]
    masked: bool,
    name: String,
}

#[derive(Deserialize)]
struct Routine {
    routine_id: String,
    name: String,
}

#[derive(Deserialize)]
struct RoutineRange {
    from: String,
    to: String,
    name: String,
    reason: String,
}

#[derive(Deserialize)]
struct WriteId {
    service_id: String,
    identifier: String,
    name: String,
}

#[derive(Deserialize)]
struct RawPolicy {
    policy_version: String,
    programming_tiers: Vec<String>,
    immo_tiers: Vec<String>,
    key_control_modules: Vec<String>,
    immo_relevant_modules: Vec<String>,
    read_services: Vec<Named>,
    security_access_services: Vec<Named>,
    programming_session_sub_functions: Vec<Sub>,
    flash_services: Vec<Named>,
    memory_read_services: Vec<Named>,
    memory_define_sub_functions: Vec<Sub>,
    flash_routines: Vec<Routine>,
    denied_routine_ranges: Vec<RoutineRange>,
    immo_write_identifiers: Vec<WriteId>,
    denied_services: Vec<Denied>,
}

#[derive(Deserialize)]
struct CatalogModule {
    abbr: String,
    tx: String,
    rx: String,
}

#[derive(Deserialize)]
struct CatalogFamily {
    modules: Vec<CatalogModule>,
}

#[derive(Deserialize)]
struct Catalog {
    families: HashMap<String, CatalogFamily>,
}

fn hex(text: &str) -> u32 {
    u32::from_str_radix(text.trim_start_matches("0x"), 16).expect("policy hex is schema-validated")
}

/// The parsed policy.
pub struct SecurityPolicy {
    pub version: String,
    pub programming_tiers: Vec<String>,
    pub immo_tiers: Vec<String>,
    read: HashMap<u8, String>,
    security_access: HashMap<u8, String>,
    /// (sid, sub, masked, name)
    programming_sessions: Vec<(u8, u8, bool, String)>,
    flash: HashMap<u8, String>,
    memory_read: HashMap<u8, String>,
    memory_define: Vec<(u8, u8, String)>,
    flash_routines: HashMap<u16, String>,
    denied_routines: Vec<(u16, u16, String, String)>,
    immo_writes: Vec<(u8, u32, String)>,
    denied: HashMap<u8, (String, String)>,
    /// Request id -> (key control?, immo relevant?) across every family.
    targets: HashMap<u32, (bool, bool)>,
    /// BMW (tester id, response id) pairs -> (key control?, immo relevant?).
    bmw_targets: HashMap<(u32, u32), (bool, bool)>,
}

pub fn policy() -> &'static SecurityPolicy {
    static POLICY: OnceLock<SecurityPolicy> = OnceLock::new();
    POLICY.get_or_init(|| {
        let raw: RawPolicy =
            serde_json::from_str(SECURITY_POLICY_JSON).expect("security_policy.json parses");
        let catalog: Catalog =
            serde_json::from_str(MODULE_CATALOG_JSON).expect("module_catalog.json parses");
        let byte = |s: &str| hex(s) as u8;
        let mut targets: HashMap<u32, (bool, bool)> = HashMap::new();
        let mut bmw_targets: HashMap<(u32, u32), (bool, bool)> = HashMap::new();
        for family in catalog.families.values() {
            for m in &family.modules {
                let key_control = raw.key_control_modules.contains(&m.abbr);
                let relevant = key_control || raw.immo_relevant_modules.contains(&m.abbr);
                let (tx, rx) = (hex(&m.tx), hex(&m.rx));
                let slot = if tx == BMW_TESTER {
                    bmw_targets.entry((tx, rx)).or_default()
                } else {
                    targets.entry(tx).or_default()
                };
                slot.0 |= key_control;
                slot.1 |= relevant;
            }
        }
        SecurityPolicy {
            version: raw.policy_version,
            programming_tiers: raw.programming_tiers,
            immo_tiers: raw.immo_tiers,
            read: raw
                .read_services
                .into_iter()
                .map(|s| (byte(&s.service_id), s.name))
                .collect(),
            security_access: raw
                .security_access_services
                .into_iter()
                .map(|s| (byte(&s.service_id), s.name))
                .collect(),
            programming_sessions: raw
                .programming_session_sub_functions
                .into_iter()
                .map(|s| (byte(&s.service_id), byte(&s.sub_function), s.masked, s.name))
                .collect(),
            flash: raw
                .flash_services
                .into_iter()
                .map(|s| (byte(&s.service_id), s.name))
                .collect(),
            memory_read: raw
                .memory_read_services
                .into_iter()
                .map(|s| (byte(&s.service_id), s.name))
                .collect(),
            memory_define: raw
                .memory_define_sub_functions
                .into_iter()
                .map(|s| (byte(&s.service_id), byte(&s.sub_function), s.name))
                .collect(),
            flash_routines: raw
                .flash_routines
                .into_iter()
                .map(|r| (hex(&r.routine_id) as u16, r.name))
                .collect(),
            denied_routines: raw
                .denied_routine_ranges
                .into_iter()
                .map(|r| (hex(&r.from) as u16, hex(&r.to) as u16, r.name, r.reason))
                .collect(),
            immo_writes: raw
                .immo_write_identifiers
                .into_iter()
                .map(|w| (byte(&w.service_id), hex(&w.identifier), w.name))
                .collect(),
            denied: raw
                .denied_services
                .into_iter()
                .map(|d| (byte(&d.service_id), (d.name, d.reason)))
                .collect(),
            targets,
            bmw_targets,
        }
    })
}

/// Classifies the module a request goes to.
pub fn target_class(tx: u32, rx: u32, immo_ecu: Option<(u32, u32)>) -> TargetClass {
    if immo_ecu == Some((tx, rx)) {
        return TargetClass::ImmoLeaseEcu;
    }
    let p = policy();
    let found = if tx == BMW_TESTER {
        p.bmw_targets.get(&(tx, rx))
    } else {
        p.targets.get(&tx)
    };
    match found {
        Some((true, _)) => TargetClass::KeyControl,
        Some((false, true)) => TargetClass::ImmoRelevant,
        Some((false, false)) => TargetClass::Other,
        None => TargetClass::Unknown,
    }
}

fn programming_or_denied(target: TargetClass, what: String) -> SecurityClass {
    if target.may_hold_immo_data() {
        SecurityClass::Denied {
            reason: format!(
                "{what} is never sent to a module that may hold immobilizer or key data ({}).",
                target.label()
            ),
            what,
        }
    } else {
        SecurityClass::Programming { what }
    }
}

/// Classifies a request from its bytes and target. `gated` says whether
/// `safety_policy.json` gates this service under any protocol.
pub fn classify(payload: &[u8], target: TargetClass, gated: bool) -> SecurityClass {
    let p = policy();
    let Some(&sid) = payload.first() else {
        return SecurityClass::Unclassified { sid: 0 };
    };
    let sub = payload.get(1).copied();
    if let Some((name, reason)) = p.denied.get(&sid) {
        return SecurityClass::Denied {
            what: format!("{sid:#04X} {name}"),
            reason: reason.clone(),
        };
    }
    if let Some(name) = p.security_access.get(&sid) {
        let what = format!("{sid:#04X} {name}");
        return match target {
            TargetClass::Other => SecurityClass::Programming { what },
            _ => SecurityClass::Immo { what },
        };
    }
    if let Some(sub) = sub {
        if let Some((_, _, _, name)) = p
            .programming_sessions
            .iter()
            .find(|(s, f, masked, _)| *s == sid && *f == if *masked { sub & 0x7F } else { sub })
        {
            let what = format!("{sid:#04X} {name}");
            return match target {
                TargetClass::ImmoLeaseEcu => SecurityClass::Immo { what },
                t => programming_or_denied(t, what),
            };
        }
        if let Some((_, _, name)) = p
            .memory_define
            .iter()
            .find(|(s, f, _)| *s == sid && *f == sub & 0x7F)
        {
            return programming_or_denied(target, format!("{sid:#04X} {name}"));
        }
    }
    if let Some(name) = p.flash.get(&sid).or_else(|| p.memory_read.get(&sid)) {
        return programming_or_denied(target, format!("{sid:#04X} {name}"));
    }
    if sid == 0x31 {
        if let [_, _, hi, lo, ..] = payload {
            let rid = u16::from_be_bytes([*hi, *lo]);
            if let Some(name) = p.flash_routines.get(&rid) {
                return programming_or_denied(target, format!("routine {rid:#06X} {name}"));
            }
            if let Some((_, _, name, reason)) = p
                .denied_routines
                .iter()
                .find(|(from, to, _, _)| (*from..=*to).contains(&rid))
            {
                return SecurityClass::Denied {
                    what: format!("routine {rid:#06X} ({name})"),
                    reason: reason.clone(),
                };
            }
        }
        return match target {
            TargetClass::ImmoLeaseEcu | TargetClass::KeyControl => SecurityClass::Immo {
                what: format!(
                    "{sid:#04X} RoutineControl on a {} module",
                    target_noun(target)
                ),
            },
            _ => SecurityClass::Standard,
        };
    }
    if let Some((_, _, name)) = p.immo_writes.iter().find(|(s, id, _)| {
        *s == sid
            && match *id {
                id if id > 0xFF => {
                    payload.len() >= 3
                        && u32::from(u16::from_be_bytes([payload[1], payload[2]])) == id
                }
                id => sub.map(u32::from) == Some(id),
            }
    }) {
        return SecurityClass::Immo {
            what: format!("{sid:#04X} write of {name}"),
        };
    }
    if matches!(sid, 0x2E | 0x3B) {
        return match target {
            TargetClass::ImmoLeaseEcu | TargetClass::KeyControl => SecurityClass::Immo {
                what: format!(
                    "{sid:#04X} identifier write on a {} module",
                    target_noun(target)
                ),
            },
            _ => SecurityClass::Standard,
        };
    }
    if gated {
        return SecurityClass::Standard;
    }
    if p.read.contains_key(&sid) {
        return SecurityClass::Read;
    }
    SecurityClass::Unclassified { sid }
}

fn target_noun(target: TargetClass) -> &'static str {
    match target {
        TargetClass::ImmoLeaseEcu => "immobilizer",
        TargetClass::KeyControl => "body, gateway or keyless",
        TargetClass::ImmoRelevant => "engine, hybrid, cluster or telematics",
        TargetClass::Other => "chassis or comfort",
        TargetClass::Unknown => "unidentified",
    }
}

/// Parses a VIN from a positive answer to OBD `09 02`, UDS `22 F1 90` or
/// KWP2000 `1A 90`. Only the vehicle's own answer counts as a verified VIN.
pub fn vin_from_response(request: &[u8], response: &[u8]) -> Option<String> {
    let data = match (request, response) {
        ([0x09, 0x02, ..], [0x49, 0x02, rest @ ..]) => rest,
        ([0x22, 0xF1, 0x90, ..], [0x62, 0xF1, 0x90, rest @ ..]) => rest,
        ([0x1A, 0x90, ..], [0x5A, 0x90, rest @ ..]) => rest,
        _ => return None,
    };
    if data.len() < 17 {
        return None;
    }
    let vin = &data[data.len() - 17..];
    let ok = vin.iter().all(|b| {
        b.is_ascii_digit() || (b.is_ascii_uppercase() && !matches!(b, b'I' | b'O' | b'Q'))
    });
    ok.then(|| String::from_utf8_lossy(vin).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PCM: (u32, u32) = (0x7E0, 0x7E8);

    fn class(payload: &[u8], (tx, rx): (u32, u32)) -> SecurityClass {
        let gated = crate::safety::policy::classify_wire(
            crate::protocol::messages::DiagProtocol::Uds,
            payload,
        )
        .is_gated();
        classify(payload, target_class(tx, rx, None), gated)
    }

    #[test]
    fn policy_matches_its_schema() {
        let schema: serde_json::Value = serde_json::from_str(SECURITY_POLICY_SCHEMA_JSON).unwrap();
        let value: serde_json::Value = serde_json::from_str(SECURITY_POLICY_JSON).unwrap();
        let validator = jsonschema::validator_for(&schema).unwrap();
        let errors: Vec<String> = validator
            .iter_errors(&value)
            .map(|e| e.to_string())
            .collect();
        assert!(errors.is_empty(), "{errors:?}");
        assert_eq!(policy().version, "1.0.0");
    }

    #[test]
    fn every_catalog_abbreviation_in_the_policy_exists() {
        let raw: RawPolicy = serde_json::from_str(SECURITY_POLICY_JSON).unwrap();
        let catalog: Catalog = serde_json::from_str(MODULE_CATALOG_JSON).unwrap();
        let known: std::collections::HashSet<&str> = catalog
            .families
            .values()
            .flat_map(|f| f.modules.iter().map(|m| m.abbr.as_str()))
            .collect();
        for abbr in raw
            .key_control_modules
            .iter()
            .chain(&raw.immo_relevant_modules)
        {
            assert!(
                known.contains(abbr.as_str()),
                "{abbr} is not in module_catalog.json"
            );
        }
    }

    #[test]
    fn targets_are_classified_across_every_family() {
        assert_eq!(target_class(0x7E0, 0x7E8, None), TargetClass::ImmoRelevant);
        // Ford BCM, also Mazda BCM.
        assert_eq!(target_class(0x726, 0x72E, None), TargetClass::KeyControl);
        // 0x710 is a Ford chassis module but the VW gateway: the stricter wins.
        assert_eq!(target_class(0x710, 0x718, None), TargetClass::KeyControl);
        // Ford/Mazda ABS: no family gives 0x760 a key or engine role.
        assert_eq!(target_class(0x760, 0x768, None), TargetClass::Other);
        // Functional broadcast and unlisted ids are unknown.
        assert_eq!(target_class(0x7DF, 0x7E8, None), TargetClass::Unknown);
        assert_eq!(target_class(0x7A5, 0x7AD, None), TargetClass::Unknown);
        // BMW matches on the pair: CAS/FEM is key control, DSC is not.
        assert_eq!(target_class(0x6F1, 0x640, None), TargetClass::KeyControl);
        assert_eq!(target_class(0x6F1, 0x629, None), TargetClass::Other);
        assert_eq!(target_class(0x6F1, 0x6AA, None), TargetClass::Unknown);
        assert_eq!(
            target_class(0x7E2, 0x7EA, Some((0x7E2, 0x7EA))),
            TargetClass::ImmoLeaseEcu
        );
    }

    #[test]
    fn security_access_needs_an_immo_lease_unless_the_module_cannot_hold_immo_data() {
        assert!(matches!(
            class(&[0x27, 0x01], PCM),
            SecurityClass::Immo { .. }
        ));
        assert!(matches!(
            class(&[0x27, 0x01], (0x7DF, 0x7E8)),
            SecurityClass::Immo { .. }
        ));
        assert!(matches!(
            class(&[0x29, 0x01], (0x726, 0x72E)),
            SecurityClass::Immo { .. }
        ));
        assert!(matches!(
            class(&[0x27, 0x01], (0x760, 0x768)),
            SecurityClass::Programming { .. }
        ));
    }

    #[test]
    fn flashing_and_memory_access_never_reach_modules_that_may_hold_immo_data() {
        for payload in [
            &[0x34, 0x00, 0x44][..],
            &[0x36, 0x01],
            &[0x37],
            &[0x38, 0x01],
            &[0x3D, 0x14],
            &[0x23, 0x14, 0x00, 0x10, 0x01],
            &[0x35, 0x00],
            &[0x2C, 0x02, 0xF2, 0x00],
            &[0x10, 0x02],
            &[0x10, 0x82],
            &[0x31, 0x01, 0xFF, 0x00],
            &[0x31, 0x01, 0xFF, 0x01],
        ] {
            assert!(
                matches!(class(payload, PCM), SecurityClass::Denied { .. }),
                "{payload:02X?} on the PCM"
            );
            assert!(
                matches!(
                    class(payload, (0x760, 0x768)),
                    SecurityClass::Programming { .. }
                ),
                "{payload:02X?} on ABS"
            );
        }
        // On the immobilizer lease's own module, the programming session needs that lease.
        assert!(matches!(
            classify(&[0x10, 0x02], TargetClass::ImmoLeaseEcu, true),
            SecurityClass::Immo { .. }
        ));
        assert!(matches!(
            classify(&[0x34, 0x00], TargetClass::ImmoLeaseEcu, true),
            SecurityClass::Denied { .. }
        ));
    }

    #[test]
    fn key_routines_and_vin_writes_need_an_immo_lease() {
        assert!(matches!(
            class(&[0x31, 0x01, 0x02, 0x0A], (0x726, 0x72E)),
            SecurityClass::Immo { .. }
        ));
        assert!(matches!(
            class(&[0x2E, 0x01, 0x23, 0x00], (0x726, 0x72E)),
            SecurityClass::Immo { .. }
        ));
        // A VIN write needs one on any module.
        let vin = [0x2E, 0xF1, 0x90, b'A'];
        assert!(matches!(
            class(&vin, (0x760, 0x768)),
            SecurityClass::Immo { .. }
        ));
        assert!(matches!(
            class(&[0x3B, 0x90, b'A'], (0x760, 0x768)),
            SecurityClass::Immo { .. }
        ));
        // Service-function routines on engine, cluster and chassis modules stay STANDARD.
        assert_eq!(
            class(&[0x31, 0x01, 0x04, 0x01], PCM),
            SecurityClass::Standard
        );
        assert_eq!(
            class(&[0x31, 0x01, 0x05, 0x01], (0x720, 0x728)),
            SecurityClass::Standard
        );
        assert_eq!(
            class(&[0x2F, 0x4B, 0x01, 0x03, 0x01], (0x760, 0x768)),
            SecurityClass::Standard
        );
    }

    #[test]
    fn pyrotechnic_routines_and_unclassifiable_services_are_denied() {
        assert!(matches!(
            class(&[0x31, 0x01, 0xE2, 0x00], (0x737, 0x73F)),
            SecurityClass::Denied { .. }
        ));
        assert!(matches!(
            class(&[0x84, 0x00], PCM),
            SecurityClass::Denied { .. }
        ));
        assert!(matches!(
            class(&[0x86, 0x05], PCM),
            SecurityClass::Denied { .. }
        ));
        assert_eq!(
            class(&[0xBA, 0x01], PCM),
            SecurityClass::Unclassified { sid: 0xBA }
        );
        assert_eq!(
            class(&[0x3A, 0x01], PCM),
            SecurityClass::Unclassified { sid: 0x3A }
        );
    }

    #[test]
    fn the_app_and_daemon_reads_stay_allowed() {
        for payload in [
            &[0x01, 0x0D][..],
            &[0x03],
            &[0x07],
            &[0x0A],
            &[0x09, 0x02],
            &[0x22, 0xF1, 0x90],
            &[0x19, 0x02, 0xFF],
            &[0x18, 0x02, 0xFF, 0x00],
            &[0x1A, 0x90],
            &[0x21, 0x01],
            &[0x3E, 0x00],
            &[0x10, 0x03],
            &[0x10, 0x01],
        ] {
            assert_eq!(class(payload, PCM), SecurityClass::Read, "{payload:02X?}");
        }
        assert_eq!(
            class(&[0x14, 0xFF, 0xFF, 0xFF], PCM),
            SecurityClass::Standard
        );
        assert_eq!(class(&[0x04], PCM), SecurityClass::Standard);
    }

    #[test]
    fn vins_come_only_from_the_vehicles_own_answer() {
        let vin = b"SBXTESTVAN0000001";
        let mut obd = vec![0x49, 0x02, 0x01];
        obd.extend_from_slice(vin);
        assert_eq!(
            vin_from_response(&[0x09, 0x02], &obd).as_deref(),
            Some("SBXTESTVAN0000001")
        );
        let mut uds = vec![0x62, 0xF1, 0x90];
        uds.extend_from_slice(vin);
        assert!(vin_from_response(&[0x22, 0xF1, 0x90], &uds).is_some());
        assert!(vin_from_response(&[0x22, 0xF1, 0x91], &uds).is_none());
        assert!(vin_from_response(&[0x09, 0x02], &[0x7F, 0x09, 0x12]).is_none());
        let mut bad = vec![0x49, 0x02, 0x01];
        bad.extend_from_slice(b"SBXTESTVAN000000I");
        assert!(vin_from_response(&[0x09, 0x02], &bad).is_none());
    }
}
