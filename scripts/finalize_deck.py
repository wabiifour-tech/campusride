#!/usr/bin/env python3
"""Finalize the CampusRide submission deck:
   1. embed both H.264/AAC recordings over the video zones (slides 6 & 7)
   2. normalize Tinos -> Times New Roman
   3. add short speaker notes to every slide
   4. audit sizes, fonts, media, notes."""
from pptx import Presentation
from pptx.util import Inches, Pt

PPTX = '/home/z/my-project/download/CampusRide_World_Organization_Submission.pptx'
RIDER = '/home/z/my-project/download/campusride-rider-workflow.mp4'
DRIVER = '/home/z/my-project/download/campusride-driver-workflow.mp4'
RPOSTER = '/home/z/my-project/download/slides/shots/r-home.png'
DPOSTER = '/home/z/my-project/download/slides/shots/d-home.png'

NOTES = [
    "Good morning. This is CampusRide, a campus ride-sharing platform built for Redeemer's University and submitted to the World Organization. Everything shown today comes from the running platform.",
    "The presentation has two parts: the platform itself, and the operations and finance behind it.",
    "CampusRide fixes campus transport: published fares, verified drivers, and a full audit trail. This submission is backed by real journeys, not mock-ups.",
    "Three problems motivated the platform: opaque pricing, no accountability, and untraceable cash payments.",
    "The answer is one app with three roles — riders, verified drivers, and transport staff — with fares computed server-side. It installs as a PWA on any phone, including Xiaomi devices.",
    "This is a real rider journey, recorded live: sign-in by matric number, a charter of a Keke at the approved ₦450, live acceptance, in-app payment, and the completion receipt. Click the phone to play the 55-second recording.",
    "And the same ride from the driver's side: the request arriving in real time, acceptance, payment confirmation, and the transaction history showing ₦1,350 in fares and ₦1,290 after platform fees. 47-second recording.",
    "Four feature pillars: real-time matching, live GPS limited to active rides, in-app payments with automatic refunds, and push notifications plus ratings.",
    "All fares are fixed and published. Shared seats are ₦150 or ₦200 by destination class; whole-vehicle charters range from ₦450 for a Keke to ₦1,800 for a Shuttle on higher-fare destinations.",
    "The platform fee is deliberately small: ₦10 to ₦20 depending on trip type and tier. In our recorded ₦450 charter, the driver keeps ₦430 — 95.6 percent.",
    "This is the driver's live ledger: three completed charters, ₦1,350 gross, ₦60 in platform fees, ₦1,290 net — each journey referenced and traceable. Cancellations charge nothing.",
    "Accountability is built in: verified identities, admin approval and suspension, and a full audit trail for every journey.",
    "Technically: Next.js and TypeScript, Prisma over PostgreSQL, real-time via server-sent events and web push, deployed to Vercel with an automated schema pipeline.",
    "The platform is live today. Next steps are real payment integration, expansion to other campuses, and a partnership to formalise the transport framework.",
    "Thank you. Fixed fares, verified drivers, accountable money — we welcome the World Organization's questions.",
]

prs = Presentation(PPTX)
print('slides:', len(prs.slides), '| size:',
      prs.slide_width / 914400, 'x', prs.slide_height / 914400, 'in')

# 1) videos over the video zones (top 138px = 1.4375in)
L, T, W, H = Inches(0.5), Inches(1.4375), Inches(2.5), Inches(5.396)
prs.slides[5].shapes.add_movie(RIDER, L, T, W, H,
                               poster_frame_image=RPOSTER, mime_type='video/mp4')
prs.slides[6].shapes.add_movie(DRIVER, L, T, W, H,
                               poster_frame_image=DPOSTER, mime_type='video/mp4')
print('videos embedded on slides 6 & 7')

# 2) font normalization
from collections import Counter
fonts = Counter()

def fix(shapes):
    for sh in shapes:
        if sh.shape_type == 6:
            fix(sh.shapes)
            continue
        if sh.has_text_frame:
            for p in sh.text_frame.paragraphs:
                for r in p.runs:
                    if not r.text.strip():
                        continue
                    if r.font.name in ('Tinos', 'Liberation Sans Narrow'):
                        r.font.name = 'Times New Roman'
                    fonts[r.font.name] += 1

for s in prs.slides:
    fix(s.shapes)
prs.save(PPTX)
print('fonts after fix:', dict(fonts))

# 3) speaker notes
prs2 = Presentation(PPTX)
for i, s in enumerate(prs2.slides):
    s.notes_slide.notes_text_frame.text = NOTES[i]
prs2.save(PPTX)
print('notes added:', len(NOTES))

# 4) audit
prs3 = Presentation(PPTX)
sizes = Counter()

def audit(shapes):
    for sh in shapes:
        if sh.shape_type == 6:
            audit(sh.shapes)
            continue
        if sh.has_text_frame:
            for p in sh.text_frame.paragraphs:
                for r in p.runs:
                    if r.text.strip() and r.font.size:
                        sizes[r.font.size.pt] += 1

for s in prs3.slides:
    audit(s.shapes)
print('sizes (pt):', dict(sorted(sizes.items())))
print('media on 6/7:', sum(1 for i in (5, 6) for sh in prs3.slides[i].shapes if sh.shape_type == 16))
print('slides with notes:', sum(1 for s in prs3.slides if s.has_notes_slide and s.notes_slide.notes_text_frame.text.strip()))
