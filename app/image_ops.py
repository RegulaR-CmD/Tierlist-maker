"""Image normalization and square cropping utilities using Pillow."""

from __future__ import annotations

import base64
import io
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

ITEM_MASTER_SIZE = 160
EDITOR_MAX_DIMENSION = 1400
SUPPORTED_IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif")


def center_crop_square_box(width: int, height: int) -> tuple[int, int, int, int]:
    """Compute a centered square crop box whose side equals min(width, height)."""
    if width <= 0 or height <= 0:
        raise ValueError("Image dimensions must be positive")
    side = min(width, height)
    left = (width - side) // 2
    top = (height - side) // 2
    return (left, top, left + side, top + side)


def _image_to_png_data_url(image: Image.Image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG", optimize=True)
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def _open_rgba(raw_bytes: bytes) -> Image.Image:
    with Image.open(io.BytesIO(raw_bytes)) as img:
        transposed = ImageOps.exif_transpose(img)
        return transposed.convert("RGBA")


def process_quick_add_bytes(raw_bytes: bytes, target_size: int = ITEM_MASTER_SIZE) -> str:
    """Center-crop non-square images to a square and resize to uniform target_size."""
    img = _open_rgba(raw_bytes)
    width, height = img.size
    if width != height:
        img = img.crop(center_crop_square_box(width, height))
    if img.size != (target_size, target_size):
        img = img.resize((target_size, target_size), Image.Resampling.LANCZOS)
    return _image_to_png_data_url(img)


def process_quick_add_file(file_path: str | Path, target_size: int = ITEM_MASTER_SIZE) -> str:
    """Read an image file and process it for quick-add."""
    raw_bytes = Path(file_path).read_bytes()
    return process_quick_add_bytes(raw_bytes, target_size=target_size)


def load_image_for_editor(raw_bytes: bytes) -> dict[str, Any]:
    """Load an image for the manual item editor, bounding very large images for responsiveness."""
    img = _open_rgba(raw_bytes)
    width, height = img.size
    max_side = max(width, height)
    if max_side > EDITOR_MAX_DIMENSION:
        scale = EDITOR_MAX_DIMENSION / max_side
        new_w = max(1, round(width * scale))
        new_h = max(1, round(height * scale))
        img = img.resize((new_w, new_h), Image.Resampling.LANCZOS)
        width, height = img.size
    return {
        "dataUrl": _image_to_png_data_url(img),
        "width": width,
        "height": height,
    }


def load_image_file_for_editor(file_path: str | Path) -> dict[str, Any]:
    """Read an image file and prepare it for the manual item editor."""
    raw_bytes = Path(file_path).read_bytes()
    return load_image_for_editor(raw_bytes)


def decode_data_url(data_url: str) -> bytes:
    """Decode a base64 data URL into raw bytes."""
    if "," not in data_url:
        raise ValueError("Invalid data URL")
    _, b64_part = data_url.split(",", 1)
    return base64.b64decode(b64_part)


def normalize_item_data_url(data_url: str, target_size: int = ITEM_MASTER_SIZE) -> str:
    """Ensure any item PNG data URL is exact square RGBA at target_size."""
    raw_bytes = decode_data_url(data_url)
    img = _open_rgba(raw_bytes)
    width, height = img.size
    if width != height:
        img = img.crop(center_crop_square_box(width, height))
    if img.size != (target_size, target_size):
        img = img.resize((target_size, target_size), Image.Resampling.LANCZOS)
    return _image_to_png_data_url(img)
