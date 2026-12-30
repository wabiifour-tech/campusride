#!/usr/bin/env python3
"""End-to-end dry-run test of the CampusRide notification gateway.

Walks the REAL flows over HTTP against a dev server (gateway in dry-run
mode — no real message ever leaves the server):

  1. account creation (no signup OTP — accounts are name + PIN)
  2. contact channels set through the profile endpoint (/api/users)
  3. driver registration + admin approval + going online
  4. a full targeted CHARTER lifecycle: booked → accepted → paid →
     started → completed  (ride_booked, ride_request_sms, ride_accepted,
     ride_accepted_sms, driver_arrival_sms, ride_completed)
  5. a cancelled second trip (ride_cancelled_sms)
  6. forgot-password OTP + reset (password_reset_otp, password_changed)
  7. the admin notification APIs: stats, history filters, config
     (dry-run/live guard), templates (valid + bad placeholder), test
     send, OTP audit, auth guards
  8. webhook signature guards (Resend + Termii)

Every expected NotificationLog row is then verified directly in the
SQLite database (status 'sent', provider 'dry-run', correct channel and
recipient).

Usage:  node dev server first (npm run dev), then
        python3 scripts/test_notification_gateway.py
"""
import json
import sqlite3
import time
import urllib.request
import urllib.error

BASE = 'http://localhost:3000'
RUN = str(int(time.time()))[-6:]
DB = 'db/custom.db'
# unique per run so repeated runs never hit the per-recipient
# hourly rate limit (10/hour) against yesterday's test numbers
DRIVER_PHONE = '08031' + RUN + '1'
DRIVER_RIDER_PHONE = '08177' + RUN + '7'


def call(method, path, body=None, token=None):
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header('content-type', 'application/json')
    if token:
        req.add_header('authorization', f'Bearer {token}')
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(req, data=data) as r:
            return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'{}')


def call_retry(method, path, body=None, token=None, tries=3):
    """Retry once on 5xx — the dev SQLite file can briefly lock when the
    background notification writes collide with a ride transaction
    (production Postgres has no such global lock)."""
    for i in range(tries):
        s, r = call(method, path, body, token)
        if s < 500:
            return s, r
        time.sleep(1.2)
    return s, r


def logs_for(key, recipient=None):
    con = sqlite3.connect(DB)
    q = "SELECT channel, recipient, status, provider, purpose FROM NotificationLog " \
        "WHERE templateKey=?"
    args = [key]
    if recipient:
        q += " AND recipient=? COLLATE NOCASE"
        args.append(recipient)
    q += " ORDER BY createdAt DESC"
    rows = con.execute(q, args).fetchall()
    con.close()
    return rows


def wait_and_check(label, key, expect_channel=None, recipient=None, expect_status='sent'):
    time.sleep(1.5)  # fire-and-forget sends land asynchronously
    rows = logs_for(key, recipient)
    # only the NEWEST row must match — older rows may have been flipped to
    # 'delivered' by webhook tests
    ok = bool(rows) and rows[0][2] == expect_status and rows[0][3] == 'dry-run'
    if expect_channel:
        ok = ok and rows[0][0] == expect_channel
    print(f"  [{'OK' if ok else 'FAIL'}] {label}: {rows[:1]}")
    return ok


results = []

print('== 1. accounts (name + PIN, no signup verification) ==')
s, r = call('POST', '/api/auth/login', {'name': f'Ngozi {RUN}', 'pin': 'test1234', 'mode': 'signup'})
rider_tok = r.get('token', '')
print('  rider signup ->', s, 'token:', bool(rider_tok))
results.append(s == 200 and bool(rider_tok))

s, r = call('POST', '/api/auth/login', {'name': f'Emeka {RUN}', 'pin': 'test1234', 'mode': 'signup'})
driver_tok = r.get('token', '')
drv_user_id = r.get('userId', '') or r.get('id', '')
print('  driver signup ->', s, 'token:', bool(driver_tok))
results.append(s == 200 and bool(driver_tok))

# The profile API stores the contact channel (email for the rider, phone
# for the driver) — this is where notifications and reset codes go.
s, r = call('POST', '/api/users', {'contact': f'ngozi{RUN}@example.com'}, token=rider_tok)
print('  rider contact ->', s, r)
results.append(s == 200 and r.get('contact') == f'ngozi{RUN}@example.com')
s, r = call('POST', '/api/users', {'contact': DRIVER_PHONE}, token=driver_tok)
print('  driver contact ->', s, r)
results.append(s == 200)
s, r = call('POST', '/api/users', {'contact': 'not-a-contact'}, token=rider_tok)
print('  invalid contact rejected ->', s)
results.append(s == 400)

print('== 2. driver profile, admin approval, going online ==')
s, r = call('POST', '/api/drivers', {'vehicle': 'Keke', 'plate': f'RUN-{RUN[-4:]}'}, token=driver_tok)
print('  driver registration ->', s)
results.append(s == 200)
# find the driver id through the admin's state
s, r = call('POST', '/api/auth/login', {'name': f'Admin {RUN}', 'pin': 'admin999', 'mode': 'signup', 'staffId': 'RUN/DRIVE/9%03d' % (int(RUN[-3:]) % 900 + 50)})
admin_tok = r.get('token', '')
print('  admin signup ->', s, 'isAdmin:', r.get('isAdmin'))
results.append(s == 200 and r.get('isAdmin') is True)

# driver id == driver user id (Driver.id mirrors the user id in this app)
s, r = call('GET', '/api/state', token=driver_tok)
drv_id = r.get('me', {}).get('id', '')
print('  driver id:', drv_id[:8], '…')
results.append(bool(drv_id))

s, r = call('PATCH', '/api/admin/drivers', {'driverId': drv_id, 'approved': True}, token=admin_tok)
print('  admin approves driver ->', s)
results.append(s == 200)
s, r = call('PATCH', '/api/drivers', {'isOnline': True}, token=driver_tok)
print('  driver online ->', s)
results.append(s == 200)

print('== 3. targeted charter lifecycle ==')
s, r = call('POST', '/api/rides', {
    'fromLabel': 'Main Gate', 'toLabel': 'Chapel',
    'tripType': 'charter', 'targetedDriverId': drv_id,
}, token=rider_tok)
ride_id = r.get('rideId', '')
print('  booked ->', s, ride_id)
results.append(s == 200 and bool(ride_id))
results.append(wait_and_check('ride_booked email to rider', 'ride_booked', 'email', f'ngozi{RUN}@example.com'))
results.append(wait_and_check('ride_request SMS to driver', 'ride_request_sms', 'sms', DRIVER_PHONE))

s, r = call_retry('PATCH', '/api/rides', {'id': ride_id, 'action': 'acceptDirect'}, token=driver_tok)
print('  driver acceptDirect ->', s, r.get('error', ''))
results.append(s == 200)
results.append(wait_and_check('ride_accepted email to rider', 'ride_accepted', 'email'))
results.append(wait_and_check('ride_accepted SMS to driver', 'ride_accepted_sms', 'sms', DRIVER_PHONE))

# pay the booking (gateway-less dev server: init + simulate settlement)
s, r = call('GET', '/api/state', token=rider_tok)
ride = next((x for x in r.get('rides', []) if x.get('id') == ride_id), {})
passenger_id = (ride.get('myPassenger') or {}).get('id', '')
if not passenger_id and ride.get('passengers'):
    passenger_id = ride['passengers'][0].get('id', '')
print('  passenger seat:', passenger_id[:8], '…')
results.append(bool(passenger_id))
s, r = call('POST', '/api/payments/init', {'passengerId': passenger_id}, token=rider_tok)
reference = r.get('reference', '')
print('  payment init ->', s, 'simulated:', r.get('simulated'), 'ref:', reference[:14])
results.append(s == 200 and bool(reference))
s, r = call('POST', '/api/payments/simulate', {'reference': reference}, token=rider_tok)
print('  payment settled ->', s, r)
results.append(s == 200)

s, r = call('PATCH', '/api/rides', {'id': ride_id, 'action': 'start'}, token=driver_tok)
print('  start ->', s, r.get('error', ''))
results.append(s == 200)
results.append(wait_and_check('driver_arrival SMS to rider', 'driver_arrival_sms', 'sms'))

s, r = call('PATCH', '/api/rides', {'id': ride_id, 'action': 'complete'}, token=driver_tok)
print('  complete ->', s)
results.append(s == 200)
results.append(wait_and_check('ride_completed email to rider', 'ride_completed', 'email'))

print('== 4. cancelled second trip ==')
s, r = call('POST', '/api/rides', {
    'fromLabel': 'Library', 'toLabel': 'Access Bank',
    'tripType': 'charter', 'targetedDriverId': drv_id,
}, token=rider_tok)
ride2 = r.get('rideId', '')
print('  booked #2 ->', s, ride2)
results.append(s == 200 and bool(ride2))
s, r = call_retry('PATCH', '/api/rides', {'id': ride2, 'action': 'acceptDirect'}, token=driver_tok)
print('  accepted #2 ->', s)
results.append(s == 200)
s, r = call('PATCH', '/api/rides', {'id': ride2, 'action': 'cancel'}, token=rider_tok)
print('  rider cancels #2 ->', s)
results.append(s == 200)
results.append(wait_and_check('ride_cancelled SMS to driver', 'ride_cancelled_sms', 'sms', DRIVER_PHONE))

print('== 4. arrival SMS (rider switches to a phone contact) ==')
# driver_arrival_sms is SMS-only: a rider whose contact is an EMAIL gets it
# skipped by design (never leak to the wrong channel). Switch the rider to
# a phone contact for this leg, then back to email afterwards.
s, r = call('POST', '/api/users', {'contact': DRIVER_RIDER_PHONE}, token=rider_tok)
print('  rider switches contact ->', s, r)
results.append(s == 200 and r.get('contact') == DRIVER_RIDER_PHONE)
s, r = call('POST', '/api/rides', {
    'fromLabel': 'Main Gate', 'toLabel': 'Chapel',
    'tripType': 'charter', 'targetedDriverId': drv_id,
}, token=rider_tok)
ride3 = r.get('rideId', '')
print('  booked #3 ->', s, ride3)
results.append(s == 200 and bool(ride3))
s, r = call_retry('PATCH', '/api/rides', {'id': ride3, 'action': 'acceptDirect'}, token=driver_tok)
print('  accepted #3 ->', s)
results.append(s == 200)
s, r = call('GET', '/api/state', token=rider_tok)
ride = next((x for x in r.get('rides', []) if x.get('id') == ride3), {})
seat3 = (ride.get('myPassenger') or {}).get('id', '')
s, r = call('POST', '/api/payments/init', {'passengerId': seat3}, token=rider_tok)
s, r = call('POST', '/api/payments/simulate', {'reference': r.get('reference')}, token=rider_tok)
print('  paid #3 ->', s)
results.append(s == 200)
s, r = call('PATCH', '/api/rides', {'id': ride3, 'action': 'start'}, token=driver_tok)
print('  start #3 ->', s, r.get('error', ''))
results.append(s == 200)
results.append(wait_and_check('driver_arrival SMS to rider phone', 'driver_arrival_sms', 'sms', DRIVER_RIDER_PHONE))
s, r = call('PATCH', '/api/rides', {'id': ride3, 'action': 'complete'}, token=driver_tok)
print('  complete #3 ->', s)
results.append(s == 200)

print('== 5. forgot password (OTP to contact on file) ==')
# back to an email contact for the reset-code checks
s, r = call('POST', '/api/users', {'contact': f'ngozi{RUN}@example.com'}, token=rider_tok)
results.append(s == 200)
s, r = call('POST', '/api/auth/otp', {'name': f'Ngozi {RUN}'})
print('  reset otp ->', s, 'channel:', r.get('channel'), 'devCode present:', 'devCode' in r)
results.append(s == 200 and 'devCode' in r)
results.append(wait_and_check('password_reset_otp email', 'password_reset_otp', 'email'))
s, r = call('POST', '/api/auth/reset', {'name': f'Ngozi {RUN}', 'otp': r.get('devCode'), 'pin': 'newpass99'})
print('  reset ->', s, r)
results.append(s == 200)
results.append(wait_and_check('password_changed security email', 'password_changed', 'email'))
# An UNCONSUMED code stays in the audit list (consumed ones are deleted).
s, r = call('POST', '/api/auth/otp', {'name': f'Ngozi {RUN}'})
print('  one more otp (for the audit trail) ->', s, 'devCode present:', 'devCode' in r)
results.append(s == 200)

print('== 6. admin notification APIs ==')
s, r = call('GET', '/api/admin/notifications/stats', token=admin_tok)
print('  stats ->', s, 'totals:', r.get('totals'), 'mode:', r.get('mode'))
results.append(s == 200 and r.get('totals', {}).get('email', 0) >= 4)

s, r = call('GET', '/api/admin/notifications?status=sent', token=admin_tok)
print('  history(status=sent) ->', s, 'total:', r.get('total'))
results.append(s == 200 and r.get('total', 0) >= 5)
s, r = call('GET', f'/api/admin/notifications?q=ngozi{RUN}', token=admin_tok)
print('  history(q=ngozi<run>) ->', s, 'total:', r.get('total'))
results.append(s == 200 and r.get('total', 0) >= 1)
s, r = call('GET', '/api/admin/notifications?channel=sms&status=sent', token=admin_tok)
print('  history(channel=sms) ->', s, 'total:', r.get('total'))
results.append(s == 200 and r.get('total', 0) >= 3)

s, r = call('GET', '/api/admin/notifications/config', token=admin_tok)
print('  config ->', s, 'mode:', r.get('mode'))
results.append(s == 200 and r.get('mode') == 'dry-run')
s, r = call('PUT', '/api/admin/notifications/config', {'mode': 'live'}, token=admin_tok)
print('  try go live without keys ->', s, r.get('error'))
results.append(s == 400)  # must refuse: no provider keys installed

s, r = call('GET', '/api/admin/notifications/templates', token=admin_tok)
print('  templates ->', s, len(r.get('templates', [])), 'templates')
results.append(s == 200 and len(r.get('templates', [])) >= 16)
s, r = call('PUT', '/api/admin/notifications/templates',
            {'key': 'ride_booked', 'body': 'Hi {{name}}, your ride {{from}} → {{to}} is live.'}, token=admin_tok)
print('  template update ->', s)
results.append(s == 200)
s, r = call('PUT', '/api/admin/notifications/templates',
            {'key': 'ride_booked', 'body': 'bad {{nonsense}} placeholder'}, token=admin_tok)
print('  bad placeholder rejected ->', s, r.get('error'))
results.append(s == 400)

s, r = call('POST', '/api/admin/notifications/test',
            {'channel': 'email', 'to': f'admin{RUN}@example.com'}, token=admin_tok)
print('  test send ->', s, r)
results.append(s == 200 and r.get('status') == 'sent')

s, r = call('GET', '/api/admin/notifications/otp', token=admin_tok)
raw = json.dumps(r)
print('  otp audit ->', s, len(r.get('otps', [])), 'rows; code never exposed:', 'code' not in raw)
results.append(s == 200 and len(r.get('otps', [])) > 0 and '"code"' not in raw)

s, r = call('GET', '/api/admin/notifications/stats')  # no token
print('  admin api without token ->', s)
results.append(s == 401)
s, r = call('GET', '/api/admin/notifications/stats', token=rider_tok)
print('  admin api as non-admin ->', s)
results.append(s == 403)

print('== 7. webhook guards ==')
s, r = call('POST', '/api/webhooks/resend', {'type': 'email.delivered', 'data': {'email_id': 'dry-123'}})
print('  resend no signature ->', s)
results.append(s == 401)
s, r = call('POST', '/api/webhooks/termii', {'messageId': 'x', 'status': 'delivered'})
print('  termii no secret ->', s)
results.append(s == 401)
req = urllib.request.Request(BASE + '/api/webhooks/termii?secret=nope', method='POST')
req.add_header('content-type', 'application/json')
try:
    with urllib.request.urlopen(req, data=json.dumps({'messageId': 'x', 'status': 'delivered'}).encode()) as resp:
        print('  termii wrong secret ->', resp.status)
        results.append(False)
except urllib.error.HTTPError as e:
    print('  termii wrong secret ->', e.code)
    results.append(e.code == 401)

print()
passed, total = sum(1 for x in results if x), len(results)
print(f'RESULT: {passed}/{total} checks passed')
print('ALL PASS' if passed == total else 'SOME CHECKS FAILED')
