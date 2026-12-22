# Deploying the Avemel intranet

Everything needed to put this on a rented server and keep it there. Running it
on **a machine in the office** instead? That is `DEPLOYMENT-OFFICE.md` — same
application, different arrangement for reaching it and for backups.

---

## What is actually being hosted

**There is no separate database to host.** The whole thing is one Node
application plus a single SQLite file sitting next to it on disk. Nothing to
provision, no monthly database bill, no connection strings to manage.

That has one consequence worth understanding, because it drives every decision
below: **the app must run on one machine with a disk that persists.** Two
things live on that disk and nowhere else —

```
/app/data/avemel.db     every employee, leave request, loan and attendance record
/app/data/uploads/      every contract, payslip, sick note, ID copy and warning letter
```

Together, that is Avemel's HR record. It is not reconstructible from anywhere
else. Backing it up is not an optional extra; see **Backups** below.

This also rules out Vercel, Netlify and anything else serverless. Their
filesystems are wiped between requests, so the database and every uploaded
payslip would silently vanish. Running there means moving to a hosted Postgres
and object storage first — worth doing if the group ever outgrows one server,
not worth doing for a few hundred staff.

## What to run it on

A single small virtual server is enough and will stay enough:

| | |
| --- | --- |
| Memory | **4 GB.** The running app is happy in 1 GB, but `--build` compiles a Next.js production build (`npm run build` in the Dockerfile) and the kernel will kill that on a 1 GB box. On 2 GB, add 2 GB of swap before the first build. |
| Disk | 20 GB, mostly for uploaded documents |
| Cost | roughly R250–600 a month |

Where matters more than size. A South African provider (Xneelo, Afrihost) keeps
the data in the country and the app quick for staff on local networks. Hetzner
or DigitalOcean are cheaper and perfectly good, with the data then sitting in
Europe or the United States — allowed under POPIA, but it is a decision to make
deliberately rather than by accident.

An on-premises machine at the office works too, and is the cheapest option, but
the app is then only reachable when the office has power and internet. For
something staff clock in on every morning, that is a real risk.

## Two ways to reach it

A rented server can be published either way, and the choice matters more than
it looks:

**Caddy, with the domain pointed at the server** (`--profile public`, below).
Caddy gets its own Let's Encrypt certificate. One less dependency, and the
obvious choice for a server that is going to stay put.

**A Cloudflare tunnel** (`docker-compose.tunnel.yml`, documented in
`DEPLOYMENT-OFFICE.md`). The same override file works here — it is not
office-only. Nothing inbound is opened at all, Cloudflare renews the
certificate, and the public address is bound to the *tunnel* rather than to
this server's IP address.

That last point is the deciding one **if the machine might ever move** — from a
rented server to the office, or between providers. With the tunnel, moving the
machine means starting `cloudflared` on the new one; the address does not
change, there is no DNS edit, no propagation wait, no new certificate and
nothing to announce to staff. With an A record pointing at an IP, the same move
is a scheduled outage. See **Moving the server** below.

Do not run both at once.

## Putting it up

With Caddy, the server needs a domain name pointed at it, Docker installed, and
ports 80 and 443 open. Then:

```bash
git clone https://github.com/avennaidu/avemelintranet.git
cd avemelintranet

cp .env.deploy.example .env
nano .env                    # set AVEMEL_DOMAIN, and generate SESSION_SECRET:
                             # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

docker compose --profile public up -d --build
```

`--profile public` starts Caddy alongside the app. Caddy obtains an HTTPS
certificate on its own within a minute or so, and renews it from then on.
There is nothing to buy and nothing to remember.

**For the tunnel**, set `TUNNEL_TOKEN` and `AVEMEL_DOMAIN` in `.env`, leave ports
80 and 443 closed, and configure the Cloudflare service URL as `http://caddy:8080`
using the [office tunnel instructions](DEPLOYMENT-OFFICE.md#option-a--through-a-cloudflare-tunnel-recommended).
Start it with both files:

```bash
docker compose -f docker-compose.yml -f docker-compose.tunnel.yml up -d --build
```

Adding `COMPOSE_FILE=docker-compose.yml:docker-compose.tunnel.yml` to `.env`
saves repeating the flags on every later command. Cloudflare provides the
certificate in this mode, so there is none on the server.

Check it came up:

```bash
docker compose ps
curl -s https://intranet-avemel.com/api/health     # {"ok":true,"staff":0}
```

### Loading the staff

```bash
# Divisions, leave types, public holidays — no invented people.
docker compose exec app npx tsx scripts/bootstrap.ts

# Then load the roster. Copy the CSV onto the server first.
docker compose cp staff-import.csv app:/app/data/staff-import.csv
docker compose exec app npx tsx scripts/import-staff.ts /app/data/staff-import.csv --dry-run
```

Review the dry run. Existing accounts can be updated without producing an
export. For an initial import that creates accounts, explicitly name an unused
JSON file in a private directory owned by the import user. For example, in the app
container (create the directory once):

```bash
docker compose exec app mkdir -m 700 /app/data/credential-handoff
docker compose exec app npx tsx scripts/import-staff.ts /app/data/staff-import.csv --credentials-out /app/data/credential-handoff/first-import.json
```

For a CLI import run directly on Windows, use an existing directory on a local
NTFS drive whose protected ACL grants access only to your user, SYSTEM or local
Administrators. The directory must be owned by the import user and reached
through trusted parents without reparse points. For example, create a
new directory outside the repository and then set its ACL in PowerShell:

```powershell
$deliveryFolder = New-Item -ItemType Directory -Path (Join-Path $env:LOCALAPPDATA 'Avemel-CredentialHandoff')
$deliverySid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$deliveryAcl = [Security.AccessControl.DirectorySecurity]::new()
$deliveryAcl.SetOwner($deliverySid)
$deliveryAcl.SetAccessRuleProtection($true, $false)
$deliveryAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($deliverySid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
Set-Acl -LiteralPath $deliveryFolder.FullName -AclObject $deliveryAcl
npm run staff:import -- data/staff-import.csv --credentials-out (Join-Path $deliveryFolder.FullName 'first-import.json')
```

Keep the export directory out of shared folders, sync, backups, and version
control. The command writes `first-import.json.pending` before committing the
roster. After SQLite commits, it publishes `first-import.json` through an
exclusive hard link on the same filesystem. Use only the JSON file from a run
that confirmed publication. Open it in a trusted text viewer, give each
employee their own sign-in identifier and temporary password in person, then
remove both files for that run. Employees choose a new password at first sign-in.

**After a failure or interruption**, treat pending files as unusable even if
their contents look complete. SQLite and filesystem publication are separate
operations. An incomplete run may have committed accounts without confirming
the JSON publication. Compare the roster with the intended batch before retrying.
If the accounts were never created, correct the destination and retry with a
new filename. If accounts were created, an administrator verifies each employee
through the usual HR process and uses **Reset password** on the staff record.
Give the replacement in person. The reset revokes existing sessions, and
reimporting the roster preserves existing passwords. For a first import with
no usable administrator login, arrange a verified pre-import recovery point in
advance and use the authorised restore procedure below if reissue is unavailable.

The CLI leaves pending paths for the operator to review and remove. After a
failure, remove only files you can attribute to the failed run with the directory
under your control. Node's filesystem APIs do not provide portable, handle-based
unlink or link publication. The CLI verifies file identity and content around
publication and relies on a private directory protected from concurrent changes
by other processes using the same account. POSIX requires an owner-only
directory, trusted parents and a filesystem that supports exclusive creation
and hard links. Windows requires local NTFS and verifies the ACL on the open file.

After the first import, use **Back office → Staff → Import from a file** to
hand out temporary credentials from the administrator screen without an export.
Keep credential columns out of all roster uploads. Employee numbers, identity
numbers and email addresses remain supported roster fields.

## Hardening a rented server

An office machine sits behind the office router. A rented server is on the
public internet and is being scanned within the hour. Before the staff data
goes on it:

- **SSH keys only.** `PasswordAuthentication no` and `PermitRootLogin no` in
  `/etc/ssh/sshd_config`; an ordinary user with sudo for day-to-day work.
- **Deny inbound by default.** `ufw default deny incoming`, `ufw allow 22`,
  `ufw enable`. With the tunnel, that is the whole firewall — 80 and 443 stay
  shut, because the tunnel dials outward.
- **Automatic security updates.** `unattended-upgrades`.
- **fail2ban** on SSH, or restrict port 22 to the office's fixed address.

Bill it to a company card. On rented hardware a lapsed invoice is a realistic
way to lose the HR record, because providers reclaim unpaid instances and the
disk goes with them — which is another reason the off-site copy below is not
optional.

**A provider snapshot is not a backup.** It images the disk mid-write, so it
can preserve a half-written database page. Snapshots are for upgrades.

## Backups

**This is the part that matters.** Everything else can be rebuilt from the
repository in twenty minutes. The database and the uploads cannot be rebuilt at
all.

Run a backup nightly from the host's crontab:

```cron
0 2 * * * cd /opt/avemelintranet && docker compose exec -T app bash /app/scripts/backup.sh >> /var/log/avemel-backup.log 2>&1
```

The script copies the database through SQLite's online-backup API rather than
`cp`, so it is safe to run while staff are using the app — a plain file copy
under a live writer can capture a half-written page and produce a backup that
restores to a corrupt database, which you would only discover on the day you
needed it. Every backup is then read back and integrity-checked, one containing
no staff is refused, and backups older than thirty days are pruned.

**A backup on the same disk as the original is not a backup.** A failed disk
takes both. Copy each night's archive off the server as well — to Backblaze B2,
S3, or simply another machine:

```cron
30 2 * * * rclone copy /var/lib/docker/volumes/avemelintranet_avemel-data/_data/backups remote:avemel-backups
```

Those archives contain identity numbers, salaries, medical certificates and
bank details. Wherever they land must be encrypted and access-controlled, and
under POPIA that is your obligation, not the hosting provider's.

### Restoring

```bash
docker compose stop app
docker compose exec -T app bash /app/scripts/restore.sh /app/data/backups/avemel-2026-09-04_020000.tar.gz
docker compose start app
```

The restore refuses a damaged or unreadable archive before touching anything,
and moves the existing data aside rather than deleting it, so restoring the
wrong archive can itself be undone.

**Test a restore before you need one.** Do it once now, on a throwaway server,
so the first time is not during an emergency.

## Moving the server

Renting first and moving into the office later is a sensible order — the system
is in use in a day, and the office machine can be built without pressure. The
move is an afternoon, and the reason is that **the backup archive is the entire
state**: one archive from `scripts/backup.sh` holds the database and every
uploaded document, so restoring it on the new machine *is* the migration.
There is no database to dump separately and no object store to sync.

1. Build the new machine as far as a running app — Docker, clone, `.env`, and
   `docker compose -f docker-compose.yml -f docker-compose.tunnel.yml up -d --build caddy`.
   Start the connector during the cutover below.
2. Out of hours, on the old machine: `docker compose stop app`, then run
   `scripts/backup.sh` once more so the final archive has no writer.
3. Copy that archive across and restore it with `scripts/restore.sh`.
4. Stop `cloudflared` on the old machine, **then** start it on the new one with
   the same `TUNNEL_TOKEN`. Stopping the old one first is not optional:
   Cloudflare will happily run several replicas of one tunnel, and two live
   replicas means some staff reach the old machine and some the new, with two
   diverging copies of the HR record and no clean way back.
5. Check `/api/health` and confirm the staff count matches.
6. Keep the old machine paid up and switched off for a fortnight as a fallback.

Then **redo the backup and accrual crontab on the new machine.** Neither
travels with the archive, and a migration that ends with a working intranet and
no nightly backup is worse than where it started, because everybody now assumes
it is covered.

Nothing in the move requires the data to be re-imported. A plan that involves
re-running `import-staff.ts` is the wrong plan: it would discard every leave
balance, clock-in and uploaded document accrued since the first import.

## Keeping it running

```bash
# Monthly leave accrual. It is idempotent, so a repeat run changes nothing.
0 3 1 * * cd /opt/avemelintranet && docker compose exec -T app npx tsx scripts/run-accrual.ts
```

Deploying a change:

```bash
git pull
docker compose --profile public up -d --build
```

The database is on a volume, so it survives rebuilds untouched. New columns are
added automatically at startup.

Logs:

```bash
docker compose logs -f app
docker compose logs -f caddy
```

## Before staff use it

- [ ] `SESSION_SECRET` set to a freshly generated value, not the placeholder.
- [ ] HTTPS working — visit the domain and check the padlock.
- [ ] Nightly backup running, and **one restore tested**.
- [ ] Backups copied off the server.
- [ ] Six-day staff marked as such, or their leave entitlement is wrong.
- [ ] Your own admin password changed from the temporary one.
- [ ] Staff told the address, and given their passwords.

## A note on HTTPS

Production requires HTTPS and sets `Secure` on session cookies. Remove
`ALLOW_INSECURE_COOKIES` from older deployment environments. Production rejects
the opt-out at startup. Use `npm run dev` for localhost HTTP.

Keep port 3000 private on the Compose network. Public and LAN Caddy deployments
terminate TLS. Tunnel deployments terminate TLS at Cloudflare and route through
a private Caddy listener that accepts only the configured connector address.
Caddy replaces the forwarded host, scheme and client address at the proxy
boundary. Cookie security uses the server environment independently of request
headers.
For an office-only setup, use
[Caddy with an internal certificate](DEPLOYMENT-OFFICE.md#option-b--office-network-only-over-https).

Clock-in location capture is switched off by default and needs HTTPS too —
browsers will not hand out a position otherwise. Once the certificate is in
place, set your real premises under **Settings → Clock-in sites** and turn it
on under **Settings → Clock-in location**.

---

## The demonstration copy

There is a throwaway copy of the app on Vercel, for showing people what it does
without giving them the real system. It is not how Avemel runs the intranet.

It is switched on by `DEMO_MODE=1`, which changes three things:

- The database and the uploaded files are written to the platform's scratch
  space, not to disk. Vercel keeps nothing between cold starts, so the demo
  rebuilds itself from nothing each time.
- An empty database fills itself with the invented company on first use, so
  there is nothing to provision and nothing to restore.
- Every page carries a strip saying it is a demonstration and that anything
  entered will be wiped.

Everybody in the demonstration company is invented and their email addresses
are on a demonstration domain of their own, so no real address is ever
published beside a password everybody knows.

Two things the demonstration copy cannot do, both for the same reason — a
serverless host gives each instance its own scratch space:

- Being signed in can lapse. Sessions live in the database, so a request
  answered by a second instance does not know about a sign-in that happened on
  the first, and lands back on the sign-in page. Signing in again continues.
- Nothing entered survives. Uploads and edits go to that instance's scratch
  space and are gone when it is recycled.

Neither happens on the office server, which keeps one database on one disk and
backs it up nightly.

Never point `DEMO_MODE` at a real database, and never load real staff details
into the demonstration copy. Real data belongs on the office server, where it
is backed up. See DEPLOYMENT-OFFICE.md.
