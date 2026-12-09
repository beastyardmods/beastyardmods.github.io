import json
import struct
import sys
import zipfile
import zlib
from pathlib import Path

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


icon = (b"\x89PNG\r\n\x1a\n" +
        chunk(b"IHDR", struct.pack(">IIBBBBB", 256, 256, 8, 2, 0, 0, 0)) +
        chunk(b"IDAT", zlib.compress((b"\x00" + b"\x37\x58\x66" * 256) * 256)) +
        chunk(b"IEND", b""))
(out / "yard-icon.png").write_bytes(icon)
for version in ("1.0.0", "1.1.0"):
    with zipfile.ZipFile(out / ("yard-" + version + ".zip"), "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps({
            "name": "Yard_QA_Map", "version_number": version, "description": "Isolated QA archive.",
            "dependencies": ["ExampleTeam-ExampleLoader-1.2.0"] if version == "1.1.0" else [],
            "website_url": "https://example.com/yard/",
        }))
        z.writestr("README.md", "# QA archive\nThis archive exists only in the isolated acceptance database.")
        z.writestr("icon.png", icon)
        z.writestr("CHANGELOG.md", "# Changes\nImported test changelog.")
        z.writestr("Maps/qa-map.txt", "Inert QA archive content.")
with zipfile.ZipFile(out / "mod-files.zip", "w") as z:
    z.writestr("Maps/qa-map.txt", "Inert QA archive content.")
with zipfile.ZipFile(out / "incomplete.zip", "w") as z:
    z.writestr("README.md", "This intentionally incomplete fixture omits mod files.")
