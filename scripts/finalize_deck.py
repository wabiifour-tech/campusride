#!/usr/bin/env python3
"""Finalize the CampusRide submission deck:
   1. embed both screen recordings over the .video-zone rectangles
   2. normalize text fonts to Times New Roman (Tinos is its metric twin;
      the browser on Linux reported 'Tinos'/'Liberation Sans Narrow')
   3. audit fonts, sizes, media and notes."""
from pptx import Presentation
from pptx.util import Inches

PPTX = '/home/z/my-project/download/CampusRide_World_Organization_Submission.pptx'
prs = Presentation(PPTX)
print('slide size:', prs.slide_width / 914400, 'x', prs.slide_height / 914400, 'in')

# 1) videos — 1:1 scale (96px/in): zone 48px,101px,240x518px
L, T, W, H = Inches(0.5), Inches(1.052), Inches(2.5), Inches(5.396)
prs.slides[5].shapes.add_movie('/home/z/my-project/download/campusride-rider-workflow.mp4', L, T, W, H,
                               poster_frame_image='/home/z/my-project/download/slides/shots/r-home.png',
                               mime_type='video/mp4')
prs.slides[6].shapes.add_movie('/home/z/my-project/download/campusride-driver-workflow.mp4', L, T, W, H,
                                poster_frame_image='/home/z/my-project/download/slides/shots/d-home.png',
                                mime_type='video/mp4')
print('videos embedded')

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
                    name = r.font.name
                    if name in ('Tinos', 'Liberation Sans Narrow'):
                        r.font.name = 'Times New Roman'
                    fonts[r.font.name] += 1

for s in prs.slides:
    fix(s.shapes)
prs.save(PPTX)
print('fonts after fix:', dict(fonts))

# 3) audit
prs2 = Presentation(PPTX)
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

for s in prs2.slides:
    audit(s.shapes)
print('sizes (pt):', dict(sorted(sizes.items())))
print('slides:', len(prs2.slides))
print('media on slides 6/7:', sum(1 for i in (5, 6) for sh in prs2.slides[i].shapes if sh.shape_type == 16))
print('notes slides with text:', sum(1 for s in prs2.slides if s.has_notes_slide and s.notes_slide.notes_text_frame.text.strip()))
