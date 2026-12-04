# Supabase setup — MKA 2027

The website now has a Supabase sign-in screen and role-aware account-management UI. Authentication will work only after the steps below are completed in the Supabase project.

## 1. Create the profiles table and policies
Open **SQL Editor** in the Supabase dashboard and run the complete script in `supabase/schema.sql`.

## 2. Create the first administrator
This must be done manually by the project owner; public role selection is not allowed.

1. Open **Authentication → Users → Add user**.
2. Create the initial administrator using an email address you control and a strong password. Confirm the email if prompted.
3. Copy the new user's UUID.
4. In **SQL Editor**, run the following after replacing the two example values:

```sql
insert into public.profiles (id, email, role)
values ('PASTE_AUTH_USER_UUID_HERE', 'YOUR_ADMIN_EMAIL_HERE', 'admin');
```

Do not share the administrator password in chat.

## 3. Deploy the account-management Edge Function
Deploy `supabase/functions/manage-user/index.ts` as a function named **manage-user**.

The function uses Supabase's server-side `SUPABASE_SERVICE_ROLE_KEY` environment secret. Keep that secret in Supabase only; never put it in this repository or in browser JavaScript.

With the Supabase CLI installed and linked to this project, deploy with:

```bash
supabase functions deploy manage-user
```

The standard Supabase function environment provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. If the dashboard asks for function secrets, configure them there, never in this repository.

## 4. Confirm browser connection
The public project URL and publishable key are in `supabase-config.js`. The publishable key is intended for browser use; access is restricted by the database RLS policies.

## Roles
- **admin**: create agents and sub-managers, assign agents to a sub-manager, and view all profiles.
- **sub_manager**: create agents assigned to their own account and view only those assigned agents.
- **agent**: sign in and view their own profile.

There is no public sign-up form. Only the Edge Function can provision new role accounts. Role creation and assignment are performed server-side.

## Important
After the SQL script and function are deployed, open the site, sign in as the initial administrator, and create the sub-manager and agent accounts. The Live Reports tab is connected to the private election_reports tables and evidence bucket. Agents and administrators can submit time-stamped reports with photos/videos. Admins can view all reports and review their status; sub-managers can view reports from their assigned agents. Reports are field observations and are not official election results.


## 5. Live field reports and evidence uploads

The live-reporting module is configured in the connected Supabase project. For a fresh project, run `supabase/live_reports.sql` in SQL Editor after `supabase/schema.sql`.

- Agents and admins can submit time-stamped reports.
- Admins can read all reports; sub-managers can read reports from their assigned agents; agents can read their own reports.
- Photos and videos are stored in the private `election-evidence` bucket and are only served to users allowed to view the associated report.
- The `election_reports` table is enabled for Supabase Realtime.
- Report status changes are restricted to admins.

The Live Reports page displays agent-submitted field observations and uploaded clips. It is not a continuous CCTV or live camera-streaming service, and submissions are not official election results until independently verified.
