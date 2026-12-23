#!/usr/bin/env python3
"""Convert private PDF sources to public PNGs.

PDFs live in pdfs/<project>/... (gitignored, blocked by the dev server) and
never get published. Each page becomes a PNG in images/<project>/...:

    pdfs/<project>/<name>.pdf (1 page)    -> images/<project>/<name>.png
    pdfs/<project>/<name>.pdf (N pages)   -> images/<project>/<name>-1.png ... <name>-N.png

The PNG overwrites an existing file with the same path, so gallery entries
pointing to it update automatically. Pages that no longer exist in the PDF are
removed (using the private pdfs/.pdf-state.json ledger), along with their WebP
variants and manifest entries. After conversion the matching WebP variants are
refreshed (pass --no-optimize to skip).

Usage:
    npm run pdf
    npm run pdf -- pdfs/gravetats/emplacament.pdf
    npm run pdf -- --dpi 150 --no-optimize
    python scripts/pdf-to-png.py --json pdfs/gravetats/emplacament.pdf
"""

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

try:
    import pymupdf
except ImportError:
    try:
        import fitz as pymupdf
    except ImportError:
        print("PyMuPDF is required: pip install pymupdf", file=sys.stderr)
        sys.exit(1)

ROOT = Path(__file__).resolve().parent.parent
PDF_DIR = (ROOT / "pdfs").resolve()
IMAGES_DIR = (ROOT / "images").resolve()
MANIFEST_PATH = ROOT / "images-manifest.json"
STATE_PATH = PDF_DIR / ".pdf-state.json"
OPTIMIZE_SCRIPT = ROOT / "scripts" / "optimize-images.mjs"
CROP_SCRIPT = ROOT / "scripts" / "crop-image.mjs"


def load_json(path, fallback):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return fallback


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def build_project_map():
    """Map lowercase project ids/folders to the canonical id (e.g. zig-zam -> ZIG-ZAM)."""
    mapping = {}
    for project in load_json(ROOT / "projects.json", []):
        if isinstance(project, dict) and project.get("id"):
            mapping[project["id"].lower()] = project["id"]
    try:
        for entry in IMAGES_DIR.iterdir():
            if entry.is_dir():
                mapping.setdefault(entry.name.lower(), entry.name)
    except FileNotFoundError:
        pass
    mapping.setdefault("misc", "misc")
    return mapping


def canonical_project(name, mapping):
    return mapping.get(str(name).lower(), name)


def canonical_output(rel_out, mapping):
    parts = rel_out.split("/")
    if len(parts) >= 3 and parts[0] == "images":
        parts[1] = canonical_project(parts[1], mapping)
    return "/".join(parts)


def canonicalize_state(state, mapping):
    out = {}
    for key, entry in (state or {}).items():
        parts = key.split("/")
        if len(parts) >= 2:
            parts[0] = canonical_project(parts[0], mapping)
        new_key = "/".join(parts)
        outputs = [canonical_output(o, mapping) for o in (entry or {}).get("outputs", [])]
        out[new_key] = {"signature": (entry or {}).get("signature", ""), "outputs": outputs}
    return out


def canonicalize_manifest(manifest, mapping):
    out = {}
    for key, entry in (manifest or {}).items():
        new_key = canonical_output(key, mapping)
        if not isinstance(entry, dict):
            out[new_key] = entry
            continue
        variants = []
        for v in entry.get("variants", []):
            nv = dict(v)
            if isinstance(nv.get("src"), str):
                nv["src"] = canonical_output(nv["src"], mapping)
            variants.append(nv)
        out[new_key] = {**entry, "variants": variants}
    return out


def remove_outputs(removed, state, current_key):
    used_elsewhere = set()
    for key, entry in state.items():
        if key == current_key:
            continue
        for out in (entry or {}).get("outputs", []):
            used_elsewhere.add(out)

    manifest = load_json(MANIFEST_PATH, {})
    manifest_changed = False
    actually_removed = []

    for rel_out in removed:
        if rel_out in used_elsewhere:
            continue
        png = ROOT / rel_out
        try:
            png.unlink()
        except FileNotFoundError:
            pass
        for variant in png.parent.glob(f"{png.stem}@*w.webp"):
            try:
                variant.unlink()
            except OSError:
                pass
        if rel_out in manifest:
            del manifest[rel_out]
            manifest_changed = True
        actually_removed.append(rel_out)

    if manifest_changed:
        write_json(MANIFEST_PATH, manifest)
    return actually_removed


def normalize_manifest(mapping):
    manifest = load_json(MANIFEST_PATH, {})
    canonical = canonicalize_manifest(manifest, mapping)
    if canonical != manifest:
        write_json(MANIFEST_PATH, canonical)


def pdf_key(pdf, mapping):
    rel = pdf.relative_to(PDF_DIR)
    parts = rel.parts
    if not parts:
        return rel.as_posix()
    return "/".join([canonical_project(parts[0], mapping), *parts[1:]])


def run_crop_helper(mode, paths):
    if not CROP_SCRIPT.exists() or not paths:
        return
    try:
        subprocess.run(
            ["node", str(CROP_SCRIPT), mode, *paths],
            cwd=str(ROOT),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            check=False,
        )
    except OSError:
        pass


def prune_missing(state, mapping):
    existing = set()
    if PDF_DIR.exists():
        for pdf in PDF_DIR.rglob("*.pdf"):
            existing.add(pdf_key(pdf, mapping))

    removed_all = []
    for key in list(state.keys()):
        if key in existing:
            continue
        entry = state.pop(key)
        old_outputs = (entry or {}).get("outputs", [])
        removed = remove_outputs(old_outputs, state, key)
        removed_all.extend(removed)
    return state, removed_all


def collect_pdfs(raw_paths):
    if raw_paths:
        found = []
        for raw in raw_paths:
            p = Path(raw)
            if not p.is_absolute():
                p = ROOT / p
            p = p.resolve()
            if p.is_dir():
                found.extend(sorted(p.rglob("*.pdf")))
            elif p.is_file() and p.suffix.lower() == ".pdf":
                found.append(p)
            else:
                print(f"WARNING: not a PDF: {raw}", file=sys.stderr)
        return found
    if not PDF_DIR.exists():
        return []
    return sorted(PDF_DIR.rglob("*.pdf"))


def main():
    parser = argparse.ArgumentParser(description="Convert private PDFs to public PNGs.")
    parser.add_argument("pdfs", nargs="*", help="PDF files/folders (default: all in pdfs/)")
    parser.add_argument("--dpi", type=int, default=200, help="Render resolution (default 200)")
    parser.add_argument("--no-optimize", action="store_true", help="Only write PNGs, skip WebP variants")
    parser.add_argument("--json", action="store_true", help="Print a machine-readable result")
    parser.add_argument("--prune-missing", action="store_true", help="Delete PNGs linked to PDFs that no longer exist")
    args = parser.parse_args()

    def log(*parts):
        if not args.json:
            print(*parts)

    project_map = build_project_map()
    result = {"ok": True, "outputs": [], "removed": [], "errors": []}

    if args.prune_missing:
        normalize_manifest(project_map)
        state = canonicalize_state(load_json(STATE_PATH, {}), project_map)
        pruned_state, removed = prune_missing(state, project_map)
        if removed or STATE_PATH.exists():
            write_json(STATE_PATH, pruned_state)
        result["removed"] = removed
        if removed:
            run_crop_helper("--remove", removed)
        log(f"Removed {len(removed)} PNG(s) whose source PDF disappeared.")
        if removed:
            log("  " + "\n  ".join(removed))
        if args.json:
            print(json.dumps(result, ensure_ascii=False))
        return 0

    pdfs = collect_pdfs(args.pdfs)

    if not pdfs:
        log("No PDFs found.")
        log("Put them in: pdfs/<project>/<name>.pdf")
        log("Example:   pdfs/gravetats/emplacament.pdf -> images/gravetats/emplacament.png")
        if args.json:
            print(json.dumps(result, ensure_ascii=False))
        return 0

    normalize_manifest(project_map)
    state = canonicalize_state(load_json(STATE_PATH, {}), project_map)
    all_outputs = []
    all_removed = []

    for pdf in pdfs:
        try:
            rel = pdf.relative_to(PDF_DIR)
        except ValueError:
            msg = f"SKIP (outside pdfs/): {pdf}"
            log(msg)
            result["errors"].append(msg)
            continue

        parts = rel.parts
        if len(parts) < 2:
            msg = f"SKIP (needs a project folder): pdfs/{rel.as_posix()}"
            log(msg)
            result["errors"].append(msg)
            continue

        project = canonical_project(parts[0], project_map)
        subdir = Path(*parts[1:-1]) if len(parts) > 2 else Path()
        stem = pdf.stem
        out_dir = IMAGES_DIR / project / subdir
        out_dir.mkdir(parents=True, exist_ok=True)
        try:
            st = pdf.stat()
            signature = f"{st.st_mtime_ns}:{st.st_size}"
        except OSError:
            signature = ""

        try:
            doc = pymupdf.open(str(pdf))
        except Exception as exc:
            msg = f"ERROR opening {rel.as_posix()}: {exc}"
            log(msg)
            result["errors"].append(msg)
            continue

        try:
            page_count = doc.page_count
            if page_count == 0:
                msg = f"SKIP (0 pages): {rel.as_posix()}"
                log(msg)
                result["errors"].append(msg)
                continue

            new_outputs = []
            for index in range(page_count):
                page = doc.load_page(index)
                pix = page.get_pixmap(dpi=args.dpi, alpha=False, colorspace=pymupdf.csRGB)
                if page_count == 1:
                    out = out_dir / f"{stem}.png"
                else:
                    out = out_dir / f"{stem}-{index + 1}.png"
                # PyMuPDF refuses to overwrite an existing file; write to a
                # unique temp name in the same folder and atomically replace.
                tmp = out.with_name(f".{out.name}.{os.getpid()}.tmp.png")
                try:
                    if tmp.exists():
                        tmp.unlink()
                    pix.save(str(tmp))
                    tmp.replace(out)
                finally:
                    if tmp.exists():
                        try:
                            tmp.unlink()
                        except OSError:
                            pass
                rel_out = out.relative_to(ROOT).as_posix()
                new_outputs.append(rel_out)
                log(f"  {rel.as_posix()} -> {rel_out}")

            key = pdf_key(pdf, project_map)
            old_outputs = (state.get(key) or {}).get("outputs", [])
            removed = [o for o in old_outputs if o not in new_outputs]
            state[key] = {"signature": signature, "outputs": new_outputs}
            if removed:
                all_removed.extend(remove_outputs(removed, state, key))

            all_outputs.extend(new_outputs)
        except Exception as exc:
            msg = f"ERROR converting {rel.as_posix()}: {exc}"
            log(msg)
            result["errors"].append(msg)
        finally:
            doc.close()

    if all_outputs:
        write_json(STATE_PATH, state)
    elif all_removed:
        write_json(STATE_PATH, state)

    log(f"\nConverted {len(all_outputs)} page(s) to PNG.")
    if all_removed:
        log(f"Removed {len(all_removed)} stale PNG(s): {', '.join(all_removed)}")

    if all_removed:
        run_crop_helper("--remove", all_removed)

    if all_outputs and not args.no_optimize:
        log("Refreshing WebP variants + manifest...")
        proc = subprocess.run(
            ["node", str(OPTIMIZE_SCRIPT), *all_outputs],
            cwd=str(ROOT),
            check=False,
        )
        if proc.returncode != 0:
            msg = "optimize-images failed; PNGs are saved but variants may be stale."
            print("WARNING: " + msg, file=sys.stderr)
            result["errors"].append(msg)

    # If any updated source has a non-destructive crop, regenerate its derivative.
    if all_outputs:
        run_crop_helper("--regenerate", all_outputs)

    result["ok"] = len(result["errors"]) == 0
    result["outputs"] = all_outputs
    result["removed"] = all_removed

    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
