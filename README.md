# TeamPulse — Daily Work Reporting

A lightweight daily work reporting prototype built with plain HTML, CSS, and JavaScript.

## Run locally
Open `index.html` in a modern browser. No build step or dependencies are required.

## Demo access
- Administrator: select **Administrator**, phone **0000**.
- Add team members from the **Team members** tab. Each member signs in with their registered name and phone number.

## Included
- Team member login using name and registered phone number.
- Admin can add team members.
- Members can submit a work title, description, and work date.
- Submission timestamp is recorded automatically.
- Dashboard shows today's work and report counts.
- Reports can be filtered by date and, for administrators, by team member.
- Administrators can export reports as CSV, which opens in Excel.

## Neon persistence
Members and work reports are stored in **Neon Postgres**.

- Tables: `members`, `reports`
- Frontend uses a restricted DB role via `js/config.js` (created by `npm run db:role`)
- Owner `DATABASE_URL` stays in local `.env` only (gitignored)

### One-time local setup
```bash
npm install
# put owner DATABASE_URL in .env
npm run db:setup
npm run db:role
npm run db:fix-rls
npm run db:test
```

Then open `index.html` (or GitHub Pages). Demo admin: **Administrator** / **0000**.

### Security note
This static GitHub Pages demo talks to Neon from the browser, so the restricted app role in `js/config.js` is visible to anyone who opens the site. Fine for a private team demo only. Phone login is not real authentication. For production, use Neon Data API + real auth (or a small backend) and rotate any credentials that were shared publicly.

## GitHub Pages
Push the site (including `js/config.js`) and enable Pages. Reports stay in Neon when you come back on any device.
