# Compositor bản mới: hướng dẫn tích hợp cho ssshub

Từ 2026-12-22, mỗi ảnh mockup gồm 3 file: **mock + map + JSON**. JSON quyết định pattern nằm ở đâu, xoay và cong thế nào, thay cho `r`, `bc`, `br` và các nét, chấm vẽ trên map.

## 1. Link

| Nội dung | Link |
|---|---|
| Code engine | https://github.com/playmakerino/zum/blob/956ebf2/compositor/pattern-mockup.html#L736-L1573 |
| JSON của ảnh cũ (131 file) | https://github.com/playmakerino/zum/tree/main/compositor/mock-json |
| Ảnh làm từ PSD (`mock.jpg`, `map.png`, `set.json`) | https://github.com/playmakerino/zum/tree/main/compositor/psd-packs |
| Trang mẫu để so kết quả | https://playmakerino.github.io/zum/compositor/pattern-mockup.html |

## 2. Phần code cần copy

Tất cả nằm trong `pattern-mockup.html`:

1. Nguyên khối từ `// ===== SHARED BLOCK` đến `// ===== END SHARED BLOCK =====`.
2. Phần nằm trước khối đó: `BODY_BOX`, `CHEST`, `AT`, `PRINT_SIZES`, `printFiles` (từ dòng 487).

Không sửa bên trong khối engine, để lần sau chỉ cần thay nguyên khối.

## 3. Dữ liệu cần thêm

| Thuộc về | Trường mới | Giá trị |
|---|---|---|
| View | `jsonUrl` | Địa chỉ file JSON của ảnh |
| Garment | Cỡ in | Dòng của sản phẩm đó trong `PRINT_SIZES`, ví dụ `{ Scl: 341.4 }` |

**Tìm JSON của một ảnh cũ:** lấy tên file mock, bỏ `zum-model-` hoặc `zum-flatlay-mock-` ở đầu, bỏ đuôi file và phần `?v=`.

```text
zum-model-women-tshirt-5.jpg?v=...  ->  women-tshirt-5.json
zum-flatlay-mock-romper.jpg?v=...   ->  romper.json
```

Địa chỉ tải: `https://playmakerino.github.io/zum/compositor/mock-json/<tên>.json`

**Nên chép JSON về ssshub.** Nếu đọc thẳng từ GitHub, mỗi lần file ở đó đổi thì ảnh trên ssshub đổi theo ngay.

## 4. Cách gọi

```js
const files = printFiles(PRINT_SIZES[garment]);
const G = await analyzeGarment({ mock, map, json: jsonUrl, files }, isModel);
const J = printJob(G, { scale: 1 }, pattern, options, position);
const canvas = compose(J.G, pattern, J.r, trim, J.o);
```

| Tham số | Ý nghĩa |
|---|---|
| `isModel` | `true` = ảnh người mặc, `false` = flatlay |
| `scale` | Thanh Motif size, 1 = cỡ chuẩn của sản phẩm |
| `pattern` | Ảnh pattern đã tải (image, bitmap hoặc canvas) |
| `position` | `'default'`, `'collar'` hoặc `'heart'`; chỉ dùng khi in thân |
| `trim` | `[r, g, b]`, hoặc `null` = giữ màu viền của ảnh gốc |

`options` theo kiểu in:

```js
// In kín
{ center: true }

// In một hình trên thân, phần còn lại một màu
{ center: true, body: { frac: 0.75, bg: [255, 255, 255] }, rest: { solid: [255, 255, 255] } }

// In một hình trên thân, phần còn lại dùng pattern thứ hai
{ center: true, body: { frac: 0.75, bg: [255, 255, 255] }, rest: { pat: pattern2 } }
```

`frac` = Body print size. Romper, blanket, zip hoodie và compression socks chỉ in kín, không có in thân.

## 5. Lưu ý

- **Mọi lần gọi `compose` trả về cùng một canvas.** Lưu ảnh hoặc chép canvas ra trước khi gọi lần tiếp theo.
- **Engine nhớ JSON theo địa chỉ.** Nội dung JSON đổi thì đổi địa chỉ, ví dụ thêm `?v=2`.
- **JSON, mock và map phải cho phép tải từ tên miền của ssshub** (header `Access-Control-Allow-Origin`). GitHub Pages đã có sẵn.
- **Map phải là PNG gốc**, không nén lại, không đổi sang JPEG hay WebP.

## 6. Chuyển dần

View chưa có `jsonUrl` vẫn chạy như cũ với `r`, `bc`, `br`, nên có thể chuyển từng garment:

1. Thay engine, chưa thêm JSON. Ảnh cũ phải ra như trước.
2. Thêm `jsonUrl` và cỡ in cho một garment, so với trang mẫu.
3. Đúng rồi thì chuyển các garment còn lại.
4. Mọi view đã có JSON thì mới xoá `r`, `bc`, `br`, `positions`.
