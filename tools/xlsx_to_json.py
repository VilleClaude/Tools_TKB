#!/usr/bin/env python3
"""Chuyển file TKB .xlsx của trường sang data/tkb.json cho app Xếp TKB.

Cách dùng:
    pip install openpyxl
    python tools/xlsx_to_json.py TKB20262-FULL.xlsx            # ghi ra data/tkb.json
    python tools/xlsx_to_json.py TKB20262-FULL.xlsx -o out.json

Script tự tìm dòng tiêu đề (dòng có cột "Mã_lớp") và lấy cột theo tên,
nên vẫn chạy được khi trường thêm/bớt hoặc đổi thứ tự cột.
Định dạng đầu ra phải khớp với hàm compactFromTable() trong js/model.js.
"""
import argparse
import json
import os
import sys
import unicodedata

try:
    import openpyxl
except ImportError:
    sys.exit("Cần cài openpyxl: pip install openpyxl")

# tên cột trong file trường -> khoá ngắn trong JSON
ROW_COLS = [
    ("lop", "Mã_lớp"),
    ("kem", "Mã_lớp_kèm"),
    ("hp", "Mã_HP"),
    ("ghichu", "Ghi_chú"),
    ("thu", "Thứ"),
    ("tg", "Thời_gian"),
    ("tuan", "Tuần"),
    ("phong", "Phòng"),
    ("sldk", "SLĐK"),
    ("max", "SL_Max"),
    ("tt", "Trạng_thái"),
    ("loai", "Loại_lớp"),
    ("ql", "Mã_QL"),
    ("hinhthuc", "TeachingType"),
    ("chuy", "Chú ý"),
]
COURSE_COLS = [("ten", "Tên_HP"), ("en", "Tên_HP_Tiếng_Anh"), ("kl", "Khối_lượng"), ("khoa", "Trường_Viện_Khoa")]


def clean(v):
    if v is None:
        return ""
    s = unicodedata.normalize("NFC", str(v).strip())
    return "" if s.upper() == "NULL" else s


def convert(path):
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    best = None
    for ws in wb.worksheets:
        title = ""
        for i, row in enumerate(ws.iter_rows(values_only=True)):
            cells = [clean(c) for c in row]
            if i < 5 and not title and cells and cells[0] and "Mã_lớp" not in cells:
                title = cells[0]
            if "Mã_lớp" in cells:
                best = (ws, i, cells, title)
                break
            if i > 30:
                break
        if best:
            break
    if not best:
        sys.exit("Không tìm thấy dòng tiêu đề có cột 'Mã_lớp'.")
    ws, hdr_idx, header, title = best
    idx = {name: header.index(name) if name in header else -1 for _, name in ROW_COLS + COURSE_COLS}
    missing = [n for n in ("Mã_lớp", "Mã_HP", "Thứ", "Thời_gian") if idx[n] < 0]
    if missing:
        sys.exit("Thiếu cột: " + ", ".join(missing))
    ky_col = header.index("Kỳ") if "Kỳ" in header else -1

    courses, rows, ky = {}, [], ""
    get = lambda cells, name: cells[idx[name]] if idx[name] >= 0 and idx[name] < len(cells) else ""
    for row in ws.iter_rows(min_row=hdr_idx + 2, values_only=True):
        cells = [clean(c) for c in row]
        if not cells or not get(cells, "Mã_lớp"):
            continue
        hp = get(cells, "Mã_HP")
        if hp not in courses:
            courses[hp] = [get(cells, n) for _, n in COURSE_COLS]
        if not ky and ky_col >= 0:
            ky = cells[ky_col]
        rows.append([get(cells, n) for _, n in ROW_COLS])
    return {
        "v": 1,
        "title": title,
        "ky": ky,
        "source": os.path.basename(path),
        "courseCols": [k for k, _ in COURSE_COLS],
        "cols": [k for k, _ in ROW_COLS],
        "courses": courses,
        "rows": rows,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("xlsx")
    ap.add_argument("-o", "--out", default=os.path.join(os.path.dirname(__file__), "..", "data", "tkb.json"))
    a = ap.parse_args()
    data = convert(a.xlsx)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Đã ghi {len(data['rows'])} dòng, {len(data['courses'])} học phần -> {os.path.normpath(a.out)}")


if __name__ == "__main__":
    main()
