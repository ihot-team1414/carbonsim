"""Measure cross-field runs in 2023 Einstein playoff tracking.

Run with numpy and scipy. Only public match pages are cached in output/.
Zebra tags give XY position in feet at 10 Hz. Heading and payload are unknown.
"""
import html
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen
import numpy as np
from scipy.signal import savgol_filter

ROOT = Path('output/matches')
ROOT.mkdir(parents=True, exist_ok=True)
WIDTH = 16.541
games = [f'sf{k}m1' for k in range(1, 14)] + ['f1m1','f1m2']
runs = []
robots = 0
teams=set()
included=[]

for game in games:
    path = ROOT / (game+'.html')
    key = '2023cmptx_'+game
    if not path.exists():
        with urlopen(Request('https://www.thebluealliance.com/match/'+key,headers={'User-Agent':'IHOT-Arm-Lab/1.0'}),timeout=20) as response:
            path.write_bytes(response.read())
    match = re.search('data-zebramotionworks="([^"]+)"', path.read_text())
    if not match:
        continue
    data = json.loads(html.unescape(match[1]))
    if data['key'] != key:
        raise ValueError('Unexpected match key')
    times = np.array(data['times'])
    included.append(game)
    for alliance in data['alliances'].values():
        for bot in alliance:
            xy = np.array([bot['xs'],bot['ys']],dtype=float).T * .3048
            if not np.isfinite(xy).any():
                continue
            robots+=1
            teams.add(bot['team_key'])
            # Exclude missing samples, broken clocks and discontinuities instead of
            # interpolating across tracking outages. Skip the autonomous period.
            valid = np.isfinite(xy).all(axis=1) & (times >= 18)
            valid[1:] &= (np.abs(np.diff(times)-.1)<.001) & (np.linalg.norm(np.diff(xy,axis=0),axis=1)<.68)
            for chunk in np.split(xy,np.flatnonzero(~valid)):
                if len(chunk)<23:
                    continue
                chunk=chunk[1:]
                pos,vel,acc = [savgol_filter(chunk,9,3,deriv=d,delta=.1,axis=0) for d in range(3)]
                speed=np.linalg.norm(vel,axis=1)
                last=0
                for j,x in enumerate(pos[:,0]):
                    zone=-1 if x<=3 else 1 if x>=WIDTH-3 else 0
                    if not zone:
                        continue
                    if last==-zone:
                        sl=slice(start,j+1)
                        v=speed[sl]
                        a=np.linalg.norm(acc[sl],axis=1)
                        runs.append((key,bot['team_key'],(j-start)*.1,v.min(),v.max(),v,a))
                    start,last=j,zone
fast = [r for r in runs if r[3]>=1 and r[4]<=6]
print('Public playoff matches with Zebra records',included)
print('robot-match tracks',robots,'teams',len(teams),'transits',len(runs),'uninterrupted',len(fast))
for subset in [runs,fast]:
    for k,name in [(2,'duration (s)'),(3,'min speed'),(4,'peak speed'),(5,'speed'),(6,'acceleration')]:
        values=np.concatenate([np.atleast_1d(r[k]) for r in subset])
        print(name, 'p10, p50, p90, p95',np.round(np.percentile(values,[10,50,90,95]),2))
