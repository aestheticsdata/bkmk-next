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

### Reports to Zeus

The API tells Zeus, the fleet's console, about its calls to other machines (`backend/src/helpers/zeusReport.js`):
a failure at once, ten a minute at most, and the number of calls every five minutes and at each stop. Only
codes leave, never an address or a title. bkmk has no scheduled job, so it reports none.

| Name in Zeus | What it is | What is a failure |
|---|---|---|
| `bookmarked-pages` | The title read from a page being bookmarked, whatever its site | The network or the DNS is down, or no answer in five seconds. What the site itself answers or refuses is not one |
| `screenshots-backup` | The copy of a screenshot on the backup server, over SFTP. A copy waits a minute before it starts, and its duration says so | A copy or a session that did not work |

Three variables in `env_production` of the server's `ecosystem.config.js`, all already there, so a deploy
is enough: `ZEUS_INGEST_URL` (`http://127.0.0.1:6600/api/cron-runs`), `ZEUS_INGEST_TOKEN`, and
`ZEUS_APP_NAME` (`bkmk` when unset). Without the first or the second, nothing is sent.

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
