#!/usr/bin/env python3
"""Post-process CAMPUSRIDE report docx:
1. Footer PAGE fields get explicit \\* ROMAN / \\* arabic switches (WPS compat).
2. Remove empty <w:pgNumType/> emitted for the cover section.
Mapping: the 2nd section (TOC) footer -> ROMAN, 3rd (body) -> arabic.
"""
import re
import shutil
import sys
import zipfile

path = sys.argv[1]
tmp = path + ".tmp"

with zipfile.ZipFile(path, "r") as zin:
    names = zin.namelist()
    data = {n: zin.read(n) for n in names}

doc = data["word/document.xml"].decode("utf-8")

# 0. remove duplicate hyperlink TOC entry injected into the field's first
#    paragraph (renders as a page-number-less duplicate of entry 1)
dup = re.findall(r'<w:hyperlink[^>]*w:anchor="_Toc\d+"[^>]*>.*?</w:hyperlink>', doc, re.S)
doc = re.sub(r'<w:hyperlink[^>]*w:anchor="_Toc\d+"[^>]*>.*?</w:hyperlink>', "", doc, flags=re.S)
print("duplicate hyperlink entries removed:", len(dup))

# 1. remove empty pgNumType (cover section)
doc_before = doc
doc = re.sub(r"<w:pgNumType/>", "", doc)
removed = len(re.findall(r"<w:pgNumType/>", doc_before))

# 2. map each sectPr's footerReference to its format by section order.
# Section 2 (TOC) -> ROMAN, section 3 (body) -> arabic.
sect_prs = re.findall(r"<w:sectPr.*?</w:sectPr>|<w:sectPr[^>]*/>", doc, re.S)
rels = data["word/_rels/document.xml.rels"].decode("utf-8")
rid_to_target = dict(re.findall(r'Id="([^"]+)"[^>]*Target="([^"]+)"', rels))

footer_fmt = {}  # footer xml filename -> 'ROMAN'|'arabic'
for idx, sp in enumerate(sect_prs):
    for rid in re.findall(r'<w:footerReference[^>]*r:id="([^"]+)"', sp):
        target = rid_to_target.get(rid, "")
        fname = "word/" + target.lstrip("/")
        if idx == 1:
            footer_fmt[fname] = "ROMAN"
        elif idx == 2:
            footer_fmt[fname] = "arabic"
print("sections:", len(sect_prs), "footer formats:", footer_fmt, "pgNumType removed:", removed)

for fname, fmt in footer_fmt.items():
    if fname not in data:
        print("WARN: missing", fname)
        continue
    xml = data[fname].decode("utf-8")
    xml2 = re.sub(
        r"(<w:instrText[^>]*>)\s*PAGE\s*(</w:instrText>)",
        r"\1 PAGE \\* " + fmt + r" \\* MERGEFORMAT \2",
        xml,
    )
    if xml2 != xml:
        data[fname] = xml2.encode("utf-8")
        print("patched", fname, "->", fmt)

data["word/document.xml"] = doc.encode("utf-8")

with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
    for n in names:
        zout.writestr(n, data[n])
shutil.move(tmp, path)
print("done")
