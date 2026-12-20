# Xếp TKB — xếp thời khoá biểu kiểu lắp ghép

Web app tĩnh (HTML + CSS + JavaScript thuần, không cần build) để tự xếp thời khoá biểu từ file TKB `.xlsx` của trường.

Cách dùng giống lắp lego:

1. Tìm và thêm các môn định học (theo mã HP hoặc tên, gõ không dấu cũng được).
2. Mở một môn để xem các lớp của môn đó. Mỗi lớp là một "mảnh": lớp lý thuyết đã được ghép sẵn với lớp bài tập kèm (`Mã_lớp_kèm`), còn thí nghiệm là một phần riêng.
3. Bấm vào một mảnh, hoặc kéo nó thả vào lưới, để đặt lớp đó vào thời khoá biểu. Rê chuột lên mảnh để xem trước vị trí của nó trên lưới.
4. Ngay khi đặt, mọi lớp **của các môn khác** bị trùng giờ đều tự động bị loại khỏi danh sách. Môn nào không còn lớp nào xếp được sẽ được đánh dấu **Hết lớp**.
5. Muốn đổi lớp thì bấm một mảnh khác của cùng môn (mảnh mới sẽ thay mảnh cũ), hoặc bấm × trên khối trong lưới để gỡ.

Các tính năng khác:

- Kiểm tra trùng giờ theo thứ, giờ học **và tuần học**. Hai lớp cùng giờ nhưng học tuần xen kẽ (ví dụ LT tuần chẵn, BT tuần lẻ) thì không tính là trùng. Có thể tắt tuỳ chọn này.
- Bật "Hiện cả lớp bị loại" để xem các lớp bị loại vì trùng với lớp nào. Bấm vào một lớp bị loại thì lớp đó được đặt đè, và các lớp đang trùng với nó bị gỡ ra.
- Lọc lớp trong từng môn: `K71 ELITECH` (phải chứa tất cả các từ), `-K70` (loại bỏ các lớp có chữ K70).
- Xem lưới theo từng tuần, hoàn tác / làm lại (Ctrl+Z / Ctrl+Y).
- Có thể tạo nhiều phương án, nhân bản phương án để thử đổi lớp mà không mất bản cũ.
- Bảng "Danh sách đăng ký" ghi mã lớp và lớp kèm. Có nút sao chép bảng (dán thẳng vào Excel/Sheets được) và nút sao chép riêng danh sách mã lớp.
- Xuất / nhập phương án dạng JSON.
- Nạp trực tiếp file TKB `.xlsx` mới ngay trên trình duyệt. File được đọc trên máy bạn, không gửi đi đâu.
- Phương án được lưu trong `localStorage` của trình duyệt.

## Chạy thử trên máy

Trình duyệt không cho `fetch()` khi mở thẳng file `index.html`, nên cần chạy một server tĩnh:

```bash
cd xep-tkb
python3 -m http.server 8000
# mở http://localhost:8000
```

## Đưa lên GitHub Pages

```bash
cd xep-tkb
git init
git add .
git commit -m "Xếp TKB"
git branch -M main
git remote add origin https://github.com/<tên-bạn>/xep-tkb.git
git push -u origin main
```

Sau đó vào repo trên GitHub, chọn **Settings → Pages**. Ở mục **Build and deployment**, chọn Source = **Deploy from a branch**, Branch = `main`, thư mục `/ (root)`, rồi bấm **Save**. Chờ khoảng 1 phút, trang sẽ chạy ở `https://<tên-bạn>.github.io/xep-tkb/`.

File `.nojekyll` có sẵn để GitHub phục vụ nguyên các file, không qua Jekyll.

## Cập nhật dữ liệu khi trường ra TKB mới

```bash
pip install openpyxl
python3 tools/xlsx_to_json.py TKB20262-FULL.xlsx   # ghi đè data/tkb.json
git commit -am "Cập nhật TKB" && git push
```

Script tự tìm dòng tiêu đề (dòng có cột `Mã_lớp`) và lấy cột theo tên, nên vẫn chạy được nếu trường đổi thứ tự cột. Các cột cần có: `Mã_lớp`, `Mã_lớp_kèm`, `Mã_HP`, `Tên_HP`, `Khối_lượng`, `Ghi_chú`, `Thứ`, `Thời_gian`, `Tuần`, `Phòng`, `Loại_lớp`, `Trạng_thái`. Lớp có trạng thái "Huỷ lớp" sẽ bị bỏ qua.

Nếu chỉ muốn dùng file mới cho riêng mình, mở mục "Nhập / xuất…" ở cuối trang và bấm **Nạp file TKB mới (.xlsx)**. Thư viện SheetJS được tải từ cdnjs khi bấm nút này.

## Cấu trúc

```
index.html              giao diện
style.css               giao diện sáng/tối
js/model.js             logic thuần: đọc dữ liệu, ghép LT–BT, kiểm tra trùng, tìm kiếm
js/app.js               giao diện, kéo thả, lưu phương án, nhập/xuất
data/tkb.json           dữ liệu TKB (tạo bởi tools/xlsx_to_json.py)
tools/xlsx_to_json.py   chuyển .xlsx -> data/tkb.json
tests/model.test.mjs    test logic (node --test tests/*.test.mjs)
```

Cách ghép lớp trong `js/model.js`:

- Lớp `BT` có `Mã_lớp_kèm` trỏ tới một lớp `LT`: mỗi cặp (LT, BT) là một lựa chọn, mã đăng ký là mã lớp BT.
- Lớp `LT` không có lớp BT nào kèm, và các lớp `LT+BT`, là lựa chọn đứng riêng.
- `LT`, `BT` và `LT+BT` cùng thuộc phần "Lý thuyết / Bài tập". `TN`, `TH`, `ĐA`… mỗi loại là một phần riêng, xếp riêng.
- Hai lớp trùng nhau khi học cùng thứ, khoảng giờ giao nhau, và (nếu bật xét tuần) có ít nhất một tuần học chung.

Lần mở đầu tiên, trang nạp sẵn phương án mẫu "Cách 19", khai báo ở hằng `PRESET` đầu file `js/app.js`. Muốn trang mở ra trống thì xoá các dòng trong `placed`.

## Kiểm tra

```bash
node --test tests/*.test.mjs
```

Công cụ không chính thức. Hãy đối chiếu lại với hệ thống đăng ký của trường trước khi đăng ký.
