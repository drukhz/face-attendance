"""
Face Recognition Attendance Management System - Flask backend.

Face detection / recognition runs in the browser (face-api.js).
This server only:
  * serves the 4 pages (Register, Login, Logout, Dashboard)
  * stores users, face images, face descriptors and attendance in SQLite
  * decides the login / logout rules

Run:   python app.py          -> https://localhost:5000  (HTTPS, works on phones too)
       python app.py --http   -> http://localhost:5000   (plain HTTP, laptop only)
"""
import base64
import csv
import io
import json
import os
import shutil
import socket
import sqlite3
import sys
from contextlib import closing
from datetime import date, datetime

from flask import Flask, Response, jsonify, redirect, render_template, request, url_for

from database import get_conn, init_db

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
FACES_DIR = os.path.join(BASE_DIR, "static", "faces")
ANGLES = ["front", "left", "right", "up", "down"]
TS_FMT = "%Y-%m-%d %H:%M:%S"

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 32 * 1024 * 1024  # 5 photos as base64 fit easily


# --------------------------------------------------------------------------- helpers
def now_str():
    return datetime.now().strftime(TS_FMT)


def today_str():
    return date.today().isoformat()


def pretty_time(ts):
    """'2026-12-04 09:12:30' -> '09:12 AM'"""
    return datetime.strptime(ts, TS_FMT).strftime("%I:%M %p")


def pretty_duration(minutes):
    minutes = minutes or 0
    if minutes < 1:
        return f"{int(round(minutes * 60))}s"
    h, m = divmod(int(minutes), 60)
    return f"{h}h {m}m"


def db():
    """Connection that commits and closes automatically:  with closing(db()) as c, c: ..."""
    return get_conn()


def user_photo(conn, user_id):
    """URL of the user's front photo (falls back to any photo)."""
    row = conn.execute(
        "SELECT image_path FROM face_images WHERE user_id=? "
        "ORDER BY CASE angle_label WHEN 'front' THEN 0 ELSE 1 END, id LIMIT 1",
        (user_id,),
    ).fetchone()
    return url_for("static", filename=row["image_path"]) if row else None


def user_public(conn, user):
    return {
        "id": user["id"],
        "full_name": user["full_name"],
        "roll_id": user["roll_or_employee_id"],
        "department": user["department"],
        "photo": user_photo(conn, user["id"]),
    }


def error(message, code=400):
    return jsonify({"ok": False, "message": message}), code


# --------------------------------------------------------------------------- pages
@app.route("/")
def index():
    return redirect(url_for("dashboard"))


@app.route("/register")
def register():
    return render_template("register.html", active="register")


@app.route("/login")
def login():
    return render_template("scan.html", active="login", mode="login")


@app.route("/logout")
def logout():
    return render_template("scan.html", active="logout", mode="logout")


@app.route("/dashboard")
def dashboard():
    return render_template("dashboard.html", active="dashboard")


# --------------------------------------------------------------------------- API: registration
@app.post("/api/register")
def api_register():
    data = request.get_json(silent=True) or {}
    full_name = (data.get("full_name") or "").strip()
    roll_id = (data.get("roll_id") or "").strip()
    department = (data.get("department") or "").strip()
    email = (data.get("email") or "").strip()
    phone = (data.get("phone") or "").strip()
    images = data.get("images") or []

    if not full_name or not roll_id:
        return error("Full name and Roll / Employee ID are required.")
    if len(images) < len(ANGLES):
        return error(f"Please capture all {len(ANGLES)} photos.")
    for img in images:
        if img.get("angle") not in ANGLES or not img.get("data"):
            return error("Invalid image data.")
        if len(img.get("descriptor") or []) != 128:
            return error(f"No face data for the '{img.get('angle')}' photo. Please retake it.")

    created = now_str()
    with closing(db()) as conn, conn:
        try:
            cur = conn.execute(
                "INSERT INTO users (full_name, roll_or_employee_id, department, email, phone, created_at) "
                "VALUES (?,?,?,?,?,?)",
                (full_name, roll_id, department, email, phone, created),
            )
        except sqlite3.IntegrityError:
            return error(f"ID '{roll_id}' is already registered.", 409)
        user_id = cur.lastrowid

        user_dir = os.path.join(FACES_DIR, str(user_id))
        os.makedirs(user_dir, exist_ok=True)
        for img in images:
            # data URL looks like 'data:image/jpeg;base64,/9j/4AAQ...'
            raw = base64.b64decode(img["data"].split(",", 1)[-1])
            filename = f"{img['angle']}.jpg"
            with open(os.path.join(user_dir, filename), "wb") as f:
                f.write(raw)
            conn.execute(
                "INSERT INTO face_images (user_id, image_path, angle_label, created_at) VALUES (?,?,?,?)",
                (user_id, f"faces/{user_id}/{filename}", img["angle"], created),
            )
            conn.execute(
                "INSERT INTO face_descriptors (user_id, descriptor, created_at) VALUES (?,?,?)",
                (user_id, json.dumps([round(float(v), 6) for v in img["descriptor"]]), created),
            )
        user = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
        return jsonify({"ok": True, "message": f"{full_name} registered successfully!",
                        "user": user_public(conn, user)})


@app.get("/api/descriptors")
def api_descriptors():
    """All registered users with their face descriptors (used to build the matcher in the browser)."""
    with closing(db()) as conn:
        users = conn.execute("SELECT * FROM users ORDER BY id").fetchall()
        out = []
        for u in users:
            item = user_public(conn, u)
            item["descriptors"] = [
                json.loads(r["descriptor"])
                for r in conn.execute("SELECT descriptor FROM face_descriptors WHERE user_id=?", (u["id"],))
            ]
            out.append(item)
    return jsonify({"ok": True, "users": out})


# --------------------------------------------------------------------------- API: attendance
def _load_user(conn, user_id):
    return conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()


@app.post("/api/attendance/login")
def api_login():
    user_id = (request.get_json(silent=True) or {}).get("user_id")
    with closing(db()) as conn, conn:
        user = _load_user(conn, user_id)
        if not user:
            return error("User not found (maybe deleted).", 404)
        info = user_public(conn, user)
        today = today_str()
        rec = conn.execute("SELECT * FROM attendance WHERE user_id=? AND date=?", (user_id, today)).fetchone()

        if rec is None:
            ts = now_str()
            conn.execute("INSERT INTO attendance (user_id, date, login_time) VALUES (?,?,?)", (user_id, today, ts))
            return jsonify({"ok": True, "status": "logged_in", "level": "success", "user": info,
                            "title": f"Welcome, {user['full_name']}!",
                            "message": f"Logged in at {pretty_time(ts)}", "time": ts})
        if rec["logout_time"] is None:
            return jsonify({"ok": True, "status": "already_logged_in", "level": "info", "user": info,
                            "title": f"Hi {user['full_name']}",
                            "message": f"Already logged in at {pretty_time(rec['login_time'])}",
                            "time": rec["login_time"]})
        return jsonify({"ok": True, "status": "completed", "level": "info", "user": info,
                        "title": f"Hi {user['full_name']}",
                        "message": "You have already completed attendance for today.",
                        "time": rec["logout_time"]})


@app.post("/api/attendance/logout")
def api_logout():
    user_id = (request.get_json(silent=True) or {}).get("user_id")
    with closing(db()) as conn, conn:
        user = _load_user(conn, user_id)
        if not user:
            return error("User not found (maybe deleted).", 404)
        info = user_public(conn, user)
        rec = conn.execute("SELECT * FROM attendance WHERE user_id=? AND date=?",
                           (user_id, today_str())).fetchone()

        if rec is None:
            # Never logged in today -> do NOT record anything
            return jsonify({"ok": True, "status": "not_logged_in", "level": "warning", "user": info,
                            "title": user["full_name"], "message": "You have to login first."})
        if rec["logout_time"] is not None:
            return jsonify({"ok": True, "status": "already_logged_out", "level": "info", "user": info,
                            "title": user["full_name"],
                            "message": f"You have already logged out today at {pretty_time(rec['logout_time'])}.",
                            "time": rec["logout_time"]})

        ts = now_str()
        minutes = (datetime.strptime(ts, TS_FMT) - datetime.strptime(rec["login_time"], TS_FMT)).total_seconds() / 60
        conn.execute("UPDATE attendance SET logout_time=?, duration_minutes=? WHERE id=?",
                     (ts, round(minutes, 2), rec["id"]))
        return jsonify({"ok": True, "status": "logged_out", "level": "success", "user": info,
                        "title": f"Goodbye, {user['full_name']}!",
                        "message": f"Logged out at {pretty_time(ts)} — total {pretty_duration(minutes)}",
                        "time": ts})


@app.get("/api/recent")
def api_recent():
    """Today's latest logins (mode=login) or logouts (mode=logout) for the side panel."""
    mode = request.args.get("mode", "login")
    col = "logout_time" if mode == "logout" else "login_time"
    with closing(db()) as conn:
        rows = conn.execute(
            f"SELECT a.*, u.full_name, u.roll_or_employee_id FROM attendance a JOIN users u ON u.id=a.user_id "
            f"WHERE a.date=? AND a.{col} IS NOT NULL ORDER BY a.{col} DESC LIMIT 8",
            (today_str(),),
        ).fetchall()
        items = [{"user_id": r["user_id"], "full_name": r["full_name"], "roll_id": r["roll_or_employee_id"],
                  "photo": user_photo(conn, r["user_id"]), "time": r[col],
                  "duration_minutes": r["duration_minutes"]} for r in rows]
    return jsonify({"ok": True, "items": items})


# --------------------------------------------------------------------------- API: dashboard
def _dashboard_rows(conn, day):
    """One row per user registered on/before `day`, with that day's attendance (or Absent)."""
    users = conn.execute(
        "SELECT * FROM users WHERE substr(created_at,1,10) <= ? ORDER BY full_name COLLATE NOCASE", (day,)
    ).fetchall()
    att = {r["user_id"]: r for r in conn.execute("SELECT * FROM attendance WHERE date=?", (day,))}
    rows = []
    for u in users:
        a = att.get(u["id"])
        if a is None:
            status = "absent"
        elif a["logout_time"] is None:
            status = "logged_in"
        else:
            status = "logged_out"
        rows.append({
            **user_public(conn, u),
            "login_time": a["login_time"] if a else None,
            "logout_time": a["logout_time"] if a else None,
            "duration_minutes": a["duration_minutes"] if a else None,
            "status": status,
        })
    return rows


@app.get("/api/dashboard")
def api_dashboard():
    day = request.args.get("date") or today_str()
    with closing(db()) as conn:
        rows = _dashboard_rows(conn, day)
        users = []
        for u in conn.execute("SELECT * FROM users ORDER BY created_at DESC"):
            item = user_public(conn, u)
            item.update(email=u["email"], phone=u["phone"], created_at=u["created_at"],
                        image_count=conn.execute("SELECT COUNT(*) FROM face_images WHERE user_id=?",
                                                 (u["id"],)).fetchone()[0])
            users.append(item)
    summary = {
        "total_users": len(rows),
        "logged_in": sum(r["status"] == "logged_in" for r in rows),
        "logged_out": sum(r["status"] == "logged_out" for r in rows),
        "absent": sum(r["status"] == "absent" for r in rows),
    }
    summary["present"] = summary["logged_in"] + summary["logged_out"]
    return jsonify({"ok": True, "date": day, "is_today": day == today_str(), "server_time": now_str(),
                    "summary": summary, "records": rows, "users": users})


@app.get("/api/trend")
def api_trend():
    """Present / absent counts and average hours for the `days` days ending at `date`."""
    end = datetime.strptime(request.args.get("date") or today_str(), "%Y-%m-%d").date()
    days = min(max(int(request.args.get("days", 7)), 1), 31)
    out = []
    with closing(db()) as conn:
        for i in range(days - 1, -1, -1):
            day = date.fromordinal(end.toordinal() - i).isoformat()
            registered = conn.execute(
                "SELECT COUNT(*) FROM users WHERE substr(created_at,1,10) <= ?", (day,)).fetchone()[0]
            present, avg = conn.execute(
                "SELECT COUNT(*), AVG(duration_minutes) FROM attendance WHERE date=?", (day,)).fetchone()
            out.append({"date": day, "registered": registered, "present": present,
                        "absent": max(registered - present, 0),
                        "avg_hours": round((avg or 0) / 60, 2)})
    return jsonify({"ok": True, "days": out})


@app.get("/api/export")
def api_export():
    day = request.args.get("date") or today_str()
    with closing(db()) as conn:
        rows = _dashboard_rows(conn, day)
    labels = {"logged_in": "Logged In", "logged_out": "Logged Out", "absent": "Absent"}
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["Date", "Name", "Roll/Employee ID", "Department", "Login Time", "Logout Time",
                "Duration", "Status"])
    for r in rows:
        w.writerow([day, r["full_name"], r["roll_id"], r["department"] or "",
                    pretty_time(r["login_time"]) if r["login_time"] else "",
                    pretty_time(r["logout_time"]) if r["logout_time"] else "",
                    pretty_duration(r["duration_minutes"]) if r["duration_minutes"] is not None else "",
                    labels[r["status"]]])
    return Response(buf.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename=attendance_{day}.csv"})


@app.delete("/api/users/<int:user_id>")
def api_delete_user(user_id):
    with closing(db()) as conn, conn:
        user = _load_user(conn, user_id)
        if not user:
            return error("User not found.", 404)
        conn.execute("DELETE FROM users WHERE id=?", (user_id,))  # cascades to images/descriptors/attendance
    shutil.rmtree(os.path.join(FACES_DIR, str(user_id)), ignore_errors=True)
    return jsonify({"ok": True, "message": f"{user['full_name']} was deleted."})


# --------------------------------------------------------------------------- run
def lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"


if __name__ == "__main__":
    init_db()
    os.makedirs(FACES_DIR, exist_ok=True)
    ip = lan_ip()
    print("\n  Face Attendance System is running  (http and https both work on port 5000)\n")
    print("    On this laptop : http://localhost:5000/dashboard")
    print(f"    On your phone  : https://{ip}:5000/login   (same Wi-Fi, accept the certificate warning)\n")
    for page in ("register", "login", "logout", "dashboard"):
        print(f"      {page:<10} http://localhost:5000/{page:<10}  https://{ip}:5000/{page}")
    print("\n  Press Ctrl+C to stop.\n")
    if "--http" in sys.argv:   # old plain-HTTP-only mode, kept for compatibility
        app.run(host="0.0.0.0", port=5000, debug=False)
    else:
        from server import serve
        serve(app, port=5000)
