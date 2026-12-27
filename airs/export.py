"""Copy the dashboard, with its saved results, into a folder that any website can serve.

The copy replays the latest detection run. It needs no Python and no model.
"""
import argparse
import html
import json
from pathlib import Path

from airs.dashboard import PAGES, WEB, data

HOME_MARK = "  <!-- airs.export adds the link back and the dataset credit here -->\n"
PORTFOLIO = 'href="https://believeinakshat.vercel.app/"'  # on the logo
MADE = 'href="https://believeinakshat.vercel.app/made/'  # on the light bulb
HOME = """  <p class="home"><a href="{home}">Back to portfolio</a><span class="muted">Replays saved results from the \
<a class="credit" href="https://research.unsw.edu.au/projects/unsw-nb15-dataset" target="_blank" rel="noopener noreferrer">\
UNSW-NB15 dataset</a> by Nour Moustafa and Jill Slay. No live traffic, and nothing is really blocked.</span></p>
"""


def export(folder: Path, base: str, home: str, results: str | None = None) -> list[str]:
    """Write the site and return the file names. `base` is the web address the folder is served at."""
    versions = json.loads(results or data())
    if not any(version["report"] and version["run"] for version in versions.values()):
        raise ValueError("Nothing to show yet. Run 'python -m airs.train' and 'python -m airs.detect' first.")
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    names = sorted({name for name, _ in PAGES.values()})
    for name in names:
        (folder / name).write_bytes((WEB / name).read_bytes())
    page = (WEB / "index.html").read_text(encoding="utf-8")
    # The base makes file links work with or without a slash at the end of the address.
    page = page.replace("<head>\n", f'<head>\n  <base href="{html.escape(base)}">\n', 1)
    page = page.replace(HOME_MARK, HOME.format(home=html.escape(home)), 1)
    page = page.replace(PORTFOLIO, f'href="{html.escape(home)}"', 1)
    page = page.replace(MADE, 'href="/made/', 1)
    (folder / "index.html").write_text(page, encoding="utf-8", newline="\n")
    (folder / "data.json").write_text(json.dumps(versions, separators=(",", ":")), encoding="utf-8", newline="\n")
    return [*names, "data.json"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="where to write the site, for example ../Portfolio/public/airs")
    parser.add_argument("--base", default="/airs/", help="web address the folder is served at")
    parser.add_argument("--home", default="/#project-airs", help="where the 'Back to portfolio' link goes")
    args = parser.parse_args()
    names = export(args.folder, args.base, args.home)
    print(f"Wrote {len(names)} files to {args.folder}")


if __name__ == "__main__":
    main()
