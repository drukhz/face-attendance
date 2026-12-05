# FaceAttend – Face Recognition Attendance System

A college project: register people with 5 face photos, then mark **login** and **logout**
just by looking at the camera. A dashboard shows who is logged in, who has logged out,
how long each person stayed, and lets you browse any date.

| Page | URL | What it does |
|------|-----|--------------|
| Register  | `/register`  | Enter details and capture 5 face angles (front, left, right, up, down). Auto-captures when the face is steady. |
| Login     | `/login`     | Scans the camera continuously, recognises the face and records the login time. |
| Logout    | `/logout`    | Same scan, but records the logout time and total time. Shows **"You have to login first."** if the person never logged in today. |
| Dashboard | `/dashboard` | Counts for logged in, logged out and absent people, time logged in per person (live), a date picker, search, CSV export and a list of registered users. |

## Tech stack

- **Backend:** Python + Flask, SQLite (`attendance.db`, created automatically)
- **Face detection and recognition:** [face-api.js](https://github.com/vladmandic/face-api), running in the browser.
  It uses TinyFaceDetector, 68-point landmarks and a 128-number face descriptor.
  Recognition runs on the device's GPU (WebGL), so it is fast and the server does no image processing.
- **Storage:** photos are saved in `static/faces/<user_id>/<angle>.jpg`; face descriptors and attendance are saved in SQLite.
- **UI:** Bootstrap 5, Bootstrap Icons, Chart.js. Pages are responsive and work on phones.

## Setup (once)

```powershell
cd face-attendance
python -m venv venv
.\venv\Scripts\activate
pip install -r requirements.txt
python download_models.py      # downloads face-api.js + model files into static/ (skips files already present)
```

## Run

**Easiest:** double-click **`start.bat`**. It starts the server and opens the dashboard in your browser.
Keep its black window open while you use the app, and close the window to stop it.

Or from a terminal:

```powershell
.\venv\Scripts\activate
python app.py            # serves http AND https on port 5000 (see server.py)
```

- **Laptop:** open `http://localhost:5000/dashboard` (`https://localhost:5000` works too).
- **Phone:** connect to the same Wi-Fi and open the `https://<laptop-IP>:5000` address printed in the terminal.
  The browser warns about the certificate because it is self-signed: tap **Advanced → Proceed**, then **Allow** the camera.
  If the phone can't connect, allow Python through Windows Firewall (private networks).

> Browsers only allow the camera on `https://` or on `localhost`. This is why phones need the HTTPS mode.

## Attendance rules

- One attendance record per person per day.
- **Login:** the first recognition of the day records the login time. Scanning again shows "Already logged in".
- **Logout:** records the logout time and duration. Without a login today, nothing is recorded and the page warns
  **"You have to login first."** Logging out a second time shows "already logged out".
- The same face must be recognised in 3 frames in a row before anything is recorded. This prevents false marks.

## Tuning

Edit `CONFIG` at the top of `static/js/camera.js`:

| Setting | Default | Meaning |
|---------|---------|---------|
| `MATCH_THRESHOLD`   | 0.5 | Lower = stricter matching (fewer wrong matches, more "Unknown") |
| `CONFIRM_FRAMES`    | 3   | Frames in a row before attendance is marked |
| `COOLDOWN_MS`       | 5000 | How long the same person is ignored after a result |
| `DETECT_INPUT_SIZE` | 320 | 224 = fastest, 416 = most accurate |

## Project structure

```
app.py               Flask routes + attendance API
database.py          SQLite schema / connection
download_models.py   fetches face-api.js and model weights
templates/           register, scan (login + logout), dashboard, shared layout
static/js/           camera.js (camera + models), register.js, scan.js, dashboard.js, common.js
static/css/style.css
static/models/       face-api model weights
static/faces/        saved user photos (created at runtime)
attendance.db        SQLite database (created at runtime)
```

## Reset all data

Stop the server, then delete `attendance.db` and the `static/faces` folder.
