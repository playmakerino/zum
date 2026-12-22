# Hướng dẫn dùng Print area tuner

Tuner dùng để chỉnh riêng **từng ảnh** đã có, khi ảnh đó in chưa vừa ý. Mở: https://playmakerino.github.io/zum/compositor/print-area-tuner.html

## Việc nào làm ở đâu

| Việc | Cách làm |
|---|---|
| Thêm ảnh mockup mới | Designer làm và kiểm tra trên Photoshop, gửi file PSD kèm tên sản phẩm cho Claude |
| Vị trí hoặc độ cong trong PSD sai | Designer sửa trên Photoshop rồi gửi lại PSD |
| Một ảnh in chưa vừa ý | Dùng tuner |
| Đổi cỡ in của cả sản phẩm | Báo số mới cho Claude (sửa `PRINT_SIZES`), không dùng tuner |

## Chỉnh một ảnh

1. Chọn sản phẩm, rồi chọn ảnh ở cột trái.
2. Chỉnh ở cột phải. Flatlay hiện bên cạnh để so; sản phẩm không có flatlay (compression socks) thì chỉ có ảnh đang chỉnh.
3. Bấm **Copy**, hoặc **Copy all** nếu sửa nhiều ảnh.
4. Dán cho Claude. Claude ghi số vào JSON của ảnh.

Chỉnh xong mà chưa Copy và dán thì số mới chỉ nằm trong trình duyệt của bạn, ảnh ở nơi khác không đổi.

## Các ô chỉnh

| Ô | Tác dụng |
|---|---|
| Pattern size | Cỡ hoạ tiết khi in kín. Số lớn hơn = hoạ tiết to hơn |
| Body print position | Vị trí hình in thân, tính từ vị trí chung của sản phẩm. x tăng = sang phải, y tăng = xuống dưới. Kéo thẳng trên ảnh cũng được |
| Body print size | Cỡ hình in thân |
| Rotation, degrees | Góc xoay hình in thân |

Print position và Preview print size chỉ đổi cách xem thử, không ghi vào ảnh.

## Các nút

| Nút | Tác dụng |
|---|---|
| Match the product | Xoá mọi chỉnh sửa riêng của ảnh, về cỡ và vị trí chung của sản phẩm |
| Undo | Bỏ thay đổi chưa ghi của ảnh, về số đang có trong JSON |
| Undo all | Như Undo, cho mọi ảnh |
| Copy | Copy số của ảnh đang chọn |
| Copy all | Copy số của mọi ảnh đã sửa mà chưa ghi |

Ví dụ: sản phẩm có Pattern size 341,4, JSON của ảnh ghi riêng 300, vừa kéo thành 280. Undo về 300, Match the product về 341,4.
