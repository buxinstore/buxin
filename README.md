# TeamBuXin

Mobile daily work reporting for your team. Built with HTML, CSS, and JavaScript, with data stored in Neon Postgres.

## Run locally
Open `index.html` in a modern browser, or serve the folder with any static host.

## Access
- Administrator signs in with phone **0000**
- Admins manage **Company → Team → Member** from the Company tab
- Members submit daily work with title, description, and date

## Features
- Mobile app layout with bottom navigation
- Companies contain teams; teams contain members
- Neon-backed organization and work reports
- Date and member filters for reports
- CSV export for administrators

## Setup (Neon)
```bash
npm install
# put owner DATABASE_URL in .env
npm run db:setup
npm run db:role
npm run db:fix-rls
```

Keep `.env` private. GitHub Pages uses the restricted role in `js/config.js`.
