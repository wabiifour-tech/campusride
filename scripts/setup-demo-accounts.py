#!/usr/bin/env python3
"""Recreate the demo accounts / vehicle / approval against the local dev
server, using the app's real API (same code path as the UI)."""
import json, urllib.request

BASE = 'http://localhost:3000'

def post(path, body, token=None):
    req = urllib.request.Request(BASE + path, data=json.dumps(body).encode(),
                                 headers={'content-type': 'application/json'})
    if token:
        req.add_header('authorization', f'Bearer {token}')
    try:
        with urllib.request.urlopen(req) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        return {'error': e.read().decode()[:200], 'status': e.code}

def get(path, token=None):
    req = urllib.request.Request(BASE + path)
    if token:
        req.add_header('authorization', f'Bearer {token}')
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())

# 1) warm the homepage so the campus directory self-seeds
urllib.request.urlopen(BASE).read()
print('[setup] homepage warmed (directory seeds)')

rider = post('/api/auth/login', {'role': 'rider', 'mode': 'signup',
    'name': 'Demo Rider', 'matricNo': 'RUN/CSC/25/12345', 'pin': '2408'})
print('[setup] rider1:', 'ok' if rider.get('ok') else rider)
rider2 = post('/api/auth/login', {'role': 'rider', 'mode': 'signup',
    'name': 'Demo Rider Two', 'matricNo': 'RUN/CSC/25/12346', 'pin': '2408'})
print('[setup] rider2:', 'ok' if rider2.get('ok') else rider2)

driver = post('/api/auth/login', {'name': 'Demo Driver', 'pin': '2408',
    'mode': 'signin', 'role': 'driver'})
if not driver.get('ok'):
    driver = post('/api/auth/login', {'name': 'Demo Driver', 'pin': '2408',
        'mode': 'signup', 'role': 'driver'})
print('[setup] driver:', 'ok' if driver.get('ok') else driver)

reg = post('/api/drivers', {'vehicle': 'keke', 'plate': 'EDE 214 RU',
    'vehicleModel': 'TVS King', 'vehicleColour': 'Yellow',
    'bankName': 'Demo Bank', 'accountNumber': '0123456789',
    'accountName': 'Demo Driver'}, token=driver.get('token'))
print('[setup] vehicle:', reg if isinstance(reg, dict) and reg.get('error') else 'ok')

admin = post('/api/auth/login', {'name': 'Demo Admin', 'pin': '1357',
    'mode': 'signup', 'role': 'staff', 'staffId': 'RUN/DRIVE/1001'})
if not admin.get('ok'):
    admin = post('/api/auth/login', {'name': 'Demo Admin', 'pin': '1357',
        'mode': 'signin', 'role': 'staff'})
print('[setup] admin:', 'ok isAdmin=%s' % admin.get('isAdmin') if admin.get('ok') else admin)

import sqlite3
con = sqlite3.connect('/home/z/my-project/db/custom.db')
row = con.execute("SELECT id FROM Driver LIMIT 1").fetchone()
if row:
    did = row[0]
    ap = post('/api/admin/drivers', {'driverId': did, 'approved': True},
              token=admin.get('token'))
    print('[setup] driver %s approved:' % did, ap if isinstance(ap, dict) and ap.get('error') else 'ok')
else:
    print('[setup] no drivers found:', str(dr)[:200])
print('[setup] DONE')
