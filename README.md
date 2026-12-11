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

## Important prototype limitation
This version stores data in the browser's `localStorage`. Data is not shared between devices or browsers and can be cleared by the browser. Phone-number-only login is not secure authentication.

**Do not use this prototype for real employee records yet.** A production deployment needs a secure backend/API, real authentication, and a Neon PostgreSQL database. Never put Neon database credentials in frontend JavaScript or a public GitHub repository.

## GitHub Pages
The repository can host this static demo through GitHub Pages. GitHub Pages only serves the frontend; it does not run a backend or connect directly to Neon securely.
