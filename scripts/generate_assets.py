from __future__ import annotations

import shutil
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BUILD_DIR = ROOT / "build"
PROTON_VENDOR_DIR = ROOT / "vendor" / "proton-icons"
GMAIL_VENDOR_DIR = ROOT / "vendor" / "gmail-icons"
NOTIFICATION_SOUND = ROOT / "sound.mp3"


def copy_required_asset(source_dir: Path, name: str) -> None:
    source = source_dir / name
    if not source.exists():
        raise FileNotFoundError(f"Missing required icon asset: {source}")
    shutil.copy2(source, BUILD_DIR / name)


def main() -> None:
    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    copy_required_asset(PROTON_VENDOR_DIR, "icon.ico")
    copy_required_asset(PROTON_VENDOR_DIR, "icon.png")
    copy_required_asset(PROTON_VENDOR_DIR, "icon.svg")
    copy_required_asset(GMAIL_VENDOR_DIR, "gmail-notification.png")
    if not NOTIFICATION_SOUND.exists():
        raise FileNotFoundError(f"Missing required notification sound: {NOTIFICATION_SOUND}")
    shutil.copy2(NOTIFICATION_SOUND, BUILD_DIR / "sound.mp3")


if __name__ == "__main__":
    main()
