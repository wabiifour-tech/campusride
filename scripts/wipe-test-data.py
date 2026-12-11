#!/usr/bin/env python3
"""Wipe all user/driver/ride/payment/push test data; keep landmarks."""
import subprocess, sys
PY = sys.executable
import sqlite3, glob

# find the real dev db via .env DATABASE_URL
url = None
for line in open('.env'):
    if line.startswith('DATABASE_URL'):
        url = line.split('=', 1)[1].strip().replace('file:', '')
if not url:
    print('no DATABASE_URL'); sys.exit(1)
print('db:', url)
con = sqlite3.connect(url)
cur = con.cursor()
for t in ['PushLog', 'PushSubscription', 'Payment', 'Offer', 'Ride', 'Driver', 'User']:
    n = cur.execute(f'DELETE FROM {t}').rowcount
    print(f'{t}: deleted {n}')
con.commit()
con.close()
print('landmarks kept:', sqlite3.connect(url).execute('SELECT COUNT(*) FROM Landmark').fetchone()[0])
