# Start a headless Chrome with a CDP debugging port, fully detached
# (double-fork, like scripts/start-dev.py) so it survives tool-call cleanup.
import os, sys, glob, signal

log = '/tmp/chrome-cdp.log'
profile = '/tmp/pprofile'
port = sys.argv[1] if len(sys.argv) > 1 else '9222'

candidates = glob.glob(os.path.expanduser('~/.cache/ms-playwright/chromium-*/chrome-linux*/chrome'))
if not candidates:
    print('no chromium found', file=sys.stderr)
    sys.exit(1)
chrome = candidates[0]

# kill any previous instance on this profile
try:
    with open('/tmp/chrome-cdp.pid') as f:
        os.kill(int(f.read().strip()), signal.SIGTERM)
except Exception:
    pass
import time
time.sleep(1)

if os.fork() > 0:
    sys.exit(0)
os.setsid()
if os.fork() > 0:
    sys.exit(0)

fd = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o644)
os.dup2(fd, 1)
os.dup2(fd, 2)
os.close(fd)
fd0 = os.open('/dev/null', os.O_RDONLY)
os.dup2(fd0, 0)

os.execv(chrome, [
    chrome,
    f'--remote-debugging-port={port}',
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    f'--user-data-dir={profile}',
    '--window-size=390,844',
    'about:blank',
])
