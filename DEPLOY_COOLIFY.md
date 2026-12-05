# Deploy with the Coolify Control Panel

This guide deploys the React SPA and Django API as separate Git-based Nixpacks
applications, with SQLite stored on a Coolify persistent volume. It uses:

- Frontend: `https://villarealpos.com` and `https://www.villarealpos.com`
- API and Django admin: `https://api.villarealpos.com`
- Database: SQLite at `data/db.sqlite3` in the backend container's working directory

Replace these hostnames if you use a different domain. This is a Coolify
Control Panel guide; the existing [Ubuntu VPS guide](./DEPLOY_UBUNTU_VPS.md)
continues to describe the standalone Nginx/systemd setup.

## Important deployment notes

- The repository has no Dockerfile or Docker Compose file. This guide uses
  separate Nixpacks resources for `frontend/` and `backend/`.
- No PostgreSQL resource is required. Django supports SQLite by default, and
  this guide explicitly places its database on persistent storage.
- SQLite is suitable only for a single backend instance and modest write
  concurrency. Do not scale the backend to multiple replicas; simultaneous POS
  writes can contend for SQLite's database-wide write lock. Monitor for
  `database is locked` errors.
- The frontend's `VITE_API_BASE_URL` is embedded during the build. Set it before
  building and redeploy after changing it.
- Gunicorn is not currently in `backend/requirements.txt`; the backend
  application's install command below installs it.
- The backend uses local filesystem storage for uploads. A persistent volume
  preserves uploaded QR images, but does not make them available over HTTP.
  Gunicorn also does not serve Django's collected static files. Before relying
  on uploaded QR images or the styled Django admin in production, configure a
  web server or object-storage solution to serve `/media/` and `/static/`.
  The Nginx locations in the Ubuntu guide show the required paths. Do not treat
  a successful Coolify deploy as proof these files are served.

Coolify references: [Nixpacks deployment](https://coolify.io/docs/applications/builds/nixpacks/deploy),
[environment variables](https://coolify.io/docs/applications/configuration/environment-variables),
and [persistent storage](https://coolify.io/docs/knowledge-base/persistent-storage).

## 1. Prepare the server and DNS

1. Install Coolify on the Ubuntu VPS and add the VPS as a Coolify server.
2. In the VPS/provider firewall, allow SSH and inbound TCP ports `80` and `443`.
   Do not expose the backend's port `8000` publicly.
3. In your DNS panel, point the root name and API subdomain to the VPS IPv4
   address, then configure `www` as a CNAME to the root name:

   | Type | Name | Value |
   |---|---|---|
   | A | `@` | VPS IPv4 address |
   | A | `api` | VPS IPv4 address |
   | CNAME | `www` | `villarealpos.com` |

   If `www` already has a CNAME, edit its target rather than adding another
   record. A CNAME cannot coexist with A/AAAA records at `www`; remove only
   stale/conflicting `www` address records. Do not enter `https://` or a path
   in the CNAME target. Add AAAA records only if the VPS has working IPv6; a
   `www` CNAME inherits the root's address records. Wait for DNS to resolve
   before requesting Coolify-managed HTTPS certificates.

## 2. Create a Coolify project

1. In Coolify, open the target **Project** and **Production** environment (or
   create them).
2. Keep the frontend and backend in the same Coolify environment.
3. Connect the Git provider/repository that contains this project. For a
   private repository, use Coolify's Git App or deploy-key integration; do not
   put a personal access token in a repository URL.

## 3. Prepare the backend's persistent storage

The backend uses a relative SQLite URL so its database can live on a persistent
volume rather than in the disposable container filesystem. The Nixpacks
application working directory is normally `/app`; confirm this in the
application Terminal before creating the storage mount.

When configuring the backend in the next step:

- Set `DATABASE_URL=sqlite:///data/db.sqlite3`.
- Add a Coolify persistent volume mounted at `/app/data` (or the equivalent
  `<application working directory>/data` if the working directory differs).
- Ensure the app's runtime user can write to the mounted directory.

The URL is not a secret. The backend settings parse this relative SQLite path
against the application's working directory. Before running migrations,
verify the effective path in the Coolify Terminal:

```sh
pwd
python manage.py shell -c "from django.conf import settings; print(settings.DATABASES['default']['ENGINE']); print(settings.DATABASES['default']['NAME'])"
```

Confirm that the engine is SQLite and the database file resolves inside the
persistent `data/` mount. Do not continue if it resolves elsewhere.

## 4. Create the Django backend application

1. Select **+ New** and create an application from the connected Git repository.
2. Select the production branch.
3. Under **General** / **Build pipeline**, configure:

   | Setting | Value |
   |---|---|
   | Build strategy | Nixpacks |
   | Base Directory | `/backend` |
   | Output type | Web application |
   | Internal exposed port | `8000` |

4. Set the **Install Command** to:

   ```sh
   pip install -r requirements.txt && pip install gunicorn
   ```

5. Set the **Start Command** to:

   ```sh
   gunicorn core.wsgi:application --bind 0.0.0.0:8000 --workers 1 --timeout 120
   ```

6. Add these values under the backend resource's **Environment Variables**.
   Mark `DJANGO_SECRET_KEY` as a secret/locked value where the installed
   Coolify version supports it. `DATABASE_URL` below is a non-secret SQLite
   path.

   ```dotenv
   DJANGO_SECRET_KEY=<generate-a-new-random-secret>
   DJANGO_DEBUG=False
   DJANGO_ALLOWED_HOSTS=api.villarealpos.com
   CORS_ALLOWED_ORIGINS=https://villarealpos.com,https://www.villarealpos.com
   SECURE_SSL_REDIRECT=True
   SECURE_HSTS_SECONDS=3600
   DATABASE_URL=sqlite:///data/db.sqlite3
   ```

   Generate a new Django secret; do not copy the development secret or commit
   it. Keep `DJANGO_DEBUG=False`.

7. In **Domains**, assign `https://api.villarealpos.com` to the backend and let
   Coolify provision HTTPS. The app listens internally on port `8000`; do not
   add a public firewall rule for that port.
8. If the resource supports a health check, use port `8000` and path
   `/readyz`. It should report readiness with SQLite configured.
9. Add a separate persistent volume for uploaded files. Verify the container's
   configured media directory (`MEDIA_ROOT`) and mount storage at that exact
   path. In this project it resolves to the backend application's `media/`
   subdirectory. Redeploy after adding storage.

### Configure HTTPS proxy awareness

The project enables `SECURE_SSL_REDIRECT` in production. Django must recognize
Coolify's forwarded HTTPS scheme or it may redirect HTTPS requests repeatedly.
In `backend/core/settings.py`, add this setting near the other security
settings:

```python
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
```

Use this only when Coolify is the trusted reverse proxy and the backend port is
not publicly reachable. Commit and deploy this change before enabling
`SECURE_SSL_REDIRECT=True`.

## 5. Run Django initialization commands

After the backend container is deployed, open its **Terminal** in Coolify and
run commands from the backend application directory:

```sh
python manage.py check --deploy
python manage.py migrate
python manage.py collectstatic --noinput
python manage.py createsuperuser
python manage.py bootstrap_company
```

Create the superuser before `bootstrap_company`; the bootstrap command gives
superusers the initial Owner grant. For later deployments, run migrations as a
pre-deployment command if your Coolify version supports it, or run
`python manage.py migrate` in the application Terminal before using a new
release.

Do **not** run `setup_demo_data` in production. Create individual employee
accounts with unique credentials and the intended roles.

## 6. Create the React frontend application

1. Select **+ New** and create another application from the same Git repository
   and production branch.
2. Configure **General** / **Build pipeline**:

   | Setting | Value |
   |---|---|
   | Build strategy | Nixpacks |
   | Base Directory | `/frontend` |
   | Site type | SPA (single-page application) |
   | Output type | Static site |
   | Publish Directory | `/dist` |

   The SPA site type is needed for client-side routes such as the cashier and
   employee portals.

3. Use `npm ci` as the install command and `npm run build` as the build
   command. This repository includes `frontend/package-lock.json`.
4. Add this frontend environment variable and mark it **Available during
   build**:

   ```dotenv
   VITE_API_BASE_URL=https://api.villarealpos.com/api
   ```

   It is a public API URL, not a secret. The frontend must be rebuilt whenever
   this value changes.

5. Assign `https://villarealpos.com` and `https://www.villarealpos.com` under
   **Domains**. Let Coolify create the certificates.

## 7. Deploy and verify

Deploy the backend first, then the frontend. Review each resource's
**Deployment Logs** and **Runtime Logs**; confirm the containers remain
healthy.

Check the public URLs:

- `https://villarealpos.com/` — React application.
- `https://api.villarealpos.com/healthz` — backend health.
- `https://api.villarealpos.com/readyz` — backend/database readiness.
- `https://api.villarealpos.com/api/docs/` — API documentation.
- `https://api.villarealpos.com/admin/` — Django admin.

`/api/` may return `401 Unauthorized` when opened without a token; that is
expected. Sign in through each intended portal and check browser developer
tools for failed API calls, CORS errors, mixed content, or HTTPS redirect
loops.

Before using POS payments, verify that uploaded QR images load from the
configured `/media/` URL. Before relying on the Django admin, verify its CSS
and JavaScript load from `/static/`. These checks require the static/media
serving setup described in **Important deployment notes**; a persistent
volume by itself is not a web server.

## 8. Backups and future deployments

- Back up the SQLite database file in the persistent `data/` volume and the
  backend media volume to an off-server destination. Take a consistent backup:
  stop the backend before copying the SQLite file, then restart it, or use a
  SQLite-aware backup tool. Test restoring both the database and media files.
- Use Coolify's deployment history to inspect a release or roll back. Back up
  the database before schema-changing releases.
- Keep secrets in Coolify's Environment Variables, not in Git. Never deploy
  with `DJANGO_DEBUG=True`, expose a database file publicly, or use Django's
  development server for production.

For data export/import, the manual security checks, and the standalone Nginx
configuration for serving `/static/` and `/media/`, see
[DEPLOY_UBUNTU_VPS.md](./DEPLOY_UBUNTU_VPS.md).
