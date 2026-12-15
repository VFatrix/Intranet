# Running the Avemel intranet on a machine in the office

The rented-server guide is `DEPLOYMENT.md`. This one is for the choice made
instead: a machine in the building. Same application, same Docker setup, two
differences that matter.

**The machine has no public address**, so staff on their phones cannot reach it
the way they would a website — and without a public address there is no
ordinary way to get an HTTPS certificate. Two arrangements deal with that,
below. **And the machine is the whole system**: if it is off, nobody clocks in;
if its disk dies, the HR record dies with it. So it must stay on, and its
backups must leave the building.

---

## Avemel's arrangement

The server sits in the **Chatsworth** office. Staff are in Chatsworth,
**Pinetown** and **Johannesburg**, so most of them are never on the office
network — which rules out Option B below and settles the choice: **Option A,
the Cloudflare tunnel.** Everybody, wherever they are, uses
`https://intranet-avemel.com` on their phone.

Three consequences of one server in one office serving three sites are worth
having in mind before the first day:

- **The Chatsworth internet line is now the whole company's line.** If it goes
  down, Pinetown and Johannesburg cannot clock in either. The server and router
  are on backup power already; make sure the fibre package has decent *upload*
  speed — that is the direction documents travel when Johannesburg uploads a
  sick note. The tunnel reconnects on its own when the line comes back.
- **Nobody in Johannesburg can walk over and press the power button.** The
  machine must bring the intranet back unattended after a power cut. The
  containers already restart themselves; what has to be arranged is the layer
  under them, and on Windows that means automatic sign-in as well as Docker
  Desktop starting on sign-in — see "On Windows 11". After any outage, someone
  in Chatsworth checks `docker compose ps`.
- **A stolen or dead server in Chatsworth loses everyone's HR record**, not
  just Chatsworth's. The OneDrive backup below is not optional.

If, after a few months, the Chatsworth line proves unreliable, the same
containers move to a rented server in an afternoon (`DEPLOYMENT.md`) — the
backup archive is the entire state, and restoring it there is the migration.

---

## The machine

Anything that can stay switched on and run Docker. A modern desktop PC is fine;
a small dedicated box is better because nobody will accidentally shut it down.

- **8 GB memory** is comfortable, 4 GB will do.
- **A wired network connection**, not Wi-Fi.
- **Windows 11 Pro, Ubuntu Server, or Windows Server.** Avemel is using a
  **Windows 11 machine** — see "On Windows 11" below, which is the arrangement
  in use and has one setting that decides whether the intranet survives a power
  cut. Ubuntu needs the least looking after if somebody is building a machine
  from scratch. **Windows Server is different again — see "On Windows Server"**,
  because Docker Desktop is not supported on Server editions.
- **Set it never to sleep.** On Windows 11: Settings → System → Power →
  Screen and sleep → Never, for both screen and sleep.
- **Plug it into a UPS** if the office has one. A power cut mid-write is the
  most likely way to corrupt the database.

Install Docker: Docker Desktop on Windows 11 (docker.com), or on Ubuntu:

```bash
curl -fsSL https://get.docker.com | sh
```

### On Windows 11

This is Avemel's arrangement, and it is the simplest of the three: Docker
Desktop, the tunnel, nothing else. Four settings, and the first one is the one
that matters.

1. **Docker Desktop starts when somebody signs in, not when the machine boots.**
   That is the whole difficulty with Windows as a server. Tick Docker Desktop →
   Settings → General → *Start Docker Desktop when you sign in*, and then make
   the machine sign in by itself: create a dedicated local account for it, and
   set Windows to log that account in automatically (`netplwiz`, untick "Users
   must enter a user name and password", or Sysinternals *Autologon*). Without
   this, a power cut at two in the morning leaves the intranet down until
   somebody walks into the Chatsworth office and types a password — and staff in
   Pinetown and Johannesburg cannot clock in until they do.

   The account signs itself in, so treat physical access to that machine as
   access to the HR record: it belongs in a locked room or a cupboard, not on a
   desk. Lock the screen (`Win+L`) rather than signing out — signing out stops
   Docker Desktop and with it the intranet.

2. **Windows Update must not choose its own moment.** Settings → Windows Update
   → Advanced options: set active hours to the working day so a restart lands
   overnight, and leave *Restart this device as soon as possible* off. With
   automatic sign-in above, a restart brings everything back on its own; without
   it, every patch Tuesday is an outage.

3. **Docker Desktop runs on WSL 2**, which needs virtualisation enabled in the
   machine's BIOS. If Docker Desktop complains on first start, that is what it
   is asking for. `wsl --install` from an administrator PowerShell handles the
   rest.

4. **Nothing on the Windows firewall**, and no ports published. The tunnel dials
   outward. Windows will not prompt for a firewall exception, and if something
   asks you to open one, the configuration is wrong.

The scheduled jobs go in Task Scheduler rather than a crontab — see
**Backups** and **Keeping it running** below. Set each one to *Run only when
the user is logged on*, as that account, because the Docker engine lives in its
session; a task set to run whether logged on or not will fail every night with
nobody watching.

### On Windows Server

Docker Desktop is licensed and supported only on Windows 10/11, not on Server
editions, and Windows Server's own native container support runs Windows
containers — this app's image is Linux. So on a Windows Server host, run the
intranet inside a small Ubuntu virtual machine on Hyper-V. The role is already
on the machine, the VM restarts with the host on its own, and everything else
in this document then applies inside the VM word for word.

First check what else the server does. **If it is a domain controller, do not
add Hyper-V to it** — use a different machine, or a VM on an existing
virtualisation host.

1. **Add the role.** Server Manager → Add Roles and Features → Hyper-V. Reboot.
2. **Virtual switch.** Hyper-V Manager → Virtual Switch Manager → new
   **External** switch bound to the physical network adapter. Leave "Allow
   management operating system to share this network adapter" ticked.
3. **Create the VM.** Generation 2, 2 virtual processors, **4096 MB startup
   memory with dynamic memory enabled up to 8192 MB**, an 80 GB virtual hard
   disk, connected to the external switch, booting the Ubuntu Server 24.04 LTS
   ISO.
4. **Secure Boot.** VM Settings → Security → Secure Boot template →
   **Microsoft UEFI Certificate Authority**. Ubuntu will not boot on a
   Generation 2 VM under the default Windows template.
5. **Start it automatically.** VM Settings → Automatic Start Action → *Always
   start this virtual machine automatically*; Automatic Stop Action →
   *Shut down the guest operating system*. This is what makes the intranet
   come back after a power cut without anybody logging in.
6. **Install Ubuntu** with OpenSSH server selected, give it a static address
   or a DHCP reservation, then install Docker in it with the command above.

Run Docker inside the VM. With the tunnel, the VM only needs outbound
connectivity. For office-only HTTPS, allow TCP 443 on the VM from the office
subnet as described in Option B.

A Hyper-V checkpoint is not a backup — it captures the disk mid-write. Use
`scripts/backup.sh` (below) for the database, and take a checkpoint only
before an upgrade.

## How staff will reach it

### Option A — through a Cloudflare tunnel (recommended)

Staff use a real address, `https://intranet-avemel.com`, from the office, a
depot, a truck or home. The machine dials *out* to Cloudflare, so nothing is
opened on the office firewall and no static office IP is needed. Cloudflare
provides and renews the HTTPS certificate. The free plan is enough. Use Docker
Compose 2.24.4 or later.

Once:

1. The intranet has its own domain, **`intranet-avemel.com`** — deliberately
   separate from `avemel.com`, which carries the company's email and is not
   touched by any of this.

   Put `intranet-avemel.com` on Cloudflare (free plan): **Add a site**, then
   change the domain's nameservers at the registrar you bought it from to the
   two Cloudflare names. This is harmless — a brand-new domain has nothing on
   it to break. (If it was bought at Cloudflare itself, it is already there
   and this step is done.)

2. In Cloudflare: **Zero Trust → Networks → Tunnels → Create a tunnel**. Name it
   `avemel-intranet`. Copy the **token** it shows.
3. Under the tunnel's **Public hostnames**, add a hostname with the
   **Subdomain** left blank and **Domain** `intranet-avemel.com` — the address
   itself, nothing in front of it — pointing to service **HTTP**, URL
   **`caddy:8080`**. Update this service URL on existing tunnels before bringing
   up the new Compose stack. Leave the origin Host header at its default so it
   matches `AVEMEL_DOMAIN`.
4. In the Cloudflare zone, enable **SSL/TLS → Edge Certificates → Always Use
   HTTPS**. Keep Cloudflare's visitor IP header enabled, leave Pseudo IPv4
   disabled or in **Add Header** mode, and keep Workers that can rewrite client
   identity headers off this hostname.

Then on the machine, in the project folder:

```bash
cp .env.deploy.example .env
# edit .env: set SESSION_SECRET, TUNNEL_TOKEN and AVEMEL_DOMAIN
docker compose -f docker-compose.yml -f docker-compose.tunnel.yml up -d --build
```

Check `https://intranet-avemel.com/api/health` after the containers start and
confirm HTTP redirects to HTTPS. Compose gives the connector a fixed address
on a Docker network it shares with Caddy. Caddy accepts HTTPS-originated
requests from that address, validates Cloudflare's visitor IP, and forwards one
client address to the app. The backend uses a separate internal network shared
with Caddy. The stack publishes no origin ports to the host. If the edge
subnet overlaps another network, set `AVEMEL_TUNNEL_SUBNET` and set
`AVEMEL_TUNNEL_CONNECTOR_IP` to an unused address in that subnet.

### Option B — office network only over HTTPS

Reserve a fixed IPv4 address on the office router for the server or VM running
Docker. Restrict inbound TCP 443 to the intended office subnet with an upstream
firewall or Docker-aware forwarding rules. Keep router port forwarding disabled.
This option requires Docker Compose 2.24.4 or later. Caddy publishes HTTPS on
the specified LAN address and connects to
the app over the private Compose network.

```bash
cp .env.deploy.example .env
# edit .env: set SESSION_SECRET and AVEMEL_LAN_IP (for example 192.168.1.50)
# remove ALLOW_INSECURE_COOKIES if migrating from the older HTTP setup
docker compose -f docker-compose.yml -f docker-compose.lan.yml up -d --build
docker compose -f docker-compose.yml -f docker-compose.lan.yml cp caddy:/data/caddy/pki/authorities/local/root.crt ./avemel-office-ca.crt
```

Distribute the public CA certificate through IT's trusted device management
channel and install it as a trusted root on each client. Keep the Caddy data
volume protected and persistent so certificate renewals use the same CA.
Staff then visit `https://192.168.1.50`, substituting the configured address.
Verify that a managed office device trusts the certificate, the server has no
LAN listener on port 3000, and the intranet is unreachable from other networks.
Use Option A for staff who need off-site access.

## Loading the staff

Exactly as in `DEPLOYMENT.md` — bootstrap, then import the roster:

```bash
docker compose exec app npx tsx scripts/bootstrap.ts
docker compose cp staff-import.csv app:/app/data/staff-import.csv
docker compose exec app npx tsx scripts/import-staff.ts /app/data/staff-import.csv --dry-run
docker compose exec app npx tsx scripts/import-staff.ts /app/data/staff-import.csv
```

## Backups — and getting them out of the building

Everything in `DEPLOYMENT.md` applies. The nightly backup:

```cron
0 2 * * * cd /opt/avemelintranet && docker compose exec -T app bash /app/scripts/backup.sh >> /var/log/avemel-backup.log 2>&1
```

(On Windows 11, the same command in Task Scheduler, daily at 02:00, as the
auto-login account and *Run only when the user is logged on*. On Windows Server
it runs in the Ubuntu VM's own crontab, not on the host.)

**If the server already has a backup system**, point it at the folder the
nightly script writes to and you are done — the archives are ordinary files:

```
/var/lib/docker/volumes/avemelintranet_avemel-data/_data/backups/
```

Each one is self-contained and restores on any machine with Docker. That is
better than backing up the live database file directly, which can capture a
half-written page; the script's copy is taken safely and checked before it is
kept.

On an office machine, copying the backup *off* the machine is not a nicety.
Theft, fire, a failed disk and ransomware are all ordinary office events, and
each takes the backups with the original. Avemel already runs Microsoft 365,
and OneDrive is a perfectly good destination:

```bash
# once: rclone config   → new remote, type "onedrive", sign in
# nightly, after the backup:
30 2 * * * rclone copy /var/lib/docker/volumes/avemelintranet_avemel-data/_data/backups onedrive:Avemel-Intranet-Backups
```

Those archives contain identity numbers, salaries, medical certificates and
bank details. Keep the OneDrive folder restricted to one or two people.

**Test a restore once, now**, on any other machine with Docker, so the first
time is not during an emergency. The steps are in `DEPLOYMENT.md`.

## Keeping it running

```cron
0 3 1 * * cd /opt/avemelintranet && docker compose exec -T app npx tsx scripts/run-accrual.ts
```

Updating to a new version:

```bash
git pull
docker compose -f docker-compose.yml -f docker-compose.tunnel.yml up -d --build
```

(Use the same `-f` files you started with.) The database is on a volume and
survives rebuilds untouched.

If the machine reboots, Docker restarts everything on its own — provided the
machine signs itself in and Docker Desktop starts with that session, above.
Check after any restart:

```bash
docker compose ps
```

## Before staff use it

- [ ] `SESSION_SECRET` set to a freshly generated value.
- [ ] Option A: the padlock shows at `https://intranet-avemel.com` on a phone
      **off** the office Wi-Fi. Option B: the address works on a phone **on** it.
- [ ] Machine set never to sleep; on a UPS.
- [ ] **Pull the plug and put it back**, with nobody logged in. The intranet
      must come back on its own within a few minutes — on Windows that proves
      automatic sign-in and Docker Desktop's start-on-sign-in are both really
      set. It is the one test worth doing before staff depend on it.
- [ ] Nightly backup running, copied to OneDrive, and **one restore tested**.
- [ ] Six-day staff marked, or their leave entitlement is wrong.
- [ ] Your own admin password changed from the temporary one.
- [ ] Staff told the address.
