#!/usr/bin/env python3
"""
Smoke test for the POS backend features.  No extra packages needed.
Run with the backend already running:  python scripts/smoke_test_pos.py
"""
import datetime
import json
import sys
import urllib.error
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8000/api').rstrip('/')
USER, PASSWORD = 'demo_cashier', 'DemoCashier!2026'

results = []


def call(method, path, body=None, token=None, business=None):
    req = urllib.request.Request(
        f'{BASE}{path}',
        data=json.dumps(body).encode() if body is not None else None,
        method=method,
        headers={'Content-Type': 'application/json'},
    )
    if token:
        req.add_header('Authorization', f'Token {token}')
    if business:
        req.add_header('X-Business', business)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read().decode() or 'null'
            return resp.status, json.loads(raw)
    except urllib.error.HTTPError as err:
        raw = err.read().decode() or 'null'
        try:
            return err.code, json.loads(raw)
        except ValueError:
            return err.code, raw
    except urllib.error.URLError as err:
        sys.exit(f'Cannot reach {BASE} ({err.reason}). Is the backend running?')


def check(name, ok, detail=''):
    results.append(ok)
    print(f"  {'PASS' if ok else 'FAIL'}  {name}" + (f'   -> {detail}' if (detail and not ok) else ''))


print(f'Testing {BASE}\n')
status, login = call('POST', '/auth/login/', {'username': USER, 'password': PASSWORD})
if status != 200:
    sys.exit(f'Login failed ({status}): {login}. Run `python manage.py setup_demo_data` first.')
token = login['token']
business = (login.get('primary_business') or {}).get('slug')
branch_id = (login['user'].get('branch') or {}).get('id')
H = dict(token=token, business=business)
print(f'Signed in as {USER}  (business={business}, branch={branch_id})\n')

# ---- 1. birthday
print('Birthday on client profile')
status, client = call('POST', '/clients/', {
    'first_name': 'SMOKE', 'last_name': 'TEST', 'gender': 'Female',
    'phone_number': '09000000000', 'birth_date': '1995-06-15',
}, **H)
check('client created', status == 201, f'{status} {client}')
check('birth_date saved', isinstance(client, dict) and client.get('birth_date') == '1995-06-15', client)
client_id = client.get('id') if isinstance(client, dict) else None

# ---- 2. transaction date filters
print('\nTransaction date filters (Daily Settlement / History reports)')
today = datetime.date.today().isoformat()
status, data = call('GET', f'/transactions/?date_from={today}&date_to={today}', **H)
rows = data.get('results', data) if isinstance(data, dict) else data
check('date_from/date_to accepted', status == 200, f'{status} {data}')
check('response is a list of transactions', status == 200 and isinstance(rows, list), data)
status, data = call('GET', '/transactions/?date_from=not-a-date', **H)
check('bad date -> 400', status == 400, f'{status} {data}')
status, data = call('GET', '/transactions/?status=VOIDED', **H)
check('status filter accepted', status == 200, f'{status} {data}')

# ---- 3. feedback reward code
print('\nFeedback reward code')
status, fb = call('POST', '/feedback/', {
    'customer': client_id, 'branch': branch_id, 'rating': 5, 'comment': 'SMOKE TEST',
}, **H)
check('feedback created', status == 201, f'{status} {fb}')
code = fb.get('reward_code') if isinstance(fb, dict) else None
check('server issued a reward_code (FB-XXXXXX)', bool(code) and code.startswith('FB-'), fb)

if code:
    status, v = call('GET', f'/feedback/validate_code/?code={code}&customer={client_id}', **H)
    check('code validates', status == 200 and v.get('valid') is True, f'{status} {v}')
    check('percent is returned', status == 200 and float(v.get('percent', 0)) > 0, v)

    status, v = call('GET', f'/feedback/validate_code/?code={code}&customer=999999999', **H)
    check('code refused for another customer', status == 200 and v.get('valid') is False, f'{status} {v}')

    status, v = call('GET', '/feedback/validate_code/?code=FB-NOPE00', **H)
    check('unknown code refused', status == 200 and v.get('valid') is False, f'{status} {v}')

    status, r = call('POST', '/feedback/redeem/', {'code': code}, **H)
    check('first redeem succeeds', status == 200 and r.get('redeemed') is True, f'{status} {r}')
    status, r = call('POST', '/feedback/redeem/', {'code': code}, **H)
    check('second redeem is refused (single use)', status == 400, f'{status} {r}')
    status, v = call('GET', f'/feedback/validate_code/?code={code}', **H)
    check('used code no longer validates', status == 200 and v.get('valid') is False, f'{status} {v}')

# ---- 4. optional: cashier has no room access
print('\nRooms (only after applying optional_cashier_no_rooms.patch)')
status, _ = call('GET', '/rooms/', **H)
print(f"  INFO  cashier GET /rooms/ -> {status}  "
      f"({'blocked - patch applied' if status == 403 else 'still allowed - patch NOT applied'})")

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
