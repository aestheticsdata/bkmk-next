# bkmk-next

### backend :
- NodeJS/Express
- MySQL

### frontend :
- NextJS v13
- React Hook Form
- Tanstack Query
- Zustand


### Checks and deploys

Operon runs both, from `.operon.yml`: lint, types and tests on every pull request, then the API and
the front on every merge to `master`, each only when its folder changed. A release that fails its
health check is rolled back. The API's production settings are the untracked `ecosystem.config.js`
in `/var/www/bkmk/backend` on the server; every release copies them from the live one.

### Demo data

The house dev account, `local.dev@mock.io`, is filled with an invented index by the seeder — which
lives on the API side, not the front:

```bash
cd backend && pnpm seed -- --wipe
```

`backend/docs/seeding.md` says what it writes, why it is run on the day of a take, and how to reset
the account. The credentials, and the pointers to the secret files, are in `ACCOUNTS.md` at the repo
root — untracked, one per machine.


![main screenshot](readme-assets/bkmk-screenshot-1.png)

![details screenshot](readme-assets/bkmk-screenshot-2.png)

![reminders screenshot](readme-assets/bkmk-screenshot-3.png)
