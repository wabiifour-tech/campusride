#!/usr/bin/env python3
"""CampusRide full regression test — post gateway-removal, cross-device login,
admin pending approvals, delete driver.

Each "device" is an independent requests.Session (own cookie jar), matching
a fresh browser with no localStorage/cookies.
"""
import json
import sys
import time
import requests

BASE = "http://localhost:3000"
PASS = []
FAIL = []


def check(label, cond, extra=""):
    (PASS if cond else FAIL).append(label)
    print(f"{'PASS' if cond else 'FAIL'}  {label}{(' — ' + str(extra)) if (extra and not cond) else ''}")


class Device:
    """A browser on one device: its own cookie jar AND its own localStorage
    token (rd_tok). The real client always sends the bearer header when a
    token is present, so we do the same."""

    def __init__(self):
        self.s = requests.Session()
        self.token = None

    def _req(self, method, path, **kw):
        headers = kw.pop("headers", {})
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        url = path if path.startswith("http") else f"{BASE}{path}"
        return self.s.request(method, url, headers=headers, **kw)

    def get(self, path, **kw):
        return self._req("GET", path, **kw)

    def post(self, path, **kw):
        return self._req("POST", path, **kw)

    def patch(self, path, **kw):
        return self._req("PATCH", path, **kw)

    def set_token(self, r):
        try:
            t = r.json().get("token")
            if t:
                self.token = t  # like writeLS('rd_tok', ...)
        except Exception:
            pass


def new_device():
    return Device()


def login(dev, name, pin, mode=None, staff_id=None, expect=200):
    body = {"name": name, "pin": pin}
    if mode:
        body["mode"] = mode
    if staff_id:
        body["staffId"] = staff_id
    r = dev.post(f"{BASE}/api/auth/login", json=body)
    check(f"login {name} ({mode or 'auto'}) -> {expect}", r.status_code == expect,
          f"got {r.status_code}: {r.text[:120]}")
    if r.status_code == 200:
        dev.set_token(r)
    return r


def state(dev):
    r = dev.get(f"{BASE}/api/state")
    assert r.status_code == 200, r.text
    return r.json()


TS = str(int(time.time()))

# ---------------- 1. Cross-device login ----------------
print("\n== 1. Cross-device login ==")
devA, devB, devC = new_device(), new_device(), new_device()

# Device A: create account (signup)
r = login(devA, f"Rider Ada {TS}", "1234", mode="signup")
tokA = devA.token
check("signup returns token", bool(tokA))

# Same name signup again on device B -> 409 (what the UI auto-fallbacks from)
login(devB, f"Rider Ada {TS}", "1234", mode="signup", expect=409)

# Device B: SIGN IN with existing name+PIN
r = login(devB, f"Rider Ada {TS}", "1234", mode="signin")
sB = state(devB)
check("device B signed in as same user", sB["me"]["name"] == f"Rider Ada {TS}")

# Device B wrong PIN rejected
login(devB, f"Rider Ada {TS}", "9999", mode="signin", expect=401)

# Device B: legacy auto mode also signs in (old clients)
r = login(devB, f"Rider Ada {TS}", "1234")
check("legacy auto-mode signin works", r.status_code == 200)

# Device C (bearer only, cookie-blocked iframe): token from body works
r = devC.get(f"{BASE}/api/state", headers={"Authorization": f"Bearer {tokA}"})
check("bearer token works on a third device", r.status_code == 200 and r.json()["me"]["name"] == f"Rider Ada {TS}",
      f"{r.status_code} {r.text[:120]}")

# ---------------- 2. Admin sees PENDING driver approvals ----------------
print("\n== 2. Pending driver approval visibility ==")
devD = new_device()
r = login(devD, f"Staff {TS}", "1234", mode="signup", staff_id="RUN/DRIVE/4321")
check("staff signup is admin", r.json().get("isAdmin") is True)
# wrong staff id rejected
r = new_device().post(f"{BASE}/api/auth/login", json={"name": "x", "pin": "1234", "mode": "signup", "staffId": "BAD/ID"})
check("bad staff ID rejected", r.status_code == 400)

# Driver registers on their own device
devE = new_device()
login(devE, f"Driver Bola {TS}", "1234", mode="signup")
r = devE.post(f"{BASE}/api/drivers", json={"vehicle": "Keke", "plate": f"RUN-{TS[-3:]}", "bankName": "GTBank",
                                           "accountNumber": "0123456789", "accountName": "Bola"})
check("driver profile created", r.status_code == 200, r.text[:150])

st_admin = state(devD)
check("admin sees pending count = 1", st_admin.get("adminStats", {}).get("pending") == 1, st_admin.get("adminStats"))
pend = [d for d in (st_admin.get("allDrivers") or {}).values() if not d["approved"]]
check("admin sees unapproved driver in allDrivers", len(pend) == 1 and pend[0]["plate"] == f"RUN-{TS[-3:]}")
check("admin sees full account number", pend[0].get("accountNumber") == "0123456789")

# Rider must NOT see the unapproved driver
st_rider = state(devA)
check("rider cannot see unapproved driver", all(d["id"] != pend[0]["id"] for d in st_rider["availableDrivers"]))

# Unapproved driver tries to go online -> correctly rejected
r = devE.patch(f"{BASE}/api/drivers", json={"isOnline": True})
check("unapproved driver cannot go online (403)", r.status_code == 403, f"{r.status_code} {r.text[:120]}")

st_rider = state(devA)
check("unapproved driver invisible to rider",
      all(d["id"] != pend[0]["id"] for d in st_rider["availableDrivers"]))

# Admin approves
driver_id = pend[0]["id"]
r = devD.patch(f"{BASE}/api/admin/drivers", json={"driverId": driver_id, "approved": True})
check("admin approves driver", r.status_code == 200)

# Now the approved driver goes online and becomes visible
r = devE.patch(f"{BASE}/api/drivers", json={"isOnline": True})
check("approved driver goes online", r.status_code == 200, r.text[:120])
st_rider = state(devA)
check("approved+online driver now visible to rider", any(d["id"] == driver_id for d in st_rider["availableDrivers"]))

# ---------------- 3. Full ride lifecycle (charter, paid via platform) ----------------
print("\n== 3. Ride lifecycle (charter) ==")
r = devA.post(f"{BASE}/api/rides", json={"fromLabel": "Main Gate", "toLabel": "Library", "fare": 400, "tripType": "charter"})
check("rider books a charter", r.status_code == 200, r.text[:150])
ride_id = r.json()["rideId"]

r = devE.post(f"{BASE}/api/rides/offers", json={"rideId": ride_id, "price": 350})
check("driver offers 350", r.status_code == 200, r.text[:150])

r = devA.patch(f"{BASE}/api/rides", json={"id": ride_id, "action": "accept", "driverId": driver_id})
check("rider accepts offer", r.status_code == 200, r.text[:150])

# charter cannot depart before payment
r = devE.patch(f"{BASE}/api/rides", json={"id": ride_id, "action": "start"})
check("start blocked before payment", r.status_code == 409, r.text[:150])

# pay through the platform (dev settlement: no gateway key configured)
st_rider = state(devA)
mp = next((x["myPassenger"] for x in st_rider["rides"] if x["id"] == ride_id), None)
check("rider holds a reserved charter booking", mp is not None and mp["status"] == "hold")
r = devA.post(f"{BASE}/api/payments/init", json={"passengerId": mp["id"]})
check("payment initialised", r.status_code == 200 and r.json().get("simulated") is True, r.text[:150])
r = devA.post(f"{BASE}/api/payments/simulate", json={"reference": r.json()["reference"]})
check("payment settled — booking confirmed", r.status_code == 200, r.text[:150])

r = devE.patch(f"{BASE}/api/rides", json={"id": ride_id, "action": "start"})
check("driver starts trip after payment", r.status_code == 200, r.text[:150])

r = devE.patch(f"{BASE}/api/rides", json={"id": ride_id, "action": "complete"})
check("driver completes trip", r.status_code == 200, r.text[:150])

r = devA.patch(f"{BASE}/api/rides", json={"id": ride_id, "action": "rate", "rating": 5})
check("rider rates 5 stars", r.status_code == 200, r.text[:150])

st_admin = state(devD)
check("admin stats reflect ride", st_admin["adminStats"]["rides"] >= 1 and st_admin["adminStats"]["pending"] == 0)
pay = next((x for x in (st_admin.get("payments") or []) if x["rideId"] == ride_id), None)
check("platform fee recorded (charter ₦350 → ₦20)", pay is not None and pay["platformFee"] == 20 and pay["driverPayout"] == 330, str(pay))

# ---------------- 4. Suspend / unapprove / DELETE driver ----------------
print("\n== 4. Admin driver management ==")
r = devD.patch(f"{BASE}/api/admin/drivers", json={"driverId": driver_id, "suspended": True})
check("admin suspends driver", r.status_code == 200)
st_rider = state(devA)
check("suspended driver invisible to rider", all(d["id"] != driver_id for d in st_rider["availableDrivers"]))

r = devD.patch(f"{BASE}/api/admin/drivers", json={"driverId": driver_id, "suspended": False})
check("admin reinstates driver", r.status_code == 200)

# Non-admin cannot use admin API
r = devA.patch(f"{BASE}/api/admin/drivers", json={"driverId": driver_id, "approved": False})
check("rider blocked from admin API", r.status_code == 403)

# DELETE driver
r = devD.patch(f"{BASE}/api/admin/drivers", json={"driverId": driver_id, "delete": True})
check("admin deletes driver", r.status_code == 200 and r.json().get("deleted") is True)
st_admin = state(devD)
check("driver gone from admin list", driver_id not in (st_admin.get("allDrivers") or {}))
check("deleted driver's rides removed", all(r2["driverId"] != driver_id for r2 in (st_admin.get("transactions") or [])))

# Driver's user account still exists (can sign in on any device)
r = login(new_device(), f"Driver Bola {TS}", "1234", mode="signin")
check("deleted-driver user can still sign in", r.status_code == 200)

# ---------------- 5. Gateway is gone ----------------
print("\n== 5. Notification gateway fully removed ==")
for path in ["/api/auth/otp", "/api/auth/reset", "/api/admin/notifications", "/api/webhooks/resend",
             "/api/webhooks/termii"]:
    r = requests.get(f"{BASE}{path}")
    check(f"GET {path} is 404", r.status_code == 404, r.status_code)

# ---------------- 6. Auth edge cases ----------------
print("\n== 6. Auth edge cases ==")
r = new_device().post(f"{BASE}/api/auth/login", json={"name": "x", "pin": "123", "mode": "signup"})
check("short PIN rejected", r.status_code == 400)
r = new_device().post(f"{BASE}/api/auth/login", json={"name": f"Ghost {TS}", "pin": "1234", "mode": "signin"})
check("signin unknown name -> 404 hint", r.status_code == 404)
r = new_device().post(f"{BASE}/api/auth/login", json={"name": f"Rider Ada {TS}", "pin": "1234", "mode": "signup"})
check("duplicate signup -> 409 (UI auto-signs-in on this)", r.status_code == 409)

print(f"\n===== {len(PASS)} passed, {len(FAIL)} failed =====")
if FAIL:
    print("FAILURES:", *FAIL, sep="\n  - ")
    sys.exit(1)
