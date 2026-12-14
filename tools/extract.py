"""Extract named STEP occurrences from the original practice field or robot."""

import pickle
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from shared.cad.step import extract

if __name__ == "__main__":
    name = sys.argv[1] if len(sys.argv) > 1 else "robot"
    data = extract(Path("cad") / (name + ".step"))
    with open("cad/" + name + ".pkl", "wb") as target:
        pickle.dump(data, target)
