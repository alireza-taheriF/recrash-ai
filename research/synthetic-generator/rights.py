"""Dataset rights registry validator and local-import manifest helper.

Enforces publication gate:
- Any asset or dataset marked `publication_allowed: true` must carry explicit
  license_id, rights_owner, license_source, pii_status, and verified_date.
- Datasets without redistribution clearance must be marked `publication_allowed: false`
  and `local_import_only: true`, and are supported via local-only import manifests
  (never committed to Git).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

from encoder import probe_video_metadata


ALLOWED_PUBLISHED_PII_STATUSES = {"none", "anonymized_verified"}
REQUIRED_PUBLICATION_FIELDS = (
    "id",
    "category",
    "license_id",
    "rights_owner",
    "license_source",
    "pii_status",
    "verified_date",
)


@dataclass(frozen=True)
class RightsAuditResult:
    passed: bool
    checked_count: int
    publishable_ids: list[str]
    local_import_only_ids: list[str]
    errors: list[str]

    def to_dict(self) -> dict:
        return {
            "passed": self.passed,
            "checked_count": self.checked_count,
            "publishable_ids": self.publishable_ids,
            "local_import_only_ids": self.local_import_only_ids,
            "errors": self.errors,
        }


def validate_rights_registry(registry_path: str | Path) -> RightsAuditResult:
    """Validate rights and privacy rules for every entry in registry.json."""
    data = json.loads(Path(registry_path).read_text(encoding="utf-8"))
    entries = data.get("entries", [])
    errors: list[str] = []
    publishable: list[str] = []
    local_only: list[str] = []

    if not entries:
        errors.append("Rights registry contains no entries.")

    seen_ids: set[str] = set()
    for idx, entry in enumerate(entries):
        eid = str(entry.get("id", f"<entry-{idx}>"))
        if eid in seen_ids:
            errors.append(f"Duplicate registry id: {eid}")
        seen_ids.add(eid)

        pub = entry.get("publication_allowed")
        if not isinstance(pub, bool):
            errors.append(f"{eid}: publication_allowed must be a boolean.")
            continue

        if pub:
            for field in REQUIRED_PUBLICATION_FIELDS:
                val = entry.get(field)
                if not isinstance(val, str) or not val.strip():
                    errors.append(f"{eid}: publishable entry missing required field '{field}'.")
            pii = entry.get("pii_status")
            if pii not in ALLOWED_PUBLISHED_PII_STATUSES:
                errors.append(
                    f"{eid}: publishable entry has unapproved pii_status '{pii}' "
                    f"(allowed: {sorted(ALLOWED_PUBLISHED_PII_STATUSES)})."
                )
            if entry.get("redistribution_restricted") is True:
                errors.append(f"{eid}: cannot set publication_allowed=true when redistribution_restricted=true.")
            publishable.append(eid)
        else:
            if entry.get("local_import_only") is not True:
                errors.append(f"{eid}: non-publishable entry must explicitly set local_import_only=true.")
            if not entry.get("restriction_reason"):
                errors.append(f"{eid}: non-publishable entry must document restriction_reason.")
            local_only.append(eid)

    return RightsAuditResult(
        passed=len(errors) == 0,
        checked_count=len(entries),
        publishable_ids=publishable,
        local_import_only_ids=local_only,
        errors=errors,
    )


def create_local_import_manifest(
    video_path: str | Path,
    *,
    source_dataset: str,
    license_note: str,
    pii_reviewed: bool = False,
    output_manifest_path: str | Path | None = None,
) -> dict:
    """Create a local-only import manifest for user-supplied footage without publishing it."""
    video = Path(video_path)
    if not video.is_file():
        raise FileNotFoundError(f"Local footage file not found: {video}")

    meta = probe_video_metadata(video)
    sha256 = hashlib.sha256(video.read_bytes()).hexdigest()

    manifest = {
        "schema_version": "1.0",
        "local_import_only": True,
        "publication_allowed": False,
        "do_not_commit_to_git": True,
        "imported_at_utc": datetime.now(timezone.utc).isoformat(),
        "source_dataset": source_dataset,
        "license_note": license_note,
        "pii_reviewed": bool(pii_reviewed),
        "media": {
            "filename": video.name,
            "sha256": sha256,
            "bytes": video.stat().st_size,
            "codec_name": meta["codec_name"],
            "width": meta["width"],
            "height": meta["height"],
            "frame_count": meta["frame_count"],
            "duration_s": round(meta["timestamps_s"][-1] - meta["timestamps_s"][0], 6)
            if len(meta["timestamps_s"]) >= 2
            else 0.0,
        },
        "truth_attached": False,
    }

    if output_manifest_path is not None:
        out = Path(output_manifest_path)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    return manifest
