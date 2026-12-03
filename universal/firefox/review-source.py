"""Pack the Firefox entry points and their build inputs for an unlisted AMO submission."""
import json
import sys
import zipfile
from pathlib import Path

root = Path(sys.argv[1]).resolve()
inputs = json.load(sys.stdin)
with zipfile.ZipFile(sys.argv[2], "w", zipfile.ZIP_DEFLATED) as archive:
    files = set()
    for name in inputs:
        path = (root / name).resolve()
        path.relative_to(root)
        if path.is_dir():
            files.update(p for p in path.rglob("*") if p.is_file())
        else:
            files.add(path)
    for file in sorted(files):
        archive.write(file, file.relative_to(root).as_posix())
    archive.writestr("tsconfig.json", json.dumps({"compilerOptions": {
        "target": "ESNext", "module": "Preserve", "moduleDetection": "force", "verbatimModuleSyntax": True, "strict": True,
    }}))
    archive.writestr("BUILD.md", """# Peak Distance for Firefox on Android

Requirements: Node.js 22 or 24, npm, and Python 3 (python on Windows, python3 on Linux).
From the extracted archive root run:

    npm ci
    node universal/firefox/build.mjs

Compare the unpacked extension files in .output/firefox-android/extension with the submitted XPI.
The build requires no API keys, browser profile, Android SDK, or external model service.
Native model and WASM files are redistributed from upstream as documented in docs/REFERENCES.md
and public/THIRD_PARTY_NOTICES.txt. The tracked worker.js is provided alongside them.
""")
