# Start the CampusRide dev server fully detached (double-fork so it survives
# the tool-call process cleanup; the boot supervisor is not restartable).
import os, sys

log = '/home/z/my-project/dev.log'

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

os.chdir('/home/z/my-project')
os.execv('/home/z/my-project/node_modules/.bin/next', ['next', 'dev', '-p', '3000'])
