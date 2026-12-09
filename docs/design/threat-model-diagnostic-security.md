# Threat model: security-sensitive diagnostic requests

Status: in force from the H3 fix (December 2026). Owner: edge daemon.
Policy: `packages/schemas/security_policy.json`. Code:
`apps/edge-daemon/src/safety/security.rs` and `safety/interlock.rs`.

## What we protect

- **Immobilizer and key data.** Adding, deleting or learning keys, PINs,
  and the VIN pairing between the immobilizer, engine ECU, cluster and
  body modules. Misuse enables vehicle theft and is regulated in
  Australia under the MVIS / AASRA scheme.
- **ECU software.** Flashing or memory writes can brick a module or
  disable safety systems.
- **Safety systems.** Airbag and pretensioner deployment routines.

## Who might attack

| Actor | Capability | Goal |
| --- | --- | --- |
| A paying Pro user with a car that isn't theirs | A valid diagnostic lease and a real adapter | Program a key without AASRA or the owner's consent |
| A modified or scripted client | Sends any WebSocket message the schema allows, with any labels | Get round client-side checks |
| A paired phone on the LAN | A pairing token, the same WS protocol over TLS | The same as above, from a second device |
| A stolen or replayed lease | A signed token, perhaps for another car or technician | Reuse authority outside its binding |
| A careless technician | Hold-to-confirm, possibly on the wrong module | Accidental damage |

Out of scope: an attacker with root on the workshop PC (they can replace
the daemon), physical access to the ECU bench, and OEM security gateway
bypass, which RootCause never attempts.

## Threats and controls

| Threat | Control |
| --- | --- |
| Client only enforces the rules (UI bypass) | The daemon decides. Every request on every transport goes through `SafetyInterlock::check`; `Link` is crate-private, so no path to the bus skips it. |
| Mislabelled protocol (`0x27` sent as `OBD`) | Classification reads the wire bytes and takes the strictest reading across UDS, KWP2000 and OBD. |
| Unknown or new services | Deny by default: anything not listed in the policy is refused as UNCLASSIFIED. |
| Encrypted or deferred requests (`0x84`, `0x86`) | Always refused; they can't be classified at send time. |
| Real car, Pro plan, SecurityAccess or key routine | IMMO class: needs Workshop/Fleet and a bound `immo_lease`. |
| Lease for another car, technician, adapter or module | The lease binds VIN (checked against the car's own answer), `user_id`, `device_id` and `ecu_tx`/`ecu_rx`. A VIN mismatch aborts the lease. |
| Lease without AASRA or owner consent | The daemon requires `aasra_verified`, `IMMO_PROGRAM` and `owner_authorisation_id` in the signed lease; the cloud only signs one after both checks pass. |
| Lease reuse after abort or expiry | Short TTL (15 min, 30 min cap), checked on every request; aborted `jti`s are refused with no silent resume. |
| Flashing or memory dumps of immobilizer data | DENIED on any module that may hold it, including modules the catalog doesn't know. |
| Raw CAN transmit or passthrough | There is no raw transmit message in the WS schema (a test asserts this); CAN Studio only listens. J2534 requests go through the same `DiagChannel`. The Bluetooth mobile path allows only OBD reads. |
| Brown-out during programming | IMMO needs a fresh battery reading of at least 13.0 V; tier B rules still apply. |
| Repudiation | Every refusal and every PROGRAMMING or IMMO request is audited with the class, technician, client (including the phone name) and module. |

## Residual risks

- Module classification relies on `module_catalog.json`. A key-control
  module at an id the catalog files as an ordinary chassis module would
  get PROGRAMMING rules, not IMMO. The catalog is reviewed when families
  are added; unknown ids are already treated strictly.
- Flashing on real cars is now refused in practice, since the daemon
  can't prove a module holds no immobilizer data. A future signed
  `ECU_PROGRAM` entitlement with per-module approval would be the way
  to allow it.
- A user with root on the PC can run a modified daemon. Leases limit
  what the cloud authorises, but can't stop local tampering.
