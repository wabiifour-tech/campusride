#!/usr/bin/env python3
"""CampusRide production payment-flow test.

Phase 1: wait for the new deployment (transaction pooler build) to go live.
Phase 2: stability check on /api/landmarks (the old EMAXCONN / auth 500s
         must be gone).
Phase 3: fresh booking flow — rider books a shared trip targeted at the
         approved test driver, driver goes online and accepts (seat goes to
         'hold'), then /api/payments/init is called to capture the REAL
         Flutterwave response (link on success, transparent error otherwise).

Usage: python3 scripts/payment_flow_test.py [--wait-mins 8]
"""

import json
import sys
import time
import urllib.error
import urllib.request

BASE = "https://www.campusrideng.name.ng"

RIDER = {"matricNo": "RUN/CSC/25/99901", "pin": "2408"}
DRIVER_NAME = "Test Driver Keke"
DRIVER_PIN_CANDIDATES = ["2408", "1234", "0000"]


def call(method: str, path: str, body=None, token: str | None = None):
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header("content-type", "application/json")
    req.add_header("accept", "application/json")
    if token:
        req.add_header("authorization", f"Bearer {token}")
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(req, data=data, timeout=30) as r:
            raw = r.read()
            try:
                return r.status, json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                return r.status, {"raw": raw.decode("utf-8", "replace")[:300]}
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw) if raw else {}
        except json.JSONDecodeError:
            return e.code, {"raw": raw.decode("utf-8", "replace")[:300]}
    except Exception as e:  # noqa: BLE001
        return 0, {"error": str(e)}


def section(title: str):
    print("\n" + "=" * 64)
    print(title)
    print("=" * 64)


def main():
    wait_mins = 8
    if "--wait-mins" in sys.argv:
        wait_mins = int(sys.argv[sys.argv.index("--wait-mins") + 1])

    # ---------------- Phase 1: wait for deployment ----------------
    section("PHASE 1 — waiting for the new deployment to go live")
    deadline = time.time() + wait_mins * 60
    last = None
    while time.time() < deadline:
        code, body = call("GET", "/api/landmarks")
        if code == 200:
            print(f"[{time.strftime('%H:%M:%S')}] LIVE — /api/landmarks returned 200 "
                  f"({len(body) if isinstance(body, list) else '?'} landmarks)")
            break
        last = (code, body)
        print(f"[{time.strftime('%H:%M:%S')}] not ready yet (HTTP {code}): "
              f"{str(body.get('error', body))[:110]}")
        time.sleep(30)
    else:
        print(f"STILL NOT LIVE after {wait_mins} min. Last response: {last}")
        sys.exit(2)

    # ---------------- Phase 2: stability ----------------
    section("PHASE 2 — API stability (10 consecutive requests)")
    ok = 0
    for i in range(10):
        code, body = call("GET", "/api/landmarks")
        ok += code == 200
        if code != 200:
            print(f"  request {i + 1}: HTTP {code} {str(body)[:120]}")
    print(f"  => {ok}/10 requests OK")
    if ok < 10:
        print("  !! instability persists — connection pool problem NOT fully fixed")
        sys.exit(3)
    print("  => 10/10 OK: the pooler fix worked")

    # ---------------- Phase 3: login ----------------
    section("PHASE 3 — login test rider")
    code, body = call("POST", "/api/auth/login",
                      {**RIDER, "mode": "signin", "role": "rider"})
    if code != 200:
        print(f"  rider login FAILED: HTTP {code} {body}")
        sys.exit(4)
    rider_token = body["token"]
    print(f"  rider logged in (token {rider_token[:12]}...)")

    print("\n  login test driver ...")
    driver_token = None
    for pin in DRIVER_PIN_CANDIDATES:
        code, body = call("POST", "/api/auth/login",
                          {"name": DRIVER_NAME, "pin": pin,
                           "mode": "signin", "role": "driver"})
        if code == 200:
            driver_token = body["token"]
            print(f"  driver logged in with PIN {'*' * len(pin)} ({DRIVER_NAME})")
            break
        print(f"  PIN {pin}: HTTP {code} {str(body.get('error', body))[:90]}")
    if not driver_token:
        print("  driver login FAILED for all candidate PINs — cannot continue")
        sys.exit(5)

    # ---------------- Phase 4: fresh booking ----------------
    section("PHASE 4 — driver online, rider books a targeted shared trip")
    code, me = call("GET", "/api/auth/me", token=driver_token)
    driver_id = me.get("id")
    print(f"  driver user id: {driver_id}")

    # ONLINE_STALE_MS is 45s — heartbeat right before booking and before
    # accepting so the driver is 'effectively online' at both checks.
    code, body = call("PATCH", "/api/drivers",
                      {"isOnline": True, "heartbeat": True}, token=driver_token)
    print(f"  driver online -> HTTP {code}: {str(body)[:120]}")

    code, lms = call("GET", "/api/landmarks")
    locs = lms.get("locations") if isinstance(lms, dict) else lms
    names = [l["name"] for l in locs] if isinstance(locs, list) else []
    if len(names) < 2:
        print(f"  cannot pick landmarks: {str(lms)[:150]}")
        sys.exit(6)
    frm, to = names[0], names[-1]
    print(f"  booking {frm} -> {to} (shared, targeted at {DRIVER_NAME})")

    code, body = call("POST", "/api/rides",
                      {"fromLabel": frm, "toLabel": to, "tripType": "shared",
                       "targetedDriverId": driver_id},
                      token=rider_token)
    print(f"  POST /api/rides -> HTTP {code}: {str(body)[:220]}")
    if code not in (200, 201):
        # maybe the rider still has an active booking — try to release it
        print("  booking failed — inspecting rider state for an active booking ...")
        code, state = call("GET", "/api/state", token=rider_token)
        rides = state.get("rides", []) if isinstance(state, dict) else []
        for r in rides:
            st = r.get("status")
            if st in ("open", "pending", "accepted", "started"):
                print(f"    active ride {r['id']} status={st} "
                      f"myPassenger={r.get('myPassenger')}")
                if st in ("open", "pending"):
                    # whole-trip cancellation while still unassigned
                    payload = {"id": r["id"], "action": "cancel"}
                elif r.get("myPassenger"):
                    payload = {"id": r["id"], "action": "cancelSeat",
                              "passengerId": r["myPassenger"]["id"]}
                else:
                    payload = {"id": r["id"], "action": "cancel"}
                act = payload["action"]
                c2, b2 = call("PATCH", "/api/rides", payload, token=rider_token)
                print(f"    {act} -> HTTP {c2}: {str(b2)[:120]}")
        # Trigger the state sweep: accepted rides with no live seats left
        # are auto-cancelled only when /api/state runs.
        code, state = call("GET", "/api/state", token=rider_token)
        time.sleep(2)
        code, body = call("POST", "/api/rides",
                          {"fromLabel": frm, "toLabel": to, "tripType": "shared",
                           "targetedDriverId": driver_id},
                          token=rider_token)
        print(f"  retry POST /api/rides -> HTTP {code}: {str(body)[:220]}")
        if code not in (200, 201):
            sys.exit(7)
    ride_id = body.get("rideId") or body.get("id") or (body.get("ride") or {}).get("id")
    if not ride_id:
        print(f"  could not read ride id from response: {str(body)[:200]}")
        sys.exit(7)

    # ---------------- Phase 5: driver accepts ----------------
    section("PHASE 5 — driver accepts the direct request")
    code, body = call("PATCH", "/api/drivers",
                      {"heartbeat": True}, token=driver_token)
    print(f"  driver heartbeat -> HTTP {code}: {str(body)[:120]}")
    code, body = call("PATCH", "/api/rides",
                      {"id": ride_id, "action": "acceptDirect"}, token=driver_token)
    print(f"  acceptDirect -> HTTP {code}: {str(body)[:220]}")
    if code != 200:
        sys.exit(8)

    # find the held seat
    code, state = call("GET", "/api/state", token=rider_token)
    passenger_id = fare = None
    for r in (state.get("rides") or []):
        mp = r.get("myPassenger")
        if mp and r.get("status") == "accepted":
            passenger_id, fare = mp["id"], mp.get("fare")
            print(f"  seat held: passenger {passenger_id} fare N{fare} "
                  f"({r.get('fromLabel')} -> {r.get('toLabel')})")
    if not passenger_id:
        print(f"  no held seat found — state rides: "
              f"{str(state.get('rides'))[:300]}")
        sys.exit(9)

    # ---------------- Phase 6: PAYMENT INIT ----------------
    section("PHASE 6 — POST /api/payments/init (the moment of truth)")
    code, body = call("POST", "/api/payments/init",
                      {"passengerId": passenger_id}, token=rider_token)
    print(f"  HTTP {code}")
    print("  response:")
    print("  " + json.dumps(body, indent=2, ensure_ascii=False)[:1500])
    if code == 200 and body.get("authorizationUrl"):
        print("\n  >>> SUCCESS: Flutterwave returned a hosted-checkout link.")
        print(f"  >>> {body['authorizationUrl']}")
        print("  >>> reference:", body.get("reference"))
    elif code == 502:
        print("\n  >>> Flutterwave REJECTED the transaction (real reason above).")
    print("\nNOTE: seat left on 'hold' for the report; it expires after 15 min.")


if __name__ == "__main__":
    main()
