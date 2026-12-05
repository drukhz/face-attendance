"""
Downloads the face-api.js library and its pre-trained model files so the
app works fully offline.  Run once:   python download_models.py
"""
import os
import urllib.request

BASE = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15"
HERE = os.path.dirname(os.path.abspath(__file__))

FILES = {
    # library (browser bundle, exposes a global `faceapi` object)
    "/dist/face-api.js": "static/vendor/face-api.js",
    # 1) fast face detector
    "/model/tiny_face_detector_model-weights_manifest.json": "static/models/tiny_face_detector_model-weights_manifest.json",
    "/model/tiny_face_detector_model.bin": "static/models/tiny_face_detector_model.bin",
    # 2) 68 facial landmarks (needed to align the face before recognition)
    "/model/face_landmark_68_model-weights_manifest.json": "static/models/face_landmark_68_model-weights_manifest.json",
    "/model/face_landmark_68_model.bin": "static/models/face_landmark_68_model.bin",
    # 3) recognition network -> 128-number face descriptor
    "/model/face_recognition_model-weights_manifest.json": "static/models/face_recognition_model-weights_manifest.json",
    "/model/face_recognition_model.bin": "static/models/face_recognition_model.bin",
}


def main():
    for remote, local in FILES.items():
        dest = os.path.join(HERE, local)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        if os.path.exists(dest) and os.path.getsize(dest) > 0:
            print(f"  already present  {local}")
            continue
        print(f"  downloading      {local} ...", end="", flush=True)
        urllib.request.urlretrieve(BASE + remote, dest)
        print(f" {os.path.getsize(dest) // 1024} KB")
    print("\nAll face-api files are ready.")


if __name__ == "__main__":
    main()
