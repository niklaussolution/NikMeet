# Deploying Niklaus Meet to Server 2

Everything runs on **one application server** as one Docker project
named `nikmeet`, behind the Nginx that is already there.

| Name | Serves |
|---|---|
| `meet.niklaussolution.com` | Web app; `/api/*` goes to the API |
| `api.meet.niklaussolution.com` | API on its own name |
| `media.meet.niklaussolution.com` | LiveKit signalling (WebSocket) |

| Service | Port | Reachable from outside |
|---|---|---|
| web | 127.0.0.1:3100 | via Nginx only |
| api | 127.0.0.1:4100 | via Nginx only |
| postgres | 127.0.0.1:15432 | no |
| redis | 127.0.0.1:16379 | no |
| livekit signal | 17880 | via Nginx only (blocked by ufw) |
| livekit media | **17881/tcp, 17882/udp, 3478/udp (TURN)** | yes: the only new ufw rules |

**House rule:** the server may run other services and Nginx sites. Only ever
start, stop or remove `nikmeet-*` containers. Never run `docker system prune`,
`docker volume prune` or `docker compose down` in another folder, and never
edit another site's Nginx file.

---

## 0. Before you start

DNS: all three names must point to this server's public IP.

```bash
for h in meet api.meet media.meet; do getent hosts $h.niklaussolution.com; done
```

Firewall: the default for incoming traffic must be **deny**, so LiveKit's 17880
stays private.

```bash
sudo ufw status verbose | grep Default      # expect: deny (incoming)
```

## 1. Get the code

```bash
sudo mkdir -p /opt/nikmeet && sudo chown "$USER": /opt/nikmeet
git clone https://github.com/niklaussolution/NikMeet.git /opt/nikmeet
cd /opt/nikmeet
```

## 2. Settings

```bash
cp deploy/.env.production.example deploy/.env
chmod 600 deploy/.env
openssl rand -hex 24   # -> POSTGRES_PASSWORD
openssl rand -hex 32   # -> JWT_SECRET
openssl rand -hex 32   # -> LIVEKIT_API_SECRET
nano deploy/.env       # paste the values, set SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD
```

## 3. Build and start

Use this alias for the rest of the steps (or type the whole command each time):

```bash
alias nm='docker compose -f /opt/nikmeet/deploy/docker-compose.prod.yml --env-file /opt/nikmeet/deploy/.env'
```

```bash
nm --profile tools build      # first build takes a few minutes
nm up -d postgres redis
nm run --rm migrate           # create the database tables
nm run --rm seed              # create the first admin/host account
nm up -d                      # livekit, api, web
nm ps
```

After the seed works, delete `SEED_ADMIN_PASSWORD` from `deploy/.env`.

Local checks:

```bash
curl -s http://127.0.0.1:4100/api/health     # {"status":"ok",...}
curl -sI http://127.0.0.1:3100 | head -1     # HTTP/1.1 200
curl -s http://127.0.0.1:17880               # OK
```

## 4. Open the media ports

```bash
sudo ufw allow 17881/tcp comment 'nikmeet livekit tcp'
sudo ufw allow 17882/udp comment 'nikmeet livekit udp'
sudo ufw allow 3478/udp comment 'nikmeet turn udp'
```

If the server also has a firewall in the Hetzner panel, allow the same two
ports there.

## 5. HTTPS certificate (one certificate for all three names)

```bash
sudo certbot certonly --nginx --cert-name meet.niklaussolution.com \
  -d meet.niklaussolution.com -d api.meet.niklaussolution.com -d media.meet.niklaussolution.com \
  --deploy-hook "systemctl reload nginx"
```

`certonly` only gets the certificate. It does not edit any Nginx file.
Renewal is automatic, through certbot's existing timer.

## 6. Nginx site

```bash
sudo cp /opt/nikmeet/deploy/nginx/nikmeet.conf /etc/nginx/sites-available/nikmeet.conf
sudo ln -s /etc/nginx/sites-available/nikmeet.conf /etc/nginx/sites-enabled/nikmeet.conf
sudo nginx -t && sudo systemctl reload nginx
```

`reload` keeps the other sites running. If `nginx -t` fails, nothing has
changed yet: remove the symlink and send the error.

## 7. Check from outside

```bash
curl -s https://meet.niklaussolution.com/api/health
curl -s https://api.meet.niklaussolution.com/api/health
curl -s https://media.meet.niklaussolution.com        # OK
```

Then sign in at https://meet.niklaussolution.com and hold a test class from
two devices on different networks (for example office Wi-Fi and mobile data).
Check video, audio, screen share, mute and chat.

---

## Updating

```bash
cd /opt/nikmeet && git pull
nm --profile tools build
nm run --rm migrate
nm up -d
```

## Logs, stop, start

```bash
nm logs -f --tail 100 api        # or web / livekit
nm stop                          # stop Niklaus Meet only
nm up -d                         # start again
```

`nm down` removes only the `nikmeet-*` containers. Data stays in the
`nikmeet_nikmeet_pgdata` volume. Never add `-v` unless you mean to delete
the database.

## Database backup

```bash
docker exec nikmeet-postgres pg_dump -U nikmeet nikmeet | gzip > ~/nikmeet-$(date +%F).sql.gz
```
