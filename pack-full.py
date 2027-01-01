"""Build the Full variant from the pinned Google models. See README.md."""
from copy import copy
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZIP_STORED

root = Path(__file__).resolve().parent
component = "pose_landmarks_detector.tflite"


def verified(path, digest):
    data = (root / path).read_bytes()
    if sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected model version: {path}")
    return ZipFile(BytesIO(data))


with verified("holistic_landmarker.task",
              "e2dab61191e2dcd0a15f943d8e3ed1dce13c82dfa597b9dd39f562975a50c3f8") as lite, \
     verified(".npm-cache/pose_landmarker_full.task",
              "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1") as pose:
    # The two bundles have the same BlazePose detector with different
    # metadata. Keep all of Holistic's original files except the landmark net.
    landmark = pose.read(component)
    if b"blazepose_ghum_39kp_full_" not in landmark:
        raise ValueError("Missing Full landmark model")
    output = BytesIO()
    output.write(bytes(4))
    with ZipFile(output, "w", compression=ZIP_STORED) as bundle:
        for name in lite.namelist():
            # MediaPipe memory-maps the uncompressed, 4-byte aligned payloads.
            data = landmark if name == component else lite.read(name)
            header = 30 + len(name.encode())
            info = copy(lite.getinfo(name))
            pad = -(output.tell() + header) % 4
            # The extra field has a two-byte ID and a two-byte size.
            info.extra = b"CM" + pad.to_bytes(2, "little") + bytes(pad) if pad else b""
            bundle.writestr(info, data)
    with ZipFile(output) as test:
        for entry in test.infolist():
            offset = entry.header_offset + 30 + len(entry.filename) + len(entry.extra)
            if entry.compress_type != ZIP_STORED or offset % 4:
                raise ValueError(f"Invalid layout: {entry.filename}")
        if test.testzip():
            raise ValueError("Bundle failed CRC check")
    path = root / "holistic_landmarker_full.task"
    path.write_bytes(output.getvalue())
    print(path.name, path.stat().st_size, sha256(output.getvalue()).hexdigest())
