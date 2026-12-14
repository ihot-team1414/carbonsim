"""Read individual 1414 results and alliance counts from public 2024 scorecards."""

from collections import Counter
from pathlib import Path
import re
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "output/game/integration24/matches"
TBA = "https://www.thebluealliance.com"


def page(name, path):
    cached = CACHE / (name + ".html")
    if not cached.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        with urlopen(TBA + path, timeout=25) as response:
            cached.write_bytes(response.read())
    return cached.read_text()


def record(key, team):
    data = page(key, "/match/" + key)
    assert f'data-match="{key}"' in data
    cells = re.findall(r"<td\b(.*?)</td>", data, re.S)
    cell = next(t for t in cells if f'href="/team/{team}/2024"' in t)
    side = re.search('class="(red|blue)(?: winner)?"', cell)[1]
    leave, endgame = re.findall(
        r'<span [^>]*title="' + str(team) + r'"[^>]*>[^<]*', data
    )
    status = (
        "park" if "Park" in endgame else "onstage" if "Onstage" in endgame else "none"
    )
    assert status != "none" or "glyphicon-remove" in endgame
    assert "glyphicon-ok" in leave or "glyphicon-remove" in leave

    def scores(label):
        idx = next(i for i, c in enumerate(cells) if label in c)
        totals = cells[idx + (1 if side == "blue" else -1)]
        assert f'class="{side}"' in totals
        return list(map(int, re.findall(r">\s*(\d+)\s*(?=<|$)", totals)))

    (amp,) = scores("Teleop Amp Note Count")
    standard, boosted = scores("Teleop Speaker Note Count")
    return dict(
        match=key,
        team=team,
        side=side,
        left="glyphicon-ok" in leave,
        endgame=status,
        alliance_amp=amp,
        alliance_speaker=standard,
        alliance_boosted=boosted,
        zebra='data-zebramotionworks="' in data,
    )


if __name__ == "__main__":
    index = page("team", "/team/1414/2024")
    matches = sorted(set(re.findall(r"/match/(2024[a-z0-9]+_(?:sf|f)\d+m\d+)", index)))
    results = [record(key, 1414) for key in matches]
    for r in results + [record("2024cmptx_f1m1", 1690), record("2024cmptx_f1m2", 1690)]:
        print(r)
    print("1414 playoffs", len(results))
    for label in ("left", "endgame", "zebra"):
        print(label, Counter(r[label] for r in results))
    for label in ("alliance_amp", "alliance_speaker", "alliance_boosted"):
        print(label, sum(r[label] for r in results))
