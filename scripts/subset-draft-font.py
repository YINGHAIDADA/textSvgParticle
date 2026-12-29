"""Rebuild the local WenKai webfonts from official Regular and Medium TTFs."""

import argparse
from pathlib import Path
import re
import string

from fontTools import subset


ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("regular", type=Path)
    parser.add_argument("medium", type=Path)
    args = parser.parse_args()
    sources = [ROOT / "index.html"]
    for folder in ("src", "experiments"):
        for pattern in ("*.html", "*.ts"):
            sources.extend((ROOT / folder).rglob(pattern))
    copy = "".join(path.read_text(encoding="utf-8") for path in sources)
    characters = set(string.printable + "·–—×")
    characters.update(re.findall(r"[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]", copy))
    text = "".join(sorted(characters))
    dest = ROOT / "public" / "fonts"
    dest.mkdir(parents=True, exist_ok=True)

    for path, weight in [(args.regular, "regular"), (args.medium, "medium")]:
        options = subset.Options()
        options.flavor = "woff2"
        options.name_IDs = [0, 1, 2, 4, 5, 6, 13, 14]
        font = subset.load_font(path, options)
        sub = subset.Subsetter(options=options)
        sub.populate(text=text)
        sub.subset(font)
        subset.save_font(font, dest / f"wenkai-draft-{weight}.woff2", options)


if __name__ == "__main__":
    main()
