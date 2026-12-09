"use client";

// Client component: the wordmark comes from a client-only module (like not-found).
import Link from "next/link";
import { Wordmark } from "@/components/brand/Logo";

/**
 * Collection notice (APP 5) for the AASRA accreditation and owner-authorisation
 * details RootCause collects. Linked from the accreditation form and the
 * key-programming owner authorisation. See docs/compliance/aasra.md.
 */
export default function AccreditationPrivacyPage() {
  return (
    <main className="flex min-h-screen justify-center p-4">
      <article className="w-full max-w-2xl space-y-4 py-6 text-sm leading-relaxed">
        <div className="flex justify-center">
          <Wordmark width={240} />
        </div>
        <h1 className="text-xl font-extrabold tracking-tight">Accreditation and key programming: how we handle your details</h1>
        <p className="text-muted">
          RootCause doesn&apos;t accredit anyone. AASRA, the Australian Automotive Service and Repair Authority, accredits individual
          technicians under the Motor Vehicle Service and Repair Information Sharing Scheme. Before RootCause lets you use key or
          immobiliser features, a RootCause administrator checks that you hold a current AASRA membership with the Vehicle Security
          Professional (VSP) upgrade.
        </p>

        <h2 className="text-base font-bold">What we collect from technicians</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Your full name, AASRA member ID, the date your VSP membership expires, and how you work with the workshop.</li>
          <li>The date of your national police check or repairer licence renewal, and your declaration that the details are true.</li>
          <li>
            The files you upload as evidence. We ask for a screenshot of your AASRA account showing your name, member ID and VSP
            status. Please don&apos;t upload your police check certificate. We only need its date, and AASRA has already checked it.
          </li>
        </ul>

        <h2 className="text-base font-bold">What we record for each key-programming job</h2>
        <p>
          The owner&apos;s name and an optional contact, whether the owner or their agent gave the authorisation, the kind of ownership
          proof you saw, whether you sighted photo ID, your declaration, and a keyed fingerprint of the VIN. We also log each time a
          job is started, refused, finished or stopped. We don&apos;t keep copies of the owner&apos;s documents.
        </p>

        <h2 className="text-base font-bold">Why</h2>
        <p>
          We use these details to decide whether you may use key and immobiliser features, to keep each job tied to a person and an
          owner&apos;s authorisation, and to keep the records the scheme expects for security information (Competition and Consumer
          Act 2010, Part IVE). If you don&apos;t provide them, those features stay off. The rest of RootCause still works.
        </p>

        <h2 className="text-base font-bold">Who sees it</h2>
        <p>
          You and RootCause administrators can see your accreditation and evidence. A workshop owner can see the workshop&apos;s own
          business verification. We don&apos;t sell or share these details. We would only disclose them where the law requires it,
          for example to a regulator.
        </p>

        <h2 className="text-base font-bold">Where and how long</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>RootCause&apos;s production services run in Australia (AWS Sydney region).</li>
          <li>
            Evidence files are deleted 90 days after the request is decided. The record that a check happened stays: its date, the
            decision and a fingerprint of each file.
          </li>
          <li>
            Accreditation decisions, owner authorisations and the key-programming log are kept for five years, then deleted.
          </li>
        </ul>

        <h2 className="text-base font-bold">Your choices</h2>
        <p>
          You can ask to see or correct your details, or complain about how we handled them, by contacting your RootCause
          administrator. If you&apos;re not satisfied with our answer, you can contact the Office of the Australian Information
          Commissioner at{" "}
          <a className="underline" href="https://www.oaic.gov.au/" rel="noreferrer" target="_blank">
            oaic.gov.au
          </a>
          .
        </p>
        <p className="text-muted">
          <Link className="underline" href="/home">
            Back to RootCause
          </Link>
        </p>
      </article>
    </main>
  );
}
