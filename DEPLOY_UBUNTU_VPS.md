# Deploy to an Ubuntu VPS

This guide deploys the Bungad & Villareal system to a Hostinger Ubuntu VPS at
`villarealpos.com`. Nginx serves the React app and forwards API requests to
Django on the same HTTPS origin:

- App: `https://villarealpos.com`
- API: `https://villarealpos.com/api/`
- Django admin: `https://villarealpos.com/admin/`

The application server is not exposed directly to the internet. This guide
uses the default SQLite database stored on the VPS; it does not install or
require PostgreSQL. The commands assume Ubuntu 22.04 or 24.04, a fresh VPS,
SSH access with `sudo`, and a Git repository containing this project. Replace
`YOUR_GIT_REPOSITORY_URL` with the repository clone URL. Do not put passwords
or access tokens in that URL.

If Coolify is installed on the same VPS, its proxy also uses ports `80` and
`443`. This guide uses standalone Nginx instead, so stop Coolify's proxy before
starting Nginx; Coolify-managed app domains will be unavailable while that
proxy is stopped. Gunicorn uses loopback port `8001` here to avoid Coolify's
default host port `8000`.

> **Existing data:** These steps create a new SQLite database on the VPS. They
> do not transfer data from the SQLite database on your development computer.
> If that database contains records you need, make and verify a separate data
> transfer plan before switching production traffic.

## 1. Point the domain to the VPS

In Hostinger's DNS zone for `villarealpos.com`, point the root name to the VPS:

| Type | Name | Value |
|---|---|---|
| A | `@` | Your VPS public IPv4 address |

For `www`, use **one** of these options:

- Recommended: create or edit a `CNAME` named `www` pointing to
  `villarealpos.com`.
- Alternatively: if there is no `CNAME` for `www`, create or edit an `A` record
  named `www` pointing to the same VPS IPv4 address as `@`.

If the DNS panel reports a conflict, inspect all records named `www`. A
`CNAME` cannot coexist with an `A`, `AAAA`, or other record at the same name.
If `www` already has a CNAME, edit its target instead of adding an A record;
if it points to the right domain, keep it. Remove only stale/conflicting
`www` address records, not unrelated MX or TXT records. Do not enter `https://`
or a path in a DNS target.

Add AAAA records only for IPv6 addresses that reach this VPS. With the
recommended `www` CNAME, `www` inherits the root name's address records, so do
not add separate AAAA records for `www`. Remove stale AAAA records pointing to
an old server. DNS changes may take time to propagate.

Check resolution from your computer or the VPS:

```bash
dig +short villarealpos.com
dig +short www.villarealpos.com
```

Both should resolve to the VPS. Do not request the TLS certificate until DNS is
resolving correctly.

## 2. Open only the required network ports

In the Hostinger VPS firewall, allow inbound:

- TCP `22` for SSH (or your configured SSH port)
- TCP `80` for HTTP and Let's Encrypt validation
- TCP `443` for HTTPS

On the VPS, configure UFW. Make sure your SSH rule is correct before enabling
the firewall, so you do not lock yourself out:

```bash
sudo apt update
sudo apt install -y ufw
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw status
sudo ufw enable
```

Do **not** open port `8001` (Gunicorn) to the internet.

## 3. Install system packages

```bash
sudo apt update
sudo apt upgrade -y
sudo apt install -y git nginx dnsutils \
  python3 python3-venv python3-dev build-essential \
  certbot python3-certbot-nginx curl ca-certificates gnupg
```

Vite 8 requires a supported recent Node.js release (Node.js `22.12+` is suitable).
Install Node.js 22 LTS from the official NodeSource Ubuntu repository:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh
sudo -E bash /tmp/nodesource_setup.sh
sudo apt install -y nodejs
```

Then verify:

```bash
node --version
npm --version
```

Do not continue if Node.js is older than `22.12`.

## 4. Prepare for the SQLite database

Django uses SQLite when `DATABASE_URL` is unset. It creates
`backend/db.sqlite3` when migrations run, so the Gunicorn service account must
be able to write to the backend directory. This single-server configuration is
for modest write concurrency: SQLite serializes writes, so simultaneous POS
checkouts can contend and may produce `database is locked` errors. Keep one
backend instance and monitor the application logs. Do not use this setup for
multiple app replicas or heavy concurrent sales.

## 5. Get the application code onto the VPS

The example path used throughout this guide is `/srv/villarealpos/app`.
Prepare the parent directory and clone the repository as your normal SSH user:

```bash
sudo mkdir -p /srv/villarealpos
sudo chown "$USER":www-data /srv/villarealpos
sudo chmod 750 /srv/villarealpos
git clone YOUR_GIT_REPOSITORY_URL /srv/villarealpos/app
cd /srv/villarealpos/app
sudo chown -R "$USER":www-data /srv/villarealpos/app
sudo chmod 2775 /srv/villarealpos/app/backend
```

For a private repository, configure a deploy key or another secure Git
authentication method. Do not embed a personal access token in the clone URL.
The backend directory is group-writable so the `www-data` service can create
and update the SQLite database and its journal files. Keep the database out of
Git.

## 6. Create the Python environment

```bash
cd /srv/villarealpos/app/backend
python3 -m venv venv
./venv/bin/python -m pip install --upgrade pip
./venv/bin/pip install -r requirements.txt
./venv/bin/pip install gunicorn
```

Gunicorn is the production WSGI server; Django's `runserver` is for development
only. Verify the key packages installed:

```bash
./venv/bin/python -m django --version
./venv/bin/gunicorn --version
```

## 7. Configure production environment variables

The backend loads `backend/.env`, and that file is excluded from Git. Create it
from the example:

```bash
cd /srv/villarealpos/app/backend
cp .env.example .env
python3 -c 'import secrets; print(secrets.token_urlsafe(64))'
sudo nano .env
```

Set the following values in `backend/.env`. Replace the secret with the
generated value. Do not set `DATABASE_URL`; Django will use
`backend/db.sqlite3`.

```dotenv
DJANGO_SECRET_KEY=PASTE_A_NEW_RANDOM_SECRET_HERE
DJANGO_DEBUG=False
DJANGO_ALLOWED_HOSTS=villarealpos.com,www.villarealpos.com
CORS_ALLOWED_ORIGINS=https://villarealpos.com,https://www.villarealpos.com
SECURE_SSL_REDIRECT=True
SECURE_HSTS_SECONDS=3600
```

Keep the file out of Git and readable by the Gunicorn service:

```bash
sudo chown root:www-data /srv/villarealpos/app/backend/.env
sudo chmod 640 /srv/villarealpos/app/backend/.env
```

`CORS_ALLOWED_ORIGINS` is restricted to the site's HTTPS origins. The frontend
and API share an origin in this setup, but keeping an explicit allowlist avoids
the project's development fallback that allows all origins when this variable
is missing.

### Trust the local reverse proxy's HTTPS indication

The project currently enables `SECURE_SSL_REDIRECT` in production but does not
configure Django to recognize Nginx's forwarded HTTPS scheme. Without this,
Django can repeatedly redirect HTTPS requests back to HTTPS. In
`backend/core/settings.py`, add this setting near the other security settings:

```python
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
```

Only use this setting when Gunicorn is bound to `127.0.0.1` and Nginx
overwrites `X-Forwarded-Proto` as shown below. This ensures an outside client
cannot directly reach Gunicorn and spoof the proxy header.

## 8. Configure the frontend API URL and build it

Vite embeds environment values at build time. Build the production app with a
same-origin API path:

```bash
cd /srv/villarealpos/app/frontend
npm ci
VITE_API_BASE_URL=/api npm run build
```

The build output should be in `frontend/dist`. This repository includes
`package-lock.json`; `npm ci` installs its locked dependency versions.

## 9. Prepare static and uploaded-file directories

```bash
sudo mkdir -p /srv/villarealpos/app/backend/staticfiles
sudo mkdir -p /srv/villarealpos/app/backend/media
sudo chown -R www-data:www-data \
  /srv/villarealpos/app/backend/staticfiles \
  /srv/villarealpos/app/backend/media
```

Django's `collectstatic` will populate `staticfiles`; user uploads are stored in
`media`. Include the media directory in your backup plan.

## 10. Run Django migrations and create the initial owner

Run the commands as the same `www-data` user that will run Gunicorn. Django
loads the `.env` file created above:

```bash
cd /srv/villarealpos/app/backend
sudo -u www-data ./venv/bin/python manage.py check
sudo -u www-data ./venv/bin/python manage.py migrate
sudo -u www-data ./venv/bin/python manage.py createsuperuser
sudo -u www-data ./venv/bin/python manage.py bootstrap_company
sudo -u www-data ./venv/bin/python manage.py collectstatic --noinput
```

Create the superuser before running `bootstrap_company`; the bootstrap command
ensures superusers have the initial `OWNER` access grant.

Do **not** run `setup_demo_data` in production. It creates demo accounts with
known passwords. Create individual staff accounts with unique credentials and
the correct role/access grants instead.

Review any warnings from `check --deploy` before public launch. The readiness
endpoint should report SQLite.

## 11. Run Gunicorn with systemd

Create the service file:

```bash
sudo nano /etc/systemd/system/villarealpos.service
```

Add:

```ini
[Unit]
Description=Villareal POS Django API
After=network.target

[Service]
Type=simple
User=www-data
Group=www-data
WorkingDirectory=/srv/villarealpos/app/backend
EnvironmentFile=/srv/villarealpos/app/backend/.env
ExecStart=/srv/villarealpos/app/backend/venv/bin/gunicorn core.wsgi:application --bind 127.0.0.1:8001 --workers 1 --timeout 120 --access-logfile - --error-logfile -
Restart=on-failure
RestartSec=5
PrivateTmp=true
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

Load and start it:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now villarealpos
sudo systemctl status villarealpos --no-pager
```

Check the local health and readiness endpoints. Readiness should report the
configured SQLite backend:

```bash
curl -i http://127.0.0.1:8001/healthz
curl -i http://127.0.0.1:8001/readyz
```

To inspect application logs:

```bash
sudo journalctl -u villarealpos -n 100 --no-pager
sudo journalctl -u villarealpos -f
```

## 12. Configure Nginx

Create the site:

```bash
sudo nano /etc/nginx/sites-available/villarealpos
```

Add this HTTP configuration. Certbot will add the HTTPS listener in the next
step.

```nginx
server {
    listen 80;
    server_name villarealpos.com www.villarealpos.com;

    root /srv/villarealpos/app/frontend/dist;
    index index.html;
    client_max_body_size 10m;

    location /api/ {
        proxy_pass http://127.0.0.1:8001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /admin/ {
        proxy_pass http://127.0.0.1:8001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /static/ {
        alias /srv/villarealpos/app/backend/staticfiles/;
    }

    # Expense receipt uploads can contain private information. Do not serve
    # them as public static files; add an authenticated download endpoint first.
    location ~* /receipts/ {
        deny all;
    }

    location /media/ {
        alias /srv/villarealpos/app/backend/media/;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Enable the site and validate the Nginx configuration:

```bash
sudo ln -s /etc/nginx/sites-available/villarealpos \
  /etc/nginx/sites-enabled/villarealpos
sudo nginx -t
sudo systemctl reload nginx
```

If `ln` reports that the link already exists, inspect the existing
`sites-enabled/villarealpos` entry rather than creating another one.

### How `/api/` and `/admin/` are created

`/api/` and `/admin/` are URL paths on the same domain, not separate
subdomains, DNS records, or folders. This project already defines both routes
in `backend/core/urls.py`:

```python
path('admin/', admin.site.urls),
path('api/', include('api.urls')),
```

The API's individual endpoints are defined in `backend/api/urls.py`. For
example, the login endpoint is `/api/auth/login/`. To add a new API endpoint,
add its route in that API URL configuration; the `/api/` prefix is already
provided by `core/urls.py`.

The Nginx configuration above forwards requests beginning with `/api/` and
`/admin/` to Gunicorn on `127.0.0.1:8001`. Keep both `location` blocks in place.
The Django service must be running, and Step 10's `collectstatic` command
provides the static files used by the admin page. The admin account is created
with `createsuperuser` in Step 10.

After HTTPS is enabled, verify the paths in a browser:

- `https://villarealpos.com/api/docs/` — interactive API documentation.
- `https://villarealpos.com/admin/` — Django admin login; sign in with the
  superuser credentials created in Step 10.

## 13. Enable HTTPS

After both domain names resolve to the VPS and the HTTP site is reachable, get
a Let's Encrypt certificate:

```bash
sudo certbot --nginx -d villarealpos.com -d www.villarealpos.com
```

Follow the prompts and choose the option to redirect HTTP traffic to HTTPS.
Verify automatic renewal is available:

```bash
sudo certbot renew --dry-run
```

The Nginx configuration must continue sending `X-Forwarded-Proto $scheme` to
Django. With the `SECURE_PROXY_SSL_HEADER` setting in Step 7, HTTPS requests
will be recognized correctly.

After HTTPS works reliably, consider increasing `SECURE_HSTS_SECONDS` from
`3600` to `31536000` and restarting Gunicorn. The project's production settings
also enable HSTS for subdomains, so only use the longer duration if all
subdomains are served over HTTPS. Then run the production security check:

```bash
sudo nano /srv/villarealpos/app/backend/.env
# Set SECURE_HSTS_SECONDS=31536000, save, and exit.
cd /srv/villarealpos/app/backend
sudo -u www-data ./venv/bin/python manage.py check --deploy
sudo systemctl restart villarealpos
```

Direct `/media/` URLs are public in this Nginx configuration except for paths
containing `/receipts/`, which are denied. Only store files intended to be
public (such as product photos and logos) there. If staff need to view uploaded
receipts, implement an authenticated download endpoint rather than removing the
deny rule.

## 14. Verify the live deployment

Run:

```bash
sudo nginx -t
sudo systemctl is-active nginx
sudo systemctl is-active villarealpos
curl -I https://villarealpos.com/
curl -I https://www.villarealpos.com/
curl -i https://villarealpos.com/api/
curl -i http://127.0.0.1:8001/readyz
```

Expected results:

- The app pages return HTTP `200`.
- `/readyz` returns HTTP `200` and reports SQLite.
- `/api/` may return HTTP `401 Unauthorized` because API routes require login.
  That is expected and confirms the request reached Django.
- The browser should not show mixed-content, CORS, or HTTPS redirect-loop
  errors.

Log in with the superuser or the appropriate application account, then create
separate accounts for staff. Do not share the superuser account for routine POS
work.

### Add another subdomain to this same application

Use these steps when you want another hostname, such as
`portal.villarealpos.com`, to show the same React app and Django API. Replace
`portal` and `portal.villarealpos.com` with the subdomain you want.

Because this reuses the same Nginx site and Django application, `/api/` and
`/admin/` will also work on the new hostname (for example,
`https://portal.villarealpos.com/api/` and
`https://portal.villarealpos.com/admin/`). You do not create separate DNS
records for URL paths; keep the `/api/` and `/admin/` Nginx locations from
Step 12.

1. **Point the subdomain to the VPS.** In Hostinger's DNS zone for
   `villarealpos.com`, add an `A` record with name `portal` and value set to
   your VPS public IPv4 address. If you use IPv6, add an `AAAA` record with the
   correct VPS IPv6 address. Do not add an `AAAA` record if the VPS has no
   working IPv6 address.

   Wait for DNS to propagate, then check from your computer or the VPS:

   ```bash
   dig +short portal.villarealpos.com
   ```

   The result must include the VPS address before continuing.

2. **Allow the hostname in Django.** Edit the production environment file:

   ```bash
   sudo nano /srv/villarealpos/app/backend/.env
   ```

   Add `portal.villarealpos.com` to the comma-separated
   `DJANGO_ALLOWED_HOSTS` value. Add its HTTPS origin to
   `CORS_ALLOWED_ORIGINS` too, keeping the existing entries:

   ```dotenv
   DJANGO_ALLOWED_HOSTS=villarealpos.com,www.villarealpos.com,portal.villarealpos.com
   CORS_ALLOWED_ORIGINS=https://villarealpos.com,https://www.villarealpos.com,https://portal.villarealpos.com
   ```

   Save the file, then restart Django so it reads the updated values:

   ```bash
   sudo systemctl restart villarealpos
   sudo systemctl status villarealpos --no-pager
   ```

3. **Add the hostname to Nginx.** Edit the existing site:

   ```bash
   sudo nano /etc/nginx/sites-available/villarealpos
   ```

   Add `portal.villarealpos.com` to the `server_name` directive for the
   existing site. If Certbot has already added an HTTPS server block, include
   the hostname in that block's `server_name` as well. Keep the existing
   hostnames and site configuration.

   Check and reload Nginx:

   ```bash
   sudo nginx -t
   sudo systemctl reload nginx
   ```

4. **Issue or expand the TLS certificate.** The DNS must resolve to this VPS,
   and inbound ports 80 and 443 must be open. Include every name currently on
   the site's certificate as well as the new subdomain:

   ```bash
   sudo certbot --nginx --expand \
     -d villarealpos.com \
     -d www.villarealpos.com \
     -d portal.villarealpos.com
   ```

   Follow the prompts and keep HTTP-to-HTTPS redirection enabled. If the
   existing certificate covers additional names, include those names in this
   command too.

5. **Verify the subdomain.** Check Nginx and open the new HTTPS hostname:

   ```bash
   sudo nginx -t
   curl -I https://portal.villarealpos.com/
   curl -i https://portal.villarealpos.com/api/
   ```

   The app should load over HTTPS. `/api/` may return `401 Unauthorized`
   because API routes require login; that is expected.

These steps make the subdomain serve the **same** frontend and backend. To host
a different application there, configure a separate Nginx site with its own
`server_name`, frontend root or proxy target, application service, and TLS
certificate; do not point it at this site's frontend/API configuration by
accident. This deployment enables HSTS for subdomains, so every subdomain must
be served over HTTPS while that policy is active.

## 15. Back up the database and uploaded files

Back up the SQLite database and backend media directory regularly, and copy
backups off the VPS. For a consistent file copy, stop Django while copying the
database, then restart it:

```bash
sudo systemctl stop villarealpos
sudo cp /srv/villarealpos/app/backend/db.sqlite3 \
  "$HOME/villarealpos-$(date +%F-%H%M).sqlite3"
sudo systemctl start villarealpos
sudo tar -czf "$HOME/villarealpos-media-$(date +%F-%H%M).tar.gz" \
  -C /srv/villarealpos/app/backend media
```

Ensure the service is restarted if the copy fails. Test restoring the database
and media from backup before relying on them.

## 16. Deploy future code updates

Back up the SQLite database before applying schema changes. From the VPS:

```bash
cd /srv/villarealpos/app
git pull --ff-only

cd backend
./venv/bin/pip install -r requirements.txt
./venv/bin/pip install gunicorn
sudo -u www-data ./venv/bin/python manage.py check
sudo -u www-data ./venv/bin/python manage.py migrate
sudo -u www-data ./venv/bin/python manage.py collectstatic --noinput

cd ../frontend
npm ci
VITE_API_BASE_URL=/api npm run build

sudo systemctl restart villarealpos
sudo nginx -t
sudo systemctl reload nginx
```

Check service health and logs after each update:

```bash
sudo systemctl status villarealpos --no-pager
sudo journalctl -u villarealpos -n 100 --no-pager
curl -i http://127.0.0.1:8001/readyz
```

Keep the `.env` file, SQLite database, and media uploads out of Git. Never run
the production site with `DEBUG=True`, use Django's development server, or
expose Gunicorn publicly.
