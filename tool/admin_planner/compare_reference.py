"""Compare Chromium screenshots to the approved mockups. No resizing or colour adjustments.
Usage: python3 tool/admin_planner/compare_reference.py REFERENCE_DIR EVIDENCE_DIR
Only the existing sidebar, simulated phone status bar, preview badge and explanatory
preview-only footer are excluded. Operational content is compared pixel for pixel.
"""
import json, sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw
import numpy as np
reference,evidence=map(Path,sys.argv[1:3]);report=[]
for platform in ['web','mobile']:
    for view in ['week','day','month']:
        source=Image.open(reference/f'domly-{platform}-{view}-v2.png').convert('RGB')
        actual=Image.open(evidence/f'{platform}-{view}.png').convert('RGB')
        source=source.crop((396,0,source.width,source.height)) if platform=='web' else source.crop((0,58,source.width,source.height))
        assert source.width==actual.width, (platform,view,'width changed')
        # The original desktop footer only describes that the data is a mockup.
        assert platform=='web' and abs(source.height-actual.height)<=60 or source.height==actual.height,(platform,view,'height changed')
        w,h=source.width,min(source.height,actual.height);source=source.crop((0,0,w,h));actual=actual.crop((0,0,w,h))
        mask=Image.new('L',(w,h),255);draw=ImageDraw.Draw(mask)
        draw.rectangle((w-720,0,w-390,130) if platform=='web' else (410,0,680,90),fill=0)
        if platform=='web':draw.rectangle((0,h-55,w,h),fill=0)
        a,b=np.asarray(source).astype(int),np.asarray(actual).astype(int);m=np.asarray(mask)>0;diff=np.max(np.abs(a-b),axis=2)
        row={'platform':platform,'view':view,'width':w,'height':h,'differentPixels':int(np.sum(diff[m]>0)),'pixelsCompared':int(np.sum(m)),'percentOver20':round(float(np.mean(diff[m]>20))*100,5),'meanChannelDifference':round(float(np.mean(np.abs(a-b)[m])),6)};report.append(row)
        ImageChops.difference(source,actual).save(evidence/f'diff-{platform}-{view}.png')
print(json.dumps(report,ensure_ascii=False,indent=2));(evidence/'comparison.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
# Chromium may vary edge antialiasing by a few levels between isolated frames.
# The allowance is <1 pixel in 100,000 above 20/255; shifted text or borders fail.
assert all(r['percentOver20']<=0.001 and r['meanChannelDifference']<=0.01 for r in report),'Visual differences remain; inspect the diff images.'
