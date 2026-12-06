# Australian OEM data and coverage intake

Generic, read-only OBD-II is not tied to the reference profile list. A compatible
vehicle and adapter can scan without a VIN match. Confirm an optional profile
before using its labels; it is not evidence of hardware coverage. Exact-fit
procedures, factory reference data and manufacturer-only modules are separate.

## Sources and permissions

- [ACCC Motor Vehicle Information Scheme](https://www.accc.gov.au/by-industry/cars-and-vehicles/about-the-motor-vehicle-information-scheme) and [AASRA manufacturer portals](https://aasra.com.au/?page_id=344): repairer access, not evidence of permission to republish inside this SaaS.
- [Autodata integration documentation](https://developer.autodata-group.com/docs/read/Home) and [partner enquiry](https://www.autodata-group.com/global/contact-us/): request Australian sample coverage, integration terms, customer display, caching, model use, updates, withdrawal and cost. Ask if each item is reference text, images, structured fields or separately licensed executable tool data.
- [Australian Vehicle Recalls](https://www.vehiclerecalls.gov.au/recalls/browse-all-recalls): official public lookup, linked from the apps. No VIN is forwarded and RootCause does not infer applicability or claim there are no open recalls.

### Supplier enquiry draft (not sent)

> We're building RootCause, vehicle diagnostics software for Australian workshops.
> Could you share sample data, a coverage matrix by Australian make/model/year/
> engine, and a small pilot quote? We need wiring diagrams and connector views,
> diagnostic test values, maintenance schedules, specifications and service/
> repair instructions. Please identify any separately available executable
> procedure data. Can the licence cover customer display, permitted caching,
> and use as cited context in our diagnostic Copilot? Please separate these
> rights and include revision, withdrawal and attribution requirements.

Ask for mixed-market samples rather than buying against a make count. For bench
planning include Mazda, Hyundai, Kia, Subaru, Mitsubishi, Isuzu, Nissan, VW and
other obtainable vehicles along with Ford, Holden and Toyota. They are examples,
not a minimum gate for generic detection or a whitelist of supported cars.

## Where each data type belongs

| Type | Destination and launch gate |
| --- | --- |
| Generic descriptions and live decoding | Shared OBD core; source/version, fixtures, and unknown fallback. |
| Module names/addresses | Shared module catalogue, with source; per-profile details in the vehicle registry. A probe response alone does not verify all functions. |
| Manufacturer service procedures | Admin Procedures import or authorised provider feed, in staging first. The `rootcause.procedures/v1` importer requires provenance, versions and a valid shape; it is not a general workshop manual importer. Engine-specific records and conflicting matches remain unavailable while RootCause cannot verify the engine, software version or full variant. Never map prose or seed fixtures to real commands. |
| Wiring, factory specs and bulletins | Licensed reference integration with correct fit and rights, not simulator hints. The private document library currently stores uploads for technicians; it is not a factory catalogue or connected Copilot evidence. |
| Repair cases | Tenant job closeout after actual resolution; keep demo seeds separate. |
| Physical coverage | Existing [release bench checklist](../runbooks/hil-release-checklist.md). Track AU market, year/engine, adapter+firmware, Android/PC path, module, function, result, evidence and date. Label data reference-only, simulator-tested, hardware-verified, unreachable or unknown. Never substitute one of these for another. |

Gate public claims on the same evidence: no real OEM content is bundled by this
change, no real-vehicle key programming is enabled, and real-car/adapter
compatibility and signed release evidence remain open.
