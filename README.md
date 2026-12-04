# Benue Election Watch

An independent election-observation workspace for authorised field observers and review teams in Benue State, Nigeria.

> **Status: demonstration build.** This project is not operated, approved, accredited, or endorsed by INEC or any political party. It is not yet certified for election-day deployment. All operational claims, polling-unit records, candidate details, and public-facing reports must be checked against current authoritative sources before use.

## Current capabilities

- Supabase email/password authentication and role-aware screens for administrators, sub-managers, and agents.
- Administrator account creation and agent-to-sub-manager assignment through the `manage-user` Edge Function.
- Benue LGA directory and map navigation.
- Candidate reference directory with party tickets presented alphabetically and without featured-party styling.
- Structured field reports for opening, accreditation, voting, counting, results, incidents, and other observations.
- Private photo/video evidence storage with role-scoped access.
- Live report feed with LGA, category, status, and text filters (latest 100 visible reports).
- Explicit opt-in GPS sharing for agents; location access is permission-based and should be stopped when field activity ends.
- Dashboard metrics based on data visible to the signed-in account.

## Technology

- Static HTML, CSS, and browser JavaScript
- Supabase Auth, Postgres, Row Level Security, Realtime, and private Storage
- Leaflet and OpenStreetMap for map display
- GitHub Pages for static hosting (deployment must be confirmed in repository settings)

## Local configuration

The browser app imports `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from `supabase-config.js`. A Supabase publishable key is intended for browser use; **never place a service-role key or other secret in this file**.

The Supabase project must have the required schema, RLS policies, storage bucket, Realtime publication settings, and Edge Function deployed. A successful front-end build does not prove those backend settings are correct.

## Data quality and reporting rules

1. A submitted report is not automatically verified.
2. Preserve the distinction between `submitted`, `under_review`, `verified`, and `disputed`.
3. Do not publish allegations as facts. Record what the observer personally saw, when and where it happened, and what remains unconfirmed.
4. Use the current INEC polling-unit register as the authority for official polling-unit names, codes, and boundaries. Third-party directories are reference aids only.
5. Candidate names, running mates, party status, and photographs must be rechecked against the latest INEC publication. Photographs currently shown are reference images, not identity certification.
6. Never use this system to collect ballot choices, intimidate voters, profile voters, or expose sensitive personal information.

## Before any real election deployment

- Complete an independent security review of Supabase RLS, Storage policies, Edge Functions, account creation, and role assignment.
- Add a tamper-evident review history recording who changed a report status, when, and why.
- Add evidence integrity hashes, upload metadata, retention controls, and a documented chain-of-custody procedure.
- Add offline-safe report drafts and reliable retry/synchronisation for low-connectivity areas.
- Import and validate an authoritative polling-unit/ward directory; map coverage must be checked against official boundary data.
- Add a formal incident escalation protocol and observer safety procedures.
- Add accessibility, load, browser/device, and disaster-recovery testing.
- Establish a published methodology, privacy notice, retention policy, complaints channel, and correction process.
- Conduct a supervised pilot before expanding coverage. Never treat demonstration data or placeholder counts as election results.

## Privacy and safety

GPS is designed as an explicit opt-in feature. Agents should understand who can view their location, why it is needed, and when sharing stops. Do not enable covert tracking or publish live agent coordinates publicly. Restrict evidence access, minimise personal data, and delete material according to a documented retention schedule.

## Preview

If GitHub Pages is enabled for the `main` branch, the expected project URL is:

https://thomasblessings20-beep.github.io/ReeceActivity/

The URL is only a preview address; GitHub Pages deployment and the live site's backend connectivity must be verified separately.
