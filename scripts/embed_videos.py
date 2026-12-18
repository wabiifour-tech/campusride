#!/usr/bin/env python3
"""Embed the two real screen recordings into the CampusRide submission
deck, exactly over the .video-zone rectangles (48,101,240x518 px on the
1280x720 canvas = 0.5in, 1.052in, 2.5in, 5.396in on the 13.333x7.5in slide).
Also verifies deck structure after embedding."""
from pptx import Presentation
from pptx.util import Inches

PPTX = '/home/z/my-project/download/CampusRide_World_Organization_Submission.pptx'
RIDER_MP4 = '/home/z/my-project/download/campusride-rider-workflow.mp4'
DRIVER_MP4 = '/home/z/my-project/download/campusride-driver-workflow.mp4'
RIDER_POSTER = '/home/z/my-project/download/slides/shots/r-home.png'
DRIVER_POSTER = '/home/z/my-project/download/slides/shots/d-home.png'

L, T, W, H = Inches(0.5), Inches(1.052), Inches(2.5), Inches(5.396)

prs = Presentation(PPTX)
print('slides:', len(prs.slides))

# verify titles by first text on each slide
for i, s in enumerate(prs.slides, 1):
    txts = [sh.text_frame.text.split('\n')[0] for sh in s.shapes if sh.has_text_frame and sh.text_frame.text.strip()]
    print(i, '|', (txts[0] if txts else '(no text)')[:60])

def embed(slide_idx, mp4, poster):
    slide = prs.slides[slide_idx]
    movie = slide.shapes.add_movie(mp4, L, T, W, H, poster_frame_image=poster, mime_type='video/mp4')
    return movie

# slide index 5 = 6th slide (Rider), 6 = 7th slide (Driver)
m1 = embed(5, RIDER_MP4, RIDER_POSTER)
m2 = embed(6, DRIVER_MP4, DRIVER_POSTER)
print('embedded rider video:', m1.name, m1.shape_type)
print('embedded driver video:', m2.name, m2.shape_type)

prs.save(PPTX)
print('saved')

# re-open and verify
prs2 = Presentation(PPTX)
for i in (5, 6):
    s = prs2.slides[i]
    movies = [sh for sh in s.shapes if sh.shape_type == 16]  # MEDIA
    print(f'slide {i+1} media shapes:', len(movies))
print('OK')
