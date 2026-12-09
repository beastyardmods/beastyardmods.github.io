import base64
import hashlib
import io
import json
import os
import re
import shutil
import socketserver
import stat
import subprocess
import tempfile
import time
import warnings
import zipfile
import zlib
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path, PurePosixPath

from PIL import Image, ImageOps

MIB = 1024 * 1024
ZIP_LIMIT = 250 * MIB
IMAGE_LIMIT = 12 * MIB
EXPANDED_LIMIT = 1024 * MIB
FILE_LIMIT = 512 * MIB
ENTRY_LIMIT = 5000
Image.MAX_IMAGE_PIXELS = 24_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
SEMVER = r"(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?"
DEPENDENCY = re.compile(r"[A-Za-z0-9_-]+-[A-Za-z0-9_]+-(" + SEMVER + r")")
WINDOWS_RESERVED = re.compile(r"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", re.I)
THUNDERSTORE_FILES = {"manifest.json", "README.md", "icon.png"}
DOCUMENT_NAMES = {name.casefold() for name in (*THUNDERSTORE_FILES, "CHANGELOG.md")}
PACKAGE_METADATA_LIMIT = MIB
BUNDLE_LIMIT = 1100 * MIB


class InvalidPackage(ValueError):
    pass


def valid_version(value):
    if not isinstance(value, str) or len(value) > 50 or not re.fullmatch(SEMVER, value):
        return False
    return not any(part.isdigit() and len(part) > 1 and part.startswith("0")
                   for part in value.partition("-")[2].split("."))


def checked_members(archive):
    entries = archive.infolist()
    if len(entries) > ENTRY_LIMIT:
        raise InvalidPackage("The archive exceeds the 5,000 entry limit.")
    keys = {}
    total = 0
    for entry in entries:
        raw = entry.orig_filename
        parts = raw.rstrip("/").split("/")
        if len(raw) > 512 or len(parts) > 24 or "\\" in raw or any(
            part in {"", ".", ".."} or part.endswith((" ", ".")) or len(part.encode()) > 240
            or WINDOWS_RESERVED.match(part) or any(ord(c) < 32 or c in ':*?"<>|' for c in part)
            for part in parts
        ):
            raise InvalidPackage("The ZIP contains an unsafe or unsupported path.")
        key = "/".join(parts).casefold()
        mode = stat.S_IFMT(entry.external_attr >> 16)
        if mode not in (0, stat.S_IFREG, stat.S_IFDIR) or key in keys:
            raise InvalidPackage("The ZIP contains a duplicate path, link, or special file.")
        if entry.flag_bits & 1 or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            raise InvalidPackage("Use an unencrypted ZIP with stored or deflated entries.")
        if not entry.is_dir() and PurePosixPath(raw).suffix.lower() in {".zip", ".7z", ".rar", ".tar", ".gz"}:
            raise InvalidPackage("Remove nested archives before uploading.")
        keys[key] = entry.is_dir()
        total += entry.file_size
        if total > EXPANDED_LIMIT or entry.file_size > FILE_LIMIT or (
            entry.file_size > 10 * MIB and entry.file_size > 500 * max(entry.compress_size, 1)
        ):
            raise InvalidPackage("The ZIP exceeds safe expansion limits.")
    for key in keys:
        if any(keys.get(str(parent)) is False for parent in PurePosixPath(key).parents):
            raise InvalidPackage("A ZIP entry conflicts with an existing file path.")
    return entries


def metadata(archive, entries):
    files = {entry.filename: entry for entry in entries if not entry.is_dir()}
    limits = {"manifest.json": 64 * 1024, "README.md": MIB, "icon.png": 4 * MIB}
    for name, limit in limits.items():
        if name not in files or not 0 < files[name].file_size <= limit:
            raise InvalidPackage("Include a non-empty " + name + " at the ZIP root within its file size limit.")
    manifest = json.loads(archive.read("manifest.json").decode("utf-8-sig"))
    if not isinstance(manifest, dict):
        raise InvalidPackage("The manifest must be a JSON object.")
    if not isinstance(manifest.get("name"), str) or not re.fullmatch(r"[A-Za-z0-9_]{1,128}", manifest["name"]):
        raise InvalidPackage("The manifest name must contain only letters, digits, and underscores.")
    if not valid_version(manifest.get("version_number")):
        raise InvalidPackage("The manifest needs a valid semantic version.")
    if not isinstance(manifest.get("description"), str) or not 0 < len(manifest["description"].strip()) <= 250:
        raise InvalidPackage("The manifest needs a description of up to 250 characters.")
    if not isinstance(manifest.get("website_url"), str) or len(manifest["website_url"]) > 500:
        raise InvalidPackage("The manifest needs a website_url field. It can be empty.")
    refs = manifest.get("dependencies")
    if not isinstance(refs, list) or len(refs) > 50:
        raise InvalidPackage("The manifest needs a dependencies array with up to 50 entries.")
    for ref in refs:
        match = DEPENDENCY.fullmatch(ref) if isinstance(ref, str) and len(ref) <= 150 else None
        if not match or not valid_version(match[1]):
            raise InvalidPackage("Use Team-Package-Version notation for manifest dependencies.")
    if len(set(refs)) != len(refs):
        raise InvalidPackage("The manifest contains duplicate dependencies.")
    readme = archive.read("README.md").decode("utf-8-sig").strip()
    if not readme:
        raise InvalidPackage("README.md needs installation or usage information.")
    icon = archive.read("icon.png")
    try:
        with Image.open(io.BytesIO(icon), formats=["PNG"]) as image:
            if image.size != (256, 256):
                raise InvalidPackage("The package icon must be a 256 by 256 PNG.")
            image.verify()
    except OSError as error:
        raise InvalidPackage("The package icon could not be read. Use a valid 256 by 256 PNG.") from error
    changelog = ""
    if "CHANGELOG.md" in files and files["CHANGELOG.md"].file_size <= MIB:
        try:
            changelog = archive.read("CHANGELOG.md").decode("utf-8-sig").strip()
        except UnicodeError:
            pass
    parsed = {k: manifest[k] for k in ("name", "version_number", "description", "dependencies", "website_url")}
    return parsed, readme, changelog


def archive_details(archive, entries, zip_format, include_import=False):
    fields = {}
    stripped = set()
    if zip_format != "mod":
        manifest, readme, changelog = metadata(archive, entries)
        stripped = THUNDERSTORE_FILES | {"CHANGELOG.md"}
        fields["manifest"] = manifest
        if include_import:
            fields["readme"] = readme[:24000]
            fields["changelog"] = changelog[:12000]
            fields["icon"] = base64.b64encode(scan_icon(io.BytesIO(archive.read("icon.png")), from_package=True)).decode("ascii")
    payload = [entry for entry in entries if entry.filename not in stripped]
    if not any(not entry.is_dir() and entry.filename.casefold() not in DOCUMENT_NAMES for entry in payload):
        raise InvalidPackage("Include at least one mod file in the ZIP.")
    root_names = {name.casefold() for name in THUNDERSTORE_FILES}
    fields["rootConflicts"] = sorted({
        entry.filename.split("/")[0] for entry in payload
        if entry.filename.split("/")[0].casefold() in root_names
    })
    return fields, payload


def inspect_archive(archive, zip_format):
    entries = checked_members(archive)
    fields, _ = archive_details(archive, entries, zip_format, include_import=True)
    if zip_format == "mod" and THUNDERSTORE_FILES.issubset(entry.filename for entry in entries if not entry.is_dir()):
        try:
            candidate, _ = archive_details(archive, entries, "thunderstore", include_import=True)
        except (InvalidPackage, zipfile.BadZipFile, UnicodeError, json.JSONDecodeError,
                Image.DecompressionBombError, Image.DecompressionBombWarning, EOFError, NotImplementedError, zlib.error):
            return fields
        fields["thunderstoreCandidate"] = candidate
    return fields


def signatures_ready():
    configured = os.getenv("CLAM_DATABASE")
    if not configured:
        return False
    database = Path(configured)
    return any(file.is_file() and time.time() - file.stat().st_mtime < 7 * 86400
               for file in (database / "daily.cvd", database / "daily.cld"))


def clam_scan(folder):
    if not signatures_ready():
        raise RuntimeError("The scanner signature database is missing or stale.")
    command = [os.getenv("CLAMSCAN", "clamscan"), "--recursive", "--no-summary",
               "--alert-exceeds-max", "--max-filesize=512M", "--max-scansize=768M",
               "--max-files=6000", "--max-recursion=24"]
    database = os.getenv("CLAM_DATABASE")
    if database:
        command.append("--database=" + database)
    result = subprocess.run(command + [str(folder)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=120)
    if result.returncode == 1:
        raise InvalidPackage("ClamAV flagged a file or reached a scan limit. Contact moderation if you believe this is an error.")
    if result.returncode != 0:
        raise RuntimeError("ClamAV is unavailable or failed.")


def scan_zip(source, workspace, zip_format):
    unpacked = workspace / "entries"
    unpacked.mkdir()
    with zipfile.ZipFile(source) as archive:
        entries = checked_members(archive)
        fields, _ = archive_details(archive, entries, zip_format, include_import=zip_format == "legacy")
        notices = []
        binary_types = {".dll", ".exe", ".so", ".dylib", ".ps1", ".bat", ".cmd", ".sh", ".msi"}
        for index, entry in enumerate(entries):
            if entry.is_dir():
                continue
            suffix = PurePosixPath(entry.filename).suffix.lower()
            if suffix in binary_types and len(notices) < 20:
                notices.append("Executable content: " + entry.filename)
            safe_suffix = suffix if re.fullmatch(r"\.[a-z0-9]{1,12}", suffix) else ""
            out = unpacked / (str(index) + safe_suffix)
            count = 0
            with archive.open(entry) as member, out.open("wb") as writer:
                while chunk := member.read(MIB):
                    count += len(chunk)
                    if count > entry.file_size:
                        raise InvalidPackage("An archive entry exceeded its declared size.")
                    writer.write(chunk)
            if count != entry.file_size:
                raise InvalidPackage("An archive entry was truncated.")
    clam_scan(unpacked)
    return {**fields, "warnings": notices, "engine": "ClamAV"}


def scan_icon(source, from_package=False):
    try:
        with Image.open(source, formats=["PNG", "JPEG", "WEBP"]) as image:
            if not from_package and getattr(image, "n_frames", 1) != 1:
                raise InvalidPackage("Choose a static PNG, JPEG, or WebP icon.")
            resized = ImageOps.contain(ImageOps.exif_transpose(image).convert("RGBA"), (256, 256))
            resized.info.clear()
            canvas = Image.new("RGBA", (256, 256))
            canvas.paste(resized, ((256 - resized.width) // 2, (256 - resized.height) // 2))
            output = io.BytesIO()
            canvas.save(output, "PNG")
            return output.getvalue()
    except OSError as error:
        raise InvalidPackage("The icon could not be read. Use a valid PNG, JPEG, or WebP file.") from error


def write_package(source, target, zip_format, bundle):
    kind = bundle.get("format")
    if kind not in {"mod", "beastyard", "thunderstore"}:
        raise InvalidPackage("Unknown package format.")
    with zipfile.ZipFile(source) as original:
        fields, payload = archive_details(original, checked_members(original), zip_format)
        if kind == "thunderstore" and (fields["rootConflicts"] or not bundle.get("icon")):
            raise InvalidPackage("The archive does not meet the Thunderstore metadata requirements.")
        with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=3) as output:
            if kind != "mod":
                output.writestr("manifest.json", json.dumps(bundle["manifest"], ensure_ascii=False, indent=2) + "\n")
                output.writestr("README.md", bundle["readme"])
                if bundle.get("icon"):
                    output.writestr("icon.png", base64.b64decode(bundle["icon"], validate=True))
            prefix = "mod/" if kind == "beastyard" else ""
            for entry in payload:
                # Keep file paths, bytes and timestamps. The new entry drops ZIP-specific side data.
                info = zipfile.ZipInfo(prefix + entry.filename, entry.date_time)
                info.external_attr = entry.external_attr
                info.compress_type = zipfile.ZIP_DEFLATED
                if entry.is_dir():
                    output.writestr(info, b"")
                else:
                    with original.open(entry) as src, output.open(info, "w") as dst:
                        shutil.copyfileobj(src, dst, MIB)
                if output.fp.tell() > BUNDLE_LIMIT:
                    raise InvalidPackage("The packaged download exceeds its size limit.")


def scan_image(source):
    with Image.open(source, formats=["PNG", "JPEG", "WEBP"]) as image:
        if getattr(image, "n_frames", 1) != 1:
            raise InvalidPackage("Choose a static PNG, JPEG, or WebP image.")
        image.load()
        clean = ImageOps.exif_transpose(image).convert("RGB")
        clean.thumbnail((1920, 1440))
        clean.info.clear()
        out = io.BytesIO()
        clean.save(out, "WEBP", quality=85)
        return out.getvalue()


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(45)
        super().setup()

    def log_message(self, *_args):
        pass

    def send(self, status, content_type, body):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def reply(self, status, data):
        self.send(status, "application/json", json.dumps(data).encode())

    def do_GET(self):
        status = (200 if signatures_ready() else 503) if self.path == "/health" else 404
        self.reply(status, {"service": "beastyard-scanner"})

    def do_POST(self):
        mode = self.path.lstrip("/")
        limit = {"zip": ZIP_LIMIT, "inspect": ZIP_LIMIT, "package": ZIP_LIMIT,
                 "image": IMAGE_LIMIT, "icon": IMAGE_LIMIT}.get(mode)
        if not limit:
            return self.reply(404, {"error": "Unknown operation."})
        try:
            metadata_size = int(self.headers.get("X-Package-Metadata-Length", 0))
            length = int(self.headers.get("Content-Length", 0)) - metadata_size
        except ValueError:
            return self.reply(422, {"errors": ["Invalid file size."]})
        zip_format = self.headers.get("X-Zip-Format", "legacy")
        if (not 0 < length <= limit or not 0 <= metadata_size <= PACKAGE_METADATA_LIMIT
                or (mode == "package") != (metadata_size > 0)
                or zip_format not in {"legacy", "mod", "thunderstore"}):
            return self.reply(422, {"errors": ["Invalid file size."]})
        try:
            bundle = json.loads(self.rfile.read(metadata_size)) if metadata_size else None
            with tempfile.TemporaryDirectory(prefix="scan-") as name:
                work = Path(name)
                source = work / "input"
                checksum = hashlib.sha256()
                with source.open("wb") as target:
                    remaining = length
                    while remaining:
                        data = self.rfile.read(min(remaining, MIB))
                        if not data:
                            raise InvalidPackage("The file was incomplete.")
                        remaining -= len(data)
                        target.write(data)
                        checksum.update(data)
                if checksum.hexdigest() != self.headers.get("X-Content-SHA256"):
                    raise RuntimeError("Object digest did not match the upload record.")
                if mode == "image":
                    return self.send(200, "image/webp", scan_image(source))
                if mode == "icon":
                    return self.send(200, "image/png", scan_icon(source))
                if mode == "inspect":
                    with zipfile.ZipFile(source) as archive:
                        fields = inspect_archive(archive, zip_format)
                    return self.reply(200, fields)
                if mode == "package":
                    target = work / "package.zip"
                    write_package(source, target, zip_format, bundle)
                    size = target.stat().st_size
                    if size > BUNDLE_LIMIT:
                        raise InvalidPackage("The packaged download exceeds its size limit.")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Length", str(size))
                    self.end_headers()
                    with target.open("rb") as stream:
                        shutil.copyfileobj(stream, self.wfile, MIB)
                    return
                return self.reply(200, scan_zip(source, work, zip_format))
        except InvalidPackage as error:
            return self.reply(422, {"errors": [str(error)]})
        except (zipfile.BadZipFile, UnicodeError, json.JSONDecodeError, Image.DecompressionBombError,
                Image.DecompressionBombWarning, Image.UnidentifiedImageError, EOFError, NotImplementedError, zlib.error):
            return self.reply(422, {"errors": ["The archive, metadata, or image could not be read. Check the file format and integrity."]})
        except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
            print("Scanner unavailable:", type(error).__name__, flush=True)
            return self.reply(503, {"error": "The scanner did not complete."})


class UnixServer(socketserver.UnixStreamServer):
    def server_bind(self):
        super().server_bind()
        os.chmod(self.server_address, 0o660)


if __name__ == "__main__":
    socket_path = os.getenv("SCANNER_SOCKET")
    if socket_path:
        Path(socket_path).unlink(missing_ok=True)
        with UnixServer(socket_path, Handler) as server:
            server.serve_forever()
    else:
        with HTTPServer(("127.0.0.1", int(os.getenv("SCANNER_PORT", "8091"))), Handler) as server:
            server.serve_forever()
