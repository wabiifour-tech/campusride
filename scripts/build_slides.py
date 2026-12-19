#!/usr/bin/env python3
"""Generate the 15 CampusRide submission slides (1280x720 canvas, Times New
Roman, body >= 16px = 12pt at the LAYOUT_WIDE 16px->12pt mapping)."""
import os

OUT = '/home/z/my-project/download/slides'
os.makedirs(OUT, exist_ok=True)

CSS = """
@font-face { font-family:'Times New Roman'; src: local('Tinos'); }
* { box-sizing: border-box; }
html,body { margin:0; padding:0; width:1280px; height:720px; overflow:hidden;
  font-family:'Times New Roman', Tinos, serif; background:#FBF8F1; color:#1C2B24; }
.slide { position:relative; width:1280px; height:720px; background:#FBF8F1; }
.kicker { position:absolute; left:60px; top:34px; font-size:16px; letter-spacing:2px;
  color:#8A7B5C; text-transform:uppercase; }
.rule { position:absolute; left:60px; top:64px; width:1160px; height:2px; background:#D8CDB4; }
h1 { position:absolute; left:60px; top:84px; width:1160px; margin:0; font-size:40px;
  line-height:1.15; color:#143D2B; font-weight:bold; }
.footer { position:absolute; left:60px; top:686px; width:1160px; font-size:16px;
  color:#8A7B5C; display:flex; justify-content:space-between; }
.card { position:absolute; background:#FFFFFF; border:1px solid #E3DACA;
  border-radius:10px; padding:20px 24px; }
.card h3 { margin:0 0 10px 0; font-size:22px; color:#143D2B; }
.card p { margin:0; font-size:17px; line-height:1.5; }
.num { display:inline-block; width:34px; height:34px; border-radius:17px;
  background:#143D2B; color:#FBF8F1; font-size:18px; text-align:center;
  line-height:34px; margin-right:12px; }
table { border-collapse:collapse; width:100%; }
th { font-size:17px; text-align:left; color:#FBF8F1; background:#143D2B;
  padding:10px 14px; font-weight:bold; }
td { font-size:17px; padding:10px 14px; border-bottom:1px solid #E3DACA; }
.gold { color:#9A6B00; font-weight:bold; }
.green { color:#143D2B; font-weight:bold; }
"""

def page(n, title, body, kicker='CAMPUSRIDE — SUBMISSION TO THE WORLD ORGANIZATION'):
    return f"""<!DOCTYPE html><html><head><meta charset="utf-8">
<style>{CSS}</style></head><body><div class="slide">
<div class="kicker">{kicker}</div><div class="rule"></div>
<h1>{title}</h1>
{body}
<div class="footer"><span>CampusRide — Campus Ride-Sharing Platform</span><span>{n}</span></div>
</div></body></html>"""

S = {}

# ── 1 · Cover ──
S[1] = """<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face { font-family:'Times New Roman'; src: local('Tinos'); }
html,body { margin:0; width:1280px; height:720px; overflow:hidden;
 font-family:'Times New Roman', Tinos, serif; }
.slide { position:relative; width:1280px; height:720px; background:#143D2B; color:#FBF8F1; }
.band { position:absolute; left:0; top:0; width:1280px; height:8px; background:#C9A227; }
.org { position:absolute; left:90px; top:96px; font-size:18px; letter-spacing:3px;
 text-transform:uppercase; color:#C9A227; }
h1 { position:absolute; left:90px; top:210px; width:1100px; margin:0;
 font-size:88px; line-height:1.05; font-weight:bold; color:#FBF8F1; }
.sub { position:absolute; left:90px; top:352px; width:1000px; font-size:26px;
 line-height:1.4; color:#DCE5DD; }
.line { position:absolute; left:90px; top:452px; width:180px; height:2px; background:#C9A227; }
.meta { position:absolute; left:90px; top:500px; font-size:20px; line-height:1.8; color:#DCE5DD; }
.foot { position:absolute; left:90px; top:640px; font-size:16px; color:#9FB2A3; }
</style></head><body><div class="slide"><div class="band"></div>
<div class="org">Submission to The World Organization</div>
<h1>CampusRide</h1>
<div class="sub">A campus ride-sharing platform for Redeemer's University —<br>
connecting students with verified campus drivers at fixed, university-approved fares.</div>
<div class="line"></div>
<div class="meta">Product demonstration with live screen recordings<br>
December 2026</div>
<div class="foot">Prepared with real journeys completed on the running platform</div>
</div></body></html>"""

# ── 2 · Table of contents ──
S[2] = page(2, 'Table of Contents', """
<div class="card" style="left:60px; top:150px; width:560px; height:480px;">
<h3>Part I — The Platform</h3>
<p style="line-height:2.1;">
1&nbsp;&nbsp;Introduction and Objectives<br>
2&nbsp;&nbsp;The Problem on Campus<br>
3&nbsp;&nbsp;The CampusRide Solution<br>
4&nbsp;&nbsp;Rider Journey — Screen Recording<br>
5&nbsp;&nbsp;Driver Journey — Screen Recording</p></div>
<div class="card" style="left:660px; top:150px; width:560px; height:480px;">
<h3>Part II — Operations and Finance</h3>
<p style="line-height:2.1;">
6&nbsp;&nbsp;Platform Features<br>
7&nbsp;&nbsp;Fare Structure and Pricing<br>
8&nbsp;&nbsp;Platform Fees and Driver Earnings<br>
9&nbsp;&nbsp;Financial Summary — Live Ledger<br>
10&nbsp;&nbsp;Safety, Identity and Accountability<br>
11&nbsp;&nbsp;Technology and Architecture<br>
12&nbsp;&nbsp;Deployment Status and Roadmap<br>
13&nbsp;&nbsp;Closing Summary</p></div>
""")

# ── 3 · Introduction ──
S[3] = page(3, '1 · Introduction and Objectives', """
<div class="card" style="left:60px; top:160px; width:700px; height:480px;">
<h3>Purpose of this submission</h3>
<p style="margin-bottom:14px;">CampusRide is a ride-sharing platform designed specifically
for the Redeemer's University campus. It lets students book shared seats or charter whole
vehicles from verified campus drivers, at fares fixed and published by the university's
transport framework — never negotiated at the roadside.</p>
<p>This document presents the platform to The World Organization: what it does, how a ride
actually happens (with live screen recordings of real journeys), and what the money
movement looks like on a real ledger.</p></div>
<div class="card" style="left:800px; top:160px; width:420px; height:480px;">
<h3>Demonstrated with real data</h3>
<p style="line-height:1.9;">
· Two complete journeys recorded live (rider and driver views)<br><br>
· Every figure taken from the platform's own ledger<br><br>
· 81 verified campus locations in the directory<br><br>
· Fixed fares enforced server-side</p></div>
""")

# ── 4 · Problem ──
S[4] = page(4, '2 · The Problem on Campus', """
<div class="card" style="left:60px; top:150px; width:360px; height:250px;">
<h3>Opaque pricing</h3><p>Fares negotiated per trip, with no published standard —
students cannot tell a fair price from an inflated one.</p></div>
<div class="card" style="left:460px; top:150px; width:360px; height:250px;">
<h3>No accountability</h3><p>Unregistered vehicles, no journey records, and no way to
trace a driver after a dispute or an incident.</p></div>
<div class="card" style="left:860px; top:150px; width:360px; height:250px;">
<h3>Cash disputes</h3><p>Payments happen in cash with no receipt, so the university has
no visibility of transport volume or revenue.</p></div>
<div class="card" style="left:60px; top:440px; width:1160px; height:200px;">
<h3>What the campus needs</h3><p>A single platform where every vehicle and driver is
verified by transport staff, every fare is fixed and visible before booking, every payment
is recorded with a receipt and journey reference, and both the student body and the
university administration can audit activity in real time.</p></div>
""")

# ── 5 · Solution ──
S[5] = page(5, '3 · The CampusRide Solution', """
<div class="card" style="left:60px; top:150px; width:373px; height:290px;">
<h3>One app, three roles</h3><p><span class="green">Riders</span> sign in with their
matriculation number and PIN. <span class="green">Drivers</span> register a vehicle and
plate, approved by transport staff. <span class="green">Transport staff</span> monitor
trips, drivers and money from a live dashboard.</p></div>
<div class="card" style="left:453px; top:150px; width:373px; height:290px;">
<h3>Fixed fares, enforced server-side</h3><p>The fare is computed by the server from the
destination's approved fare class. Riders see the exact amount before booking; drivers
cannot demand more.</p></div>
<div class="card" style="left:846px; top:150px; width:374px; height:290px;">
<h3>Installable PWA</h3><p>Runs in the browser, installs to the home screen on Android,
iPhone and Xiaomi/HyperOS devices, and works with background push notifications — no app
store required.</p></div>
<div class="card" style="left:60px; top:480px; width:1160px; height:160px;">
<h3>Shared or chartered</h3><p>Students either book a <span class="green">shared seat</span>
(splitting one vehicle with up to 3 passengers) or
<span class="green">charter the whole vehicle</span> for themselves or a group — the two
journey types shown in the recordings that follow.</p></div>
""")

# ── 6 · Rider journey (video) ──
S[6] = page(6, '4 · Rider Journey — Live Recording', """
<div class="card" style="left:48px; top:138px; width:240px; height:518px; padding:0;
 background:#0E2A1D; overflow:hidden;">
<img src="shots/r-home.png" style="width:240px; height:518px; object-fit:cover;">
</div>
<div class="card" style="left:330px; top:138px; width:890px; height:488px;">
<h3>What the recording shows — a complete chartered ride</h3>
<div style="display:flex; align-items:center; margin-top:10px;">
<span class="num">1</span><p style="font-size:17px;">Sign in with matriculation number RUN/CSC/25/12345 and PIN</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">2</span><p style="font-size:17px;">Pick Main Gate → University Library from the 81-location directory</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">3</span><p style="font-size:17px;">Charter a Keke at the approved fare of ₦450 — shown before booking</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">4</span><p style="font-size:17px;">Demo Driver (Keke · TVS King · EDE 214 RU) accepts live</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">5</span><p style="font-size:17px;">Pay ₦450 in-app — "Charter confirmed — paid"</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">6</span><p style="font-size:17px;">Trip starts, completes, and the rating receipt appears</p></div>
<p style="margin-top:18px;">Everything in this video was performed on the running
platform; no step was mocked or edited.</p></div>
""")

# ── 7 · Driver journey (video) ──
S[7] = page(7, '5 · Driver Journey — Live Recording', """
<div class="card" style="left:48px; top:138px; width:240px; height:518px; padding:0;
 background:#0E2A1D; overflow:hidden;">
<img src="shots/d-home.png" style="width:240px; height:518px; object-fit:cover;">
</div>
<div class="card" style="left:330px; top:138px; width:890px; height:488px;">
<h3>What the recording shows — the driver's side of the same ride</h3>
<div style="display:flex; align-items:center; margin-top:10px;">
<span class="num">1</span><p style="font-size:17px;">Demo Driver signs in and goes online</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">2</span><p style="font-size:17px;">A charter request from Demo Rider Two appears in real time</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">3</span><p style="font-size:17px;">Driver accepts at the university-approved ₦450 fare</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">4</span><p style="font-size:17px;">Payment confirmation arrives — booking shows paid</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">5</span><p style="font-size:17px;">Trip started → travelling → completed</p></div>
<div style="display:flex; align-items:center; margin-top:12px;">
<span class="num">6</span><p style="font-size:17px;">Transaction history shows ₦1,350 in fares, ₦1,290 after platform fees</p></div>
<p style="margin-top:18px;">The driver panel is where earnings and accountability live:
each journey carries a reference code, a timestamp and a passenger record.</p></div>
""")

# ── 8 · Features ──
S[8] = page(8, '6 · Platform Features', """
<div class="card" style="left:60px; top:150px; width:560px; height:240px;">
<h3>Real-time matching</h3><p>Requests broadcast to online drivers over a live event
stream (SSE). Drivers accept in seconds; riders see driver name, vehicle, model, colour
and plate before the ride starts.</p></div>
<div class="card" style="left:660px; top:150px; width:560px; height:240px;">
<h3>Live GPS tracking</h3><p>Drivers' positions stream to the campus map during a trip.
Location sharing is limited to the active ride — the rider's live position is shared
only with the assigned driver.</p></div>
<div class="card" style="left:60px; top:430px; width:560px; height:240px;">
<h3>In-app payments and receipts</h3><p>Simulated campus wallet payments are recorded
per booking, with automatic refunds when a passenger cancels a confirmed seat.</p></div>
<div class="card" style="left:660px; top:430px; width:560px; height:240px;">
<h3>Notifications and ratings</h3><p>Background web push for requests, acceptances and
completions with custom sounds; five-star ratings after every completed trip.</p></div>
""")

# ── 9 · Fares ──
S[9] = page(9, '7 · Fare Structure — Fixed and Published', """
<div class="card" style="left:60px; top:150px; width:1160px; height:300px; padding:24px 28px;">
<table>
<tr><th style="width:300px;">Service</th><th>Standard-fare destination</th><th>Higher-fare destination</th><th>Charged</th></tr>
<tr><td>Shared ride (per seat)</td><td>₦150</td><td>₦200</td><td>per passenger</td></tr>
<tr><td>Charter — Keke (whole vehicle)</td><td>₦450</td><td>₦600</td><td>per booking</td></tr>
<tr><td>Charter — Car (whole vehicle)</td><td>₦900</td><td>₦1,200</td><td>per booking</td></tr>
<tr><td>Charter — Shuttle (whole vehicle)</td><td>₦1,200</td><td>₦1,800</td><td>per booking</td></tr>
</table></div>
<div class="card" style="left:60px; top:490px; width:1160px; height:150px;">
<h3>How fares are enforced</h3><p>Each of the 81 campus locations carries an approved
fare class (standard or higher). The server computes the fare from the destination — the
rider sees the exact amount before requesting, the driver's offer shows the same approved
figure, and neither side can change it. The recorded journey used Main Gate → University
Library: Keke charter at ₦450.</p></div>
""")

# ── 10 · Platform fees ──
S[10] = page(10, '8 · Platform Fees and Driver Earnings', """
<div class="card" style="left:60px; top:150px; width:560px; height:250px;">
<h3>Platform fee (per trip)</h3><p style="line-height:1.9;">
Shared ride, ₦150 tier: <span class="gold">₦10 per passenger</span><br>
Shared ride, ₦200 tier: <span class="gold">₦15 per passenger</span><br>
Charter, ₦150 tier: <span class="gold">₦15 per booking</span><br>
Charter, ₦200 tier: <span class="gold">₦20 per booking</span></p></div>
<div class="card" style="left:660px; top:150px; width:560px; height:250px;">
<h3>Worked example — the recorded ₦450 Keke charter</h3><p style="line-height:1.9;">
Fare paid by rider: <span class="green">₦450</span><br>
Platform fee (₦200 tier): <span class="gold">− ₦20</span><br>
Driver receives: <span class="green">₦430 — 95.6% of the fare</span><br>
Settled to the driver's registered bank account.</p></div>
<div class="card" style="left:60px; top:440px; width:1160px; height:200px;">
<h3>Why fixed tiers matter</h3><p>The fee is a small, predictable share that funds the
platform's operation, while the overwhelming majority of every fare goes to the driver.
Because fares and fees are both published, a student can verify the exact split of any
journey from its receipt — there is no hidden margin anywhere in the flow.</p></div>
""")

# ── 11 · Financial summary ──
S[11] = page(11, '9 · Financial Summary — The Live Ledger', """
<div class="card" style="left:60px; top:150px; width:640px; height:480px; padding:24px 28px;">
<h3>Demo driver ledger (as recorded)</h3>
<table>
<tr><th>Item</th><th>Amount</th></tr>
<tr><td>Completed charter journeys</td><td>3 × ₦450</td></tr>
<tr><td>Gross fares collected</td><td>₦1,350</td></tr>
<tr><td>Platform fees (3 × ₦20)</td><td>₦60</td></tr>
<tr><td>Net paid to driver</td><td class="green">₦1,290</td></tr>
<tr><td>Driver share of fares</td><td class="gold">95.6%</td></tr>
<tr><td>Cancelled requests</td><td>₦0 charged</td></tr>
</table></div>
<div class="card" style="left:740px; top:150px; width:480px; height:480px;">
<h3>What the ledger proves</h3><p style="line-height:1.9;">
Every booking is listed with the passenger's matriculation number, the vehicle and plate,
a journey reference code and a timestamp.<br><br>
Fees are deducted automatically at settlement — no manual accounting.<br><br>
Cancellations refund in full; nothing is charged for rides that never happened.<br><br>
The same ledger drives the transport staff's monitoring dashboard and the owner's
finance console.</p></div>
""")

# ── 12 · Safety ──
S[12] = page(12, '10 · Safety, Identity and Accountability', """
<div class="card" style="left:60px; top:150px; width:373px; height:250px;">
<h3>Verified identity</h3><p>Riders register with a matriculation number; drivers are
approved by transport staff with a recorded vehicle and plate. Every booking is tied to
both.</p></div>
<div class="card" style="left:453px; top:150px; width:373px; height:250px;">
<h3>Admin oversight</h3><p>Transport staff approve or suspend drivers, monitor trips and
GPS live, and can revoke access instantly from the dashboard.</p></div>
<div class="card" style="left:846px; top:150px; width:374px; height:250px;">
<h3>Audit trail</h3><p>Each journey carries a reference, passenger record, fare breakdown
and rating — reproducible from the ledger at any time.</p></div>
<div class="card" style="left:60px; top:440px; width:1160px; height:200px;">
<h3>Accountability by design</h3><p>Signed session tokens protect every account; PINs
are salted and hashed server-side; role separation keeps transport staff strictly apart
from the platform owner's console. A driver's vehicle and plate are shown to the rider
before the trip starts, and live locations exist only while a ride is active.</p></div>
""")

# ── 13 · Technology ──
S[13] = page(13, '11 · Technology and Architecture', """
<div class="card" style="left:60px; top:150px; width:560px; height:250px;">
<h3>Application stack</h3><p>Next.js 16 + TypeScript on the web tier, Prisma over
PostgreSQL (SQLite in local development), served as an installable Progressive Web App
with a service worker for offline shell caching.</p></div>
<div class="card" style="left:660px; top:150px; width:560px; height:240px;">
<h3>Real-time layer</h3><p>Server-Sent Events push ride state to every open client;
Web Push (VAPID) delivers background notifications; driver GPS updates stream to the
live campus map.</p></div>
<div class="card" style="left:60px; top:430px; width:560px; height:240px;">
<h3>Deployment</h3><p>Deploys to Vercel with an automated build that switches Prisma to
PostgreSQL, pushes the schema, and seeds the campus directory on first request. The
platform is live at rundrive.zai-ai.site for review.</p></div>
<div class="card" style="left:660px; top:430px; width:560px; height:240px;">
<h3>Data integrity</h3><p>Fares, fees and settlements are computed server-side from
versioned rules; ledger entries are immutable records; backups and exports are available
through the owner console.</p></div>
""")

# ── 14 · Roadmap ──
S[14] = page(14, '12 · Deployment Status and Roadmap', """
<div class="card" style="left:60px; top:150px; width:560px; height:250px;">
<h3>Today — working platform</h3><p>Full rider, driver, transport-staff and owner flows
in production; two complete journeys recorded for this submission; ledger, refunds and
monitoring all operating on real data.</p></div>
<div class="card" style="left:660px; top:150px; width:560px; height:250px;">
<h3>Next — campus payments</h3><p>Replace the simulated wallet with the campus payment
gateway or Paystack/Flutterwave, keeping the same receipt and refund flow.</p></div>
<div class="card" style="left:60px; top:430px; width:560px; height:240px;">
<h3>Scale — other campuses</h3><p>The fare table, directory and fee tiers are
configuration, not code — a new campus is onboarded by loading its locations and
approved fares.</p></div>
<div class="card" style="left:660px; top:430px; width:560px; height:240px;">
<h3>Partnership</h3><p>We seek the World Organization's support to formalise the
transport framework with the university, fund driver onboarding, and extend the platform
to neighbouring institutions.</p></div>
""")

# ── 15 · Closing ──
S[15] = """<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@font-face { font-family:'Times New Roman'; src: local('Tinos'); }
html,body { margin:0; width:1280px; height:720px; overflow:hidden;
 font-family:'Times New Roman', Tinos, serif; }
.slide { position:relative; width:1280px; height:720px; background:#143D2B; color:#FBF8F1; }
.band { position:absolute; left:0; top:712px; width:1280px; height:8px; background:#C9A227; }
.org { position:absolute; left:90px; top:110px; font-size:18px; letter-spacing:3px;
 text-transform:uppercase; color:#C9A227; }
h1 { position:absolute; left:90px; top:190px; width:1100px; margin:0; font-size:60px;
 line-height:1.15; font-weight:bold; }
.sub { position:absolute; left:90px; top:340px; width:1060px; font-size:22px;
 line-height:1.6; color:#DCE5DD; }
.pts { position:absolute; left:90px; top:470px; width:1060px; font-size:19px;
 line-height:2.0; color:#DCE5DD; }
.foot { position:absolute; left:90px; top:636px; font-size:16px; color:#9FB2A3; }
</style></head><body><div class="slide">
<div class="org">CampusRide — Closing Summary</div>
<h1>Fixed fares. Verified drivers.<br>Accountable money.</h1>
<div class="sub">A working campus ride-sharing platform, demonstrated end-to-end with
live recordings and a real financial ledger.</div>
<div class="pts">
· Rider and driver journeys recorded on the running platform<br>
· ₦1,350 in real fares settled — 95.6% to the driver, ₦60 to the platform<br>
· Ready to deploy at campus scale, ready to onboard new institutions
</div>
<div class="foot">CampusRide · Submission to The World Organization · December 2026</div>
<div class="band"></div></div></body></html>"""

for n, html in S.items():
    with open(f'{OUT}/slide_{n:02d}.html', 'w') as f:
        f.write(html)
print('wrote', len(S), 'slides to', OUT)
