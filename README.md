# APC Benue State Monitoring Portal

A role-based election-monitoring workspace for authorised field users and review teams in Benue State, Nigeria. The site branding does not by itself establish formal authorisation or endorsement by APC.

> **Status: demonstration build.** This is not an INEC platform and must not be represented as an official APC service unless the appropriate party authority has formally authorised it. It is not yet certified for election-day deployment. All operational claims, polling-unit records, candidate details, and public-facing reports must be checked against current authoritative sources before use.

## Current capabilities

- Supabase email/password authentication and role-aware screens for administrators, sub-managers, agents, and read-only candidate accounts.
- Administrator account creation for agents, sub-managers, and candidates; sub-managers can create only their assigned agents through the `manage-user` Edge Function.
- Automatic named profiles for every account created through the authorised account-registration flow; new profiles are returned in the private chat directory for signed-in admins, sub-managers, agents and candidates.
- Private Messenger-style Operations Chat for administrators, sub-managers, agents and candidates: one-to-one and group conversations, role-labelled participant directory, time-stamped messages, replies, unread counts, live updates and candidate-to-agent instructions. Conversation membership and message access are enforced by Supabase Row Level Security; chat messages are append-only.
- Dedicated Candidate Login and read-only Live Results Watch with provisional vote-tally and LGA charts; candidate accounts cannot submit reports, alter result records, review evidence, or view agent GPS.
- Charts & Reports menu with selectable administrator/agent profiles and per-person report charts. Administrators can see all administrator and agent accounts; sub-managers see only agents assigned to them.
- Benue LGA directory and map navigation.
- Candidate reference directory with party tickets presented alphabetically; candidate information and photographs require verification against current authoritative sources.
- Structured field reports for opening, accreditation, voting, counting, results, incidents, and other observations.
- Election Results Verification Centre with polling-unit result capture, per-party tallies, arithmetic validation, private result-sheet evidence, review statuses, reviewer notes, append-only status audit trail, and role-scoped CSV export of visible submissions.
- Incident Escalation & Emergency Response Centre: incident reports automatically open cases, prioritise severity, support administrator assignment, allow assigned handlers to record response actions, and retain an append-only activity timeline.
- Role-scoped Operations Analytics with exact accessible KPIs and charts for reports by LGA/category, seven-day activity, incident status and result-review status.
- Benue Command Centre dashboard with role-scoped field-report, incident and result-review KPIs, latest activity queues, authorised voluntary GPS check-ins, a Benue map shortcut, manual refresh and Supabase Realtime updates.
- Dedicated Live Election Situation Room with an interactive Benue LGA map, role-scoped report and incident queues, result-review progress, authorised voluntary GPS check-ins and live refresh.
- Polling Unit Intelligence Centre with an administrator-maintained Benue polling-unit registry, read-only access for signed-in monitoring roles, append-only directory audit history, per-unit field report/incident/evidence/result history, verification status, and database-level foreign-key linkage for new reports and result submissions. Administrators can add records individually or preview and bulk-import a validated CSV in duplicate-safe batches. The register is not prefilled with unverified names; import or enter records from a trusted directory source.
- Private photo/video evidence storage with role-scoped access, upload-time SHA-256 fingerprints, and a browser-side re-download verification action.
- Append-only report audit history for submissions, evidence attachments, and review-status changes.
- Administrator review decisions saved through a permission-checked database function with a reviewer note.
- Live report feed with LGA, category, status, and text filters (latest 100 visible reports).
- Explicit opt-in GPS sharing for agents; location access is permission-based and should be stopped when field activity ends.
- Dashboard metrics based on data visible to the signed-in account.
- Explicitly saved, account-scoped on-device report drafts using IndexedDB for low-connectivity work; drafts are not automatically uploaded and do not include attachments.

## Technology

- Static HTML, CSS, and browser JavaScript
- Supabase Auth, Postgres, Row Level Security, Realtime, and private Storage
- Leaflet and OpenStreetMap for map display
- GitHub Pages for static hosting (deployment must be confirmed in repository settings)

## Local configuration

The browser app imports `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from `supabase-config.js`. A Supabase publishable key is intended for browser use; **never place a service-role key or other secret in this file**.

The Supabase project must have the required schema, RLS policies, storage bucket, Realtime publication settings, and Edge Function deployed. A successful front-end build does not prove those backend settings are correct.

## Data quality and reporting rules

1. A submitted report is not automatically verified. Political affiliation does not change evidence standards or review status.
2. Preserve the distinction between `submitted`, `under_review`, `verified`, and `disputed`. Each status change is recorded in an append-only audit table with reviewer identity, timestamp, previous/new status, and a note.
3. SHA-256 fingerprints are calculated in the submitting browser and stored with evidence metadata. The Verify File action downloads the stored object and recalculates its fingerprint. This detects mismatches against the saved value, but it is not a trusted server-side forensic attestation; an independent evidence-handling process is still required.
4. Do not publish allegations as facts. Record what the observer personally saw, when and where it happened, and what remains unconfirmed.
5. Use the current INEC polling-unit register as the authority for official polling-unit names, codes, and boundaries. Third-party directories are reference aids only.
6. Candidate names, running mates, party status, and photographs must be rechecked against the latest INEC publication. Photographs currently shown are reference images, not identity certification.
7. Never use this system to collect ballot choices, intimidate voters, profile voters, or expose sensitive personal information.

## Before any real election deployment

- Complete an independent security review of Supabase RLS, Storage policies, Edge Functions, account creation, and role assignment.
- Independently review the append-only audit and evidence fingerprint implementation, and consider a server-side evidence hashing service for stronger chain-of-custody assurance.
- Upgrade browser-calculated evidence fingerprints to independently validated server-side hashing, add retention controls, and document a complete chain-of-custody procedure.
- Add reliable retry/synchronisation for low-connectivity areas; current on-device drafts are manual and do not automatically sync.
- Import and validate an authoritative polling-unit/ward directory; map coverage must be checked against official boundary data.
- Add a formal incident escalation protocol and observer safety procedures.
- Add accessibility, load, browser/device, and disaster-recovery testing.
- Establish a published methodology, privacy notice, retention policy, complaints channel, and correction process.
- Conduct a supervised pilot before expanding coverage. Never treat demonstration data or placeholder counts as election results.

## Privacy and safety

On-device drafts are stored in the browser's IndexedDB and are not encrypted by this application. They remain on the device until submitted or manually deleted. Use trusted devices only and clear drafts on shared phones. Drafts do not include photo/video attachments and are not automatically synchronised.

GPS is designed as an explicit opt-in feature. Agents should understand who can view their location, why it is needed, and when sharing stops. Do not enable covert tracking or publish live agent coordinates publicly. Restrict evidence access, minimise personal data, and delete material according to a documented retention schedule.

## Preview

If GitHub Pages is enabled for the `main` branch, the expected project URL is:

https://thomasblessings20-beep.github.io/ReeceActivity/

The URL is only a preview address; GitHub Pages deployment and the live site's backend connectivity must be verified separately.


### Polling-unit CSV import

Download the blank [polling-unit CSV template](./polling-unit-import-template.csv). The administrator-only import accepts a CSV header row with `lga`, `ward`, `polling_unit_name`, and optional `polling_unit_code`, `source_label`, and `source_url`. It also recognises common header variants such as `local_government_area`, `polling_unit`, `pu_name`, and `inec_code`. Preview validates Benue's 23 LGA names before import. Rows are sent in batches of 200; database imports accept at most 500 rows per call and skip unique duplicates. All imported records remain `unverified` until an administrator checks them against a trusted source.


## Installable Android app (PWA)

The portal includes a Progressive Web App manifest, branded app icon, Android install prompt, standalone display mode, and a small offline fallback shell. On Android, open the GitHub Pages site in Chrome and use the in-page **Install app** prompt, or Chrome menu → **Install app / Add to Home screen**. The app is served from the same GitHub Pages project path, so the service worker scope is limited to this site.

Offline support is deliberately limited: the app shell can open, but sign-in, chat, live reports, maps, GPS, evidence uploads, and database updates require an internet connection. The service worker does not cache Supabase requests, authenticated data, reports, chat messages, GPS coordinates, or uploaded evidence. Do not treat an offline screen as proof that monitoring data is current.
