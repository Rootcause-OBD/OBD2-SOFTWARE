# AASRA, the MVIS scheme and key programming in RootCause

Last reviewed: 10 December 2026. This is an engineering summary, not legal advice.
Items marked **Uncertain** or **Decision** need Jack's (and ideally a lawyer's) call.

## 1. How the scheme works

### The law

The Motor Vehicle Service and Repair Information Sharing Scheme (MVIS) is in Part IVE
of the Competition and Consumer Act 2010 (CCA), with detail in the scheme rules.

- CCA (compilation 155): <https://www.legislation.gov.au/C2004A00109/2024-11-30/2024-11-30/text/original/pdf/2>
- Scheme rules 2021 (F2021L01464): <https://www.legislation.gov.au/F2021L01464/asmade>
- ACCC guidance for data providers (June 2025): <https://www.accc.gov.au/system/files/mvis-accc-guidance-data-providers.pdf>

**Safety and security information.** A data provider (s57BE: a manufacturer, an
importer, or anyone who supplies scheme information commercially) has to supply
service and repair information to independent repairers. The exceptions are
*safety* information (high-voltage and hydrogen systems) and *security* information.
These are restricted under s57BF and rules s6. Security information is information
about the vehicle's locking or immobilising systems that is unique to the vehicle
or time-limited. Key and immobiliser codes and PINs fall in this category.

**Supply of security information (s57DB).** The data provider may supply it only when
all of the following hold:
- the information is solely for use by individuals for the repairer's business (s57DB(2)(a));
- each individual is a *fit and proper person* (s57DB(2)(b), rules s7);
- the repairer has declared that the vehicle's owner has authorised access and use
  of the security information, and has given the VIN (s57DB(3)(a)).

**Fit and proper (rules s7).** For security information, each of these is needed:
- the individual's relationship to the repairer is appropriate (s7(1)(a));
- the individual has *either* a national police check dated within 2 years with no
  disqualifying conviction (s7(3)(a), (4)), *or* a repairer licence issued or renewed
  within 2 years (s7(3)(b));
- in both cases, a written declaration.

The disqualifying offences are listed in s7(4): theft of a motor vehicle or a component,
and related offences.

**What a data provider may ask for (rules ss9–10).**
- Name, residential address and the relationship to the repairer, as a written declaration.
- A national police check, unless one dated within 2 years (or a 2-year repairer
  licence) was provided before, together with a declaration.
- Licence details.
- The repairer's name and ABN.

Rules s9(1) says personal information "may not be sought otherwise than as provided for"
in that section.

**Privacy (ss57DC, 57DD).**
- Criminal-record information is *sensitive information* under the Privacy Act 1988.
- s57DC applies the Privacy Act to a data provider's handling of this information,
  even if the business would otherwise be a small business.
- s57DD requires sensitive information to be stored in Australia and not made
  accessible from outside it.

**Records (s57DE).** A data provider that supplies security information must keep a
record for 5 years of:
- the time and date of supply;
- the repairer's name and contact details;
- any personal information used for the fit-and-proper decision;
- the VIN;
- details of the information supplied.

**Penalties** (ACCC guidance, Appendix A; penalty unit $330).

| Obligation | Body corporate | Individual | Infringement notice |
|---|---|---|---|
| s57DB, s57DE and most other obligations | 600 units ($198,000) | 120 units ($39,600) | 60 units / 12 units ($19,800 / $3,960) |
| s57DD (storage in Australia, offshore access) | 1,500 units ($495,000) | 300 units ($99,000) | none |
| Supplying scheme information on time (the core obligation) | up to $10 million | $500,000 | 600 / 120 units |

### AASRA

The Australian Automotive Service and Repair Authority (AASRA) is the scheme adviser.
Many manufacturers use it to run the fit-and-proper checks for them. A few brands
run their own checks.

AASRA checks **individuals**: a technician has their own account. To get security
information (key and immobiliser codes), the technician adds the **Vehicle Security
Professional (VSP)** upgrade.

- VSP page: <https://aasra.com.au/vehicle-security-professional-upgrade/> (also
  <https://aasra.com.au/security-upgrade/>).
  - It asks for a national police check "conducted within the last 12 months" and
    a current Certificate of Currency (business insurance).
  - **Uncertain:** that is stricter than the rules' 2 years. AASRA's own 2022 FAQ says
    "current within the last two (2) years". RootCause records the date and applies
    the legal 2-year limit. AASRA enforces its own 12-month rule when it grants the VSP.
- Technician accounts: <https://aasra.com.au/technician/>
- Joining: <https://aasra.com.au/joining-aasra/>
- FAQ (2022): <https://aasra.com.au/wp-content/uploads/2022/07/AASRA-Frequently-Asked-Questions-FAQs.pdf>
  - Fees: base $90 plus VSP $210, ex GST.
  - "AASRA subscriptions are an annual cycle".
- **Uncertain (current fees):** AUSMASA (December 2025, secondary source) quotes $99 plus
  $220 plus GST:
  <https://ausmasa.org.au/news-and-events/research-bulletin-providing-access-to-oem-information-for-the-right-to-repair/>

**Verification.** We found no public AASRA member register and no API for checking
a member ID. We also found no published member-ID format. **Uncertain:** this is an
absence of evidence, so confirm it with AASRA. Until then, RootCause verifies
manually:
- the technician uploads a screenshot of their AASRA account showing name, member ID,
  VSP status and expiry;
- a RootCause administrator reviews it.

### Does RootCause itself have obligations?

RootCause doesn't supply security information today:
- the only immobiliser flow is a sandbox on-board add-key procedure;
- PIN reading, code extraction and seed/key algorithms are not in the product;
- `IMMO_FEATURE_ENABLED=false` is the default.

The ACCC guidance lists "a scan tool provider providing aggregated scheme information
such as diagnostic code interpretation" as an example of a data provider (section 2.6).

**Decision:** whether RootCause is a data provider. If it is, it must also meet:
- the s57DB checks before supplying;
- s57DC/57DD privacy and onshore storage;
- s57DE 5-year records;
- publishing a scheme offer (s57CA).

This build is designed to meet the s57DB, s57DD and s57DE parts either way, so the
answer mostly affects scheme-offer publication and the legal review.

## 2. How RootCause enforces it

### Accreditation belongs to the individual

- **Technician request** (`accreditation_requests`, kind `TECHNICIAN`) records:
  - full legal name;
  - relationship to the workshop (employee, contractor, owner/operator; rules s7(1)(a), s9(2)(b));
  - AASRA member ID, normalised to upper case without spaces;
  - VSP expiry date;
  - police-check date or repairer-licence renewal date;
  - the declaration;
  - privacy consent with its time;
  - evidence files (an AASRA account screenshot; we ask people **not** to upload
    the police check certificate).
- **One member ID, one person.** An exclusion constraint (`ex_accreditation_member_one_person`,
  migration 016) stops two different users holding an approval under the same member ID.
  - Administrators see any other person who used the ID before deciding.
  - Migration 016 revokes older duplicate approvals (fail closed).
- **Approval** is by a RootCause platform administrator, who can't approve their own
  request. It lasts at most two years and is capped by whichever ends first:
  - two years from the police check or licence date;
  - the VSP expiry.
- **Technician credential.** `technician_credentials` mirrors the approval, including name,
  relationship, VSP expiry and `approved_request_id`.
  - `is_accredited()` requires all of the new details to be present, the VSP to be
    current (Adelaide date) and the approval to be unexpired.
  - Approvals made before migration 016 have no name, relationship or VSP date, so
    they stop working until the technician submits again.
- **Workshop "AASRA verified"** (`tenants.aasra_verified`) is now described as **business
  verification**: the ABN and AASRA business account. It's needed in addition to the
  technician's own accreditation and never replaces it.
- **Leaving the workshop** (`DELETE /api/v1/team/members/{id}`) revokes the leaver's
  accreditation there and aborts their running sessions.

### Owner authorisation (s57DB(3)(a))

`POST /api/v1/immo/owner-authorisations` requires:
- the owner's name, plus an optional contact;
- whether the owner or an authorised agent gave the authorisation;
- the proof of ownership sighted (a list, or "other" with a note);
- that photo ID was sighted;
- the declaration text, versioned (`GET /api/v1/immo/owner-declaration`).

How it is stored and used:
- It stores the text and version, the VIN HMAC, the accreditation request it was made
  under, and `retain_until` (5 years).
- No owner documents are uploaded.
- It is valid for 24 hours, for that VIN, and only for the technician who recorded it.
- Authorisations recorded before migration 016 (no declaration) are refused.
- **Decision:** photo-ID sighting is RootCause policy, not a legal requirement. Keep it?

### Lease issuance (cloud → daemon)

`POST /api/v1/immo/sessions` issues an `immo_lease` only when **all** of these hold:
1. The feature flag is on, the plan allows it and the IMMO add-on is active.
2. The workshop has business verification.
3. The caller's own accreditation is approved, unexpired, has complete details and a
   current VSP.
4. The owner authorisation exists, belongs to the caller, has the declaration, matches
   the VIN and hasn't expired.
5. The OEM and operation are on the allow-list and the device is bound.
6. The lease would run for at least 60 seconds.

The lease `exp` is capped at the earliest of:
- the normal TTL (30 minutes at most);
- the end of the accreditation (`accredited_until`, or midnight Adelaide after the VSP
  expiry date);
- the owner authorisation's expiry.

Every refusal is written to `immo_audit` as `refused` with the reason.

**Claims the daemon can rely on** (Ed25519 JWT, `aud=edge-daemon`, `lease_kind=immo_lease`):

| Claim | Meaning |
|---|---|
| `features` | `["IMMO_PROGRAM"]` |
| `aasra_verified` | `true`, set only after the checks above |
| `owner_authorisation_id` | id of the recorded owner authorisation (UUID string) |
| `ecu_tx`, `ecu_rx` | CAN ids of the allow-listed immobiliser ECU (integers ≤ 0x1FFFFFFF) |
| `accreditation_id` | the technician's approved accreditation request id (when known) |
| `vin`, `device_id`, `device_tier`, `oem`, `operation`, `session_id`, `tenant_id`, `user_id` | as before |
| `nbf`, `iat`, `exp` | `exp` never later than the accreditation or authorisation end |

The daemon-side enforcement (branch `fix/daemon-security-gating`) checks:
- `IMMO_PROGRAM`;
- `aasra_verified == true`;
- a non-empty `owner_authorisation_id`;
- `ecu_tx`/`ecu_rx` as CAN ids.

The shared fixture `packages/schemas/fixtures/signing/cloud_tokens.json` includes all of them.

### Suspension

Expiry is enforced on every request, so it doesn't wait for a scheduled job.

- **Lapse:** `is_accredited()` fails at the expiry instant and new leases are refused.
- **Running leases:** they already end at the accreditation end.
- **Revocation by an admin, an expiry swept by the daily job, or removal from the team:**
  active `immo_sessions` are set to `aborted` and an `immo_audit` row `suspended` is
  written. When the session ends, the daemon's lease can't fetch a token
  (`/sessions/{id}/token` needs a running session).

### Audit and record keeping (s57DE-style)

| Record | Where | Kept |
|---|---|---|
| Accreditation decisions and events (who, when, why) | `accreditation_requests`, `accreditation_events` | 5 years after the last event, then deleted |
| Evidence files | object store (`accreditation/…`) | 90 days after the decision (`ACCREDITATION_EVIDENCE_RETENTION_DAYS`); the SHA-256 and metadata stay |
| Owner authorisations | `owner_authorisations` | `retain_until` = 5 years |
| Lease issue, token fetch, completion, refusal, suspension | `immo_audit` (append-only for the app role) | `retain_until` = 5 years |
| Sessions | `immo_sessions` | 5 years after they end |

Retention runs from `uv run python -m app.cli compliance-daily`, which runs reminders,
lapses and the purge.
- The same run deletes live readings past the plan's retention and creates the coming
  months' telemetry partitions. Nothing else does either, so a missed schedule means
  readings are kept too long.
- **Action for deployment:** schedule it once a day with the owner database role.
  There's no scheduler in this repo yet.
- Admins can also trigger the purge with `POST /api/v1/admin/compliance/run-retention`.

The VIN is stored only as an HMAC.
- **Decision:** s57DE asks a data provider to record "the vehicle identification number".
  If RootCause is a data provider, store the full VIN encrypted for 5 years. That
  would need a KMS-backed column and a short migration.

### Storage and privacy

- Production runs in AWS ap-southeast-2. The API refuses other regions while
  `DATA_RESIDENCY_ENFORCE=true`, which supports s57DD.
- **Decision:** check that platform administrators don't access evidence from outside
  Australia (s57DD(3)).
- Evidence uploads can be encrypted at rest. Set `S3_SERVER_SIDE_ENCRYPTION=AES256` or
  `aws:kms`; anything else fails closed.
- We ask for the police-check *date* and a declaration, not the certificate. That keeps
  sensitive information to a minimum (APP 3).
  - **Uncertain:** whether the date plus a "no disqualifying conviction" declaration
    counts as sensitive information.
- Collection notice (APP 5): `/privacy/accreditation` in the web app, linked from the
  form and the owner-authorisation step. Consent is recorded with its time.
- **Decision:** whether RootCause relies on the Privacy Act small-business exemption.
  s57DC removes it for data providers only. Either way, treat this data as if APPs
  apply. That means a full privacy policy and terms; the app has neither page yet.

## 3. Out of scope and never in scope

- No seed/key algorithms, PIN extraction, code reading, cloning or bypass.
- The safety interlock is unchanged.
- Key programming stays off by default (`IMMO_FEATURE_ENABLED=false`). Whether the IMMO
  add-on is on sale is a separate billing decision.
- **Decision:** state licensing. Some states license locksmiths or motor repairers. This
  review didn't cover state law, so check before selling key programming.
- **Decision:** whether to approach AASRA about an official verification channel
  (for example, a reseller or partner arrangement) instead of manual screenshot review.
