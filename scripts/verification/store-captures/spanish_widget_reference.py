#!/usr/bin/env python3
"""Prepare two native widget headers from the original es-ES iPad diagnostic."""
import base64
import hashlib
import io
from pathlib import Path
import sys

from PIL import Image


ORIGINAL_SHA256 = "64e12de003425580aaf19cb1b8a72675dc954bbdcbefbc11cf7df319837be356"


def main(path: Path) -> None:
    original = path.read_bytes()
    if hashlib.sha256(original).hexdigest() != ORIGINAL_SHA256:
        raise SystemExit("Spanish WidgetKit diagnostic does not match the retained original")
    with Image.open(io.BytesIO(original)) as image:
        if image.size != (2064, 2752):
            raise SystemExit("Unexpected Spanish iPad viewport")
        crop = Image.new("RGB", (318, 276))
        for index, y in enumerate((136, 520)):
            crop.paste(image.crop((300, y, 618, y + 138)), (0, index * 138))
        png = io.BytesIO()
        crop.save(png, "PNG", optimize=True)
    print(base64.b64encode(png.getvalue()).decode("ascii"))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
