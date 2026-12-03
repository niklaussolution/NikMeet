# Niklaus Meet

Web video meetings and online classes with manual attendance. Planning docs are in [docs/](docs/).

## Structure
- `apps/api`: NestJS API (auth, meetings, attendance, LiveKit tokens/webhooks), Prisma + PostgreSQL
- `apps/web`: Next.js frontend
- `infra/`: LiveKit config
- `docker-compose.yml`: local Postgres, Redis, LiveKit

## Local ports (chosen to avoid clashing with other services on this machine)
| Service | Host port |
|---|---|
| Web (Next.js) | 3100 |
| API (NestJS) | 4100 |
| PostgreSQL | 15432 |
| Redis | 16379 |
| LiveKit HTTP/WS | 17880 |
| LiveKit RTC TCP | 17881 |
| LiveKit RTC UDP | 17900–17950 |

The compose project is named `nikmeet`, so `docker compose down` only affects this project's containers.

## First-time setup
```powershell
npm install
copy apps\api\.env.example apps\api\.env   # then set JWT_SECRET and the seed admin values
npm run infra:up
npm run db:migrate
npm run db:seed
```

## Run
```powershell
npm run dev:api
npm run dev:web
```
Open http://localhost:3100 and sign in with the seed admin account.
