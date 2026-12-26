#!/usr/bin/env python3
"""Builds public/privacy.html and public/delete-account.html from the .md sources.

    pip install markdown
    python3 play-store/build_pages.py

Edit play-store/legal-values.json first. The script refuses to run while any value is
still a "FILL ME" placeholder, so you can't publish an unfinished policy by accident.
"""
import json, pathlib, re, sys
import markdown

here = pathlib.Path(__file__).parent
public = here.parent / "public"
values = json.loads((here / "legal-values.json").read_text())
missing = [k for k, v in values.items() if "FILL ME" in v]
if not values.get("SITE_URL", "").startswith("https://"):
    missing.append("SITE_URL (must start with https://)")
if missing:
    sys.exit("Fill these in play-store/legal-values.json first: " + ", ".join(missing))

CSS = """:root{--bg:#fbf8ef;--fg:#1c2a24;--muted:#5d6b64;--line:#e3dcc8;--brand:#1f4a3c}
@media(prefers-color-scheme:dark){:root{--bg:#14201b;--fg:#ece8da;--muted:#a3b0a8;--line:#2c3b34;--brand:#7fc3a6}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:46rem;margin:0 auto;padding:1.25rem 16px 4rem}
h1{font-size:1.8rem;line-height:1.2;color:var(--brand)}h2{margin-top:2rem;font-size:1.2rem}
a{color:var(--brand)}table{border-collapse:collapse;width:100%;font-size:.95rem}
th,td{border:1px solid var(--line);padding:.5rem;text-align:left;vertical-align:top}
code{background:rgba(127,127,127,.15);padding:.1rem .3rem;border-radius:4px}"""

def build(src, out, title):
    text = (here / src).read_text()
    for k, v in values.items():
        text = text.replace("{{%s}}" % k, v)
    left = re.findall(r"\{\{[A-Z_]+\}\}", text)
    if left:
        sys.exit("Unresolved placeholders in %s: %s" % (src, sorted(set(left))))
    body = markdown.markdown(text, extensions=["tables"])
    html = ("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">"
            "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
            "<title>%s</title><style>%s</style></head><body><main>%s</main></body></html>" % (title, CSS, body))
    (public / out).write_text(html)
    print("wrote", public / out)

build("PRIVACY_POLICY.md", "privacy.html", "Zbook Privacy Policy")
build("DELETE_ACCOUNT_PAGE.md", "delete-account.html", "Delete your Zbook account")
