# Meta Ads Dashboard

## Overview
Dashboard phân tích quảng cáo video Meta (Facebook/Instagram). Chỉ hiển thị format Video.

## Tech Stack
- **Backend:** Node.js + Express (server.js)
- **Frontend:** Vanilla HTML/CSS/JS SPA, tách file:
  - `public/index.html` - HTML structure
  - `public/style.css` - CSS styles
  - `public/app.js` - JavaScript logic
- **APIs:** số liệu ad (chi tiêu, đơn, doanh thu, lượt xem video) lấy từ **Triple Whale SQL** (`fetchAdRows`, từ 2026-11-02); creative, mã reel, thumbnail cũng từ Triple Whale (`fetchAdMedia`, từ 2026-11-03). Một lượt Load Data khoảng 4s. Không gọi Meta (nút "Fetch from Meta" và `/api/ad-thumb` bỏ 2026-11-03: link ảnh Triple Whale không hết hạn, ảnh đổi trong Ads Manager tự cập nhật sau vài giờ). Hàm Triple Whale nằm ở `meta.js`, bản gốc `dashboards/shared/meta.js`
- **Testing:** Jest (server.test.js)
- **Deploy:** Render.com (render.yaml)
- **No build process** - không dùng bundler

## Architecture

### Backend (server.js)
- Express server port 3000, serve static `public/`
- **Credentials:** Render: env var. Local: dòng đầu `server.js` nạp `D:/keys/.env.meta-ad-account` (chỉ để ghi trong sự kiện `debug`, xem ở console trình duyệt), `.env.port`, `.env.triplewhale` (không còn `.env` trong folder, từ 2026-10-28).
- **Bảng video BigQuery:** mỗi lần load server query thẳng BigQuery (`@google-cloud/bigquery`, service account `n8n-bigquery@zum-media-log`; Render: env `BQ_SA_KEY` = nội dung JSON key; local: mặc định đọc `D:/keys/.env.bigquery-sa.json`, đổi được bằng `BQ_SA_KEY_FILE`), không qua n8n; `ad.info` FULL JOIN `media.video_submitter` theo `video_id` (từ 2026-10-15): `ad_id, ad_name, video_id (= ID upload, video trong thư viện ad), reel_id (bản copy của creative), submitted_by (email trước @), drive_file_id, created_at, from_form`. `ad.info` do Cloud Run `meta-ad-media` (`google cloud/meta-ad-media/`, 19:00 giờ VN hằng ngày) ghi cho **mọi** ad; `media.video_submitter` (TC Vid `aBFwAG7hzokMiwge`, 1 dòng/video upload: video_id, submitter_email, drive_file_id, created_at; bảng 7 cột cũ ở `media.ad_videos_backup_20261015`). Dòng dashboard = 1 **ID upload** (2 creative cùng file = 1 dòng); phát reel bằng `reel_id` của ad (`facebook.com/reel/<reel_id>`). Ad tạo trong ngày (chưa có trong ad.info) vẫn có reel nhờ mã reel từ Triple Whale, nhưng chưa ghép được người gửi tới lượt 19:00 (trước 2026-11-02 creative đọc từ Meta có mã upload nên ghép được ngay). `indexVideoTable` → `byAd` (ad dùng video form) / `byVideo` (ID upload → dòng form) / `adVideo` + `adReel` (mọi ad). Ad form chưa có delivery mà chưa vào ad.info thì chưa hiện tới lượt 19:00. Người gửi chỉ lấy từ đây, **không** đọc tên campaign.
- **Dòng nào hiện:** ad từ form (có trong `byAd`) có delivery trong kỳ (spend > 0, mọi mức); **ad chưa chạy không hiện** (user chốt 2026-10-15: ad PAUSED chưa có impression thì post chưa công khai, reel báo "Video Unavailable"; đã bỏ `newAdRows`); video ad khác: spend > 1 và có video play như trước. Ad từ form lấy video_id/Drive/reel/người gửi theo `byAd` (BigQuery thắng video_id trong creative); ad khác tra `byVideo` theo video của creative.
- **Load Data (`refresh=1`)** đọc lại creative của mọi ad trong kỳ (`ensureCreativeInfo` force): sửa thumbnail trong Ads Manager = creative mới, cache cũ sẽ che mất.
- **Đăng nhập theo người gửi (từ 2026-11-20):** env `SUBMITTER_PASSWORDS` = JSON `{"<email người gửi>": "<mật khẩu>"}` (chỉ phần trước @ được dùng, chữ thường, khớp `submitted_by`; đăng nhập gõ email hay chỉ phần trước @ đều được) + `ADMIN_PASSWORD` (tên đăng nhập `admin`, thấy mọi dòng kể cả video không có người gửi). Local: `D:/keys/.env.vid-thao-auth`. Không đặt biến nào thì không có đăng nhập (ai cũng thấy hết như trước). `POST /api/login` đặt cookie `vt_auth` có chữ ký HMAC, 30 ngày; khoá ký suy ra từ toàn bộ mật khẩu nên đổi bất kỳ mật khẩu nào là mọi người phải đăng nhập lại. Sai 10 lần từ một địa chỉ thì khoá 15 phút. Mọi `/api/*` khác trả 401 khi chưa đăng nhập; `/api/dashboard` cắt kết quả còn video của chính người đó (`visibleTo`, sau `groupByVideo`), mỗi người một lượt tải riêng trong `sseLoad`; `/api/drive-video` và `/api/reel-thumb` trả 404 nếu file không thuộc video của người đó (`ownsFile`, bảng BigQuery cache 10 phút). Trang: form đăng nhập phủ toàn trang, nút tên người dùng ở thanh trên mở menu có Log out (kiểu "More actions" của Shopify), bộ lọc "Submitted by" chỉ admin thấy; đổi người dùng trên cùng trình duyệt thì xoá kết quả đã lưu localStorage.
- **GET /api/config** - trả về `{hasTripleWhaleKey}`: thiếu key Triple Whale thì Load Data báo lỗi ngay
- **GET /api/dashboard** - SSE stream; số liệu ad từ Triple Whale (1 câu SQL gộp theo ad, dòng mang hình dạng giống insights của Meta), creative + thumbnail + mp4 cũng từ Triple Whale
  - Params: `since` + `until` (YYYY-MM-DD, từ ô chọn ngày kiểu Shopify Analytics `DateRange` trong shared.js, từ 2026-11-19), `days` vẫn nhận cho client cũ, `refresh` (force reload). Cache RAM và localStorage theo khoá `since_until`
  - Pipeline: số liệu Triple Whale + bảng video BigQuery (chạy song song) → chọn dòng (xem "Dòng nào hiện"; ad có trạng thái hiện tại ACTIVE/PAUSED và spend > 0, như bộ lọc Meta cũ) → đọc creative + thumbnail từ Triple Whale (`ensureCreativeInfo`, 500 ad/câu) → `groupByVideo`: mỗi dòng = 1 video (mã upload từ BigQuery, không có thì theo creative id) + người gửi, cộng dồn metrics của mọi ad/creative dùng video đó, kèm `drive_file_id`, `drive_thumb_id`, `reel_url`
  - Triple Whale khớp Meta theo từng ad (đo 2026-11-02, 4 ad video): spend, impressions, clicks, đơn, doanh thu, 3s, ThruPlay, lượt phát. Triple Whale trễ vài giờ và không có ad chưa phân phối. **Không có thời gian xem trung bình** nên cột Avg Time đã bỏ (user chốt 2026-11-02). 
  - **Creative từ Triple Whale** (`fetchAdMedia` → `creativeFromMedia`): `creative_id`, ảnh thu nhỏ 500×500, mp4 và mã reel (tên file video của Triple Whale = `ad.info.reel_id`, KHÔNG phải mã upload). Mã upload chỉ lấy từ BigQuery `ad.info`, nên ad tạo trong ngày chưa ghép được người gửi tới lượt 19:00. Ad là video khi Triple Whale xếp `video` HOẶC `ad.info` có mã upload (ad video nhiều phiên bản bị xếp `dynamic`; đo 2026-11-03: 11 ad động có lượt phát). Ad catalog/ảnh/carousel có vài lượt phát vẫn ra Image và bị ẩn như trước.
  - SSE events: `progress` (text per stage), `debug` (telemetry), `result` (final), `error`
  - Trả về 1 mảng `creatives.current` (đã bỏ compare giữa 2 kỳ)
- **Error handling:** lỗi Triple Whale hiện "Triple Whale request failed" + lý do
- **Một lượt tải mỗi kỳ:** request thứ hai cùng kỳ `since_until` + `refresh` + người xem (tab khác, bấm 2 lần) nhập vào lượt đang chạy thay vì tải lại; không còn trình duyệt nào chờ thì lượt tải dừng ở lần gọi kế tiếp (`sseLoad`). Nút Load Data bị khoá trong lúc tải
- Exports utility functions cho testing (`require.main === module` guard)

### Caching
Deploy trên **Render free** (không có persistent disk, restart/spin-down là mất file) → cache server chỉ nằm trong **RAM**, sống theo process.
| Layer | Nơi | TTL | Mục đích |
|---|---|---|---|
| Insights | RAM (key theo `since_until`) | Đến khi force refresh / restart | Dòng số liệu từ Triple Whale |
| Creatives | RAM | Đến Load Data / restart | id, object_type, is_catalog, reel_id (Triple Whale) |
| Thumbs Triple Whale | RAM | Đến restart (link không hết hạn) | URL ảnh 500×500 |
| Browser | localStorage | Đến khi force refresh | Full result để load ngay |

### Frontend (app.js)
- 1 page: Creative Performance (chỉ format Video, lọc client-side qua `isVideo`)
- State management bằng plain object
- SSE streaming cho dashboard load
- **Giao diện:** kiểu Shopify Analytics, CSS + dropdown + helper bảng (sort/lọc/toast/SSE) dùng chung ở `dashboards/shared/` (xem git/CLAUDE.md). Trang cuộn (không cuộn riêng bảng); top bar: tiêu đề + Updated bên trái, ô ngày + Load Data bên phải. Bảng trong card: hàng đầu = filter người gửi (từ BigQuery, xem mục Người gửi), hàng cuối = debug line.
- **Bố cục kiểu trang báo cáo Shopify (từ 2026-11-19):** ô chọn ngày (`DateRange`) ở thanh tiêu đề thay cho nút Load Data: nút cuối popup là "Load Data" khi khoảng đó chưa có kết quả lưu hoặc là khoảng đang xem, "Apply" khi đã có. Bên phải nó là nút Controls ẩn/hiện bảng điều khiển bên phải (`ReportPanel` trong shared.js): Metrics (ẩn/hiện cột), Dimensions (Video), Filters theo loại cột như Shopify (tiền $, phần trăm %, tỷ lệ x, chữ, danh sách is / is one of, ngày bằng lịch); tiêu đề cột không còn nút phễu/ô tìm). Hàng 42px, dòng tổng "Summary" 37px (đo lại 2026-11-20: ô 36px + vạch 1px), rê tiêu đề cột hiện "Highest to lowest" như Shopify; mô tả cột nằm ở nút ⓘ trong Metrics.
- **Cột Created:** `created_at` từ BigQuery (ngày gửi form, không có thì ngày trong ad.info), hiện theo ngày giờ máy.
- **Tables:** sortable
  - Filter trước → paginate sau (20 rows/page, `PAGE_SIZE` trong shared.js, "Show more" button)
  - Total row nằm trong `<thead>` ngay dưới tên cột (dính cùng header), tính trên ALL filtered rows
- **Thumbnail** (user chốt 2026-10-15): ảnh vuông 24×24 (crop `cover`) trong ô 36×36, cách 4 phía 6px (kiểu Shopify Files, header cột không có chữ), ảnh hover giữ tỷ lệ gốc của ảnh (cao 240, không crop). Thứ tự nguồn: **poster reel** → thumb Triple Whale → thumb Drive; ảnh lỗi thì thử nguồn kế (`data-fallback` cách nhau bằng dấu cách).
  - Poster reel = `GET /api/reel-thumb/:reelId`: server tải trang plugin `facebook.com/plugins/video.php?href=<reel>` (không token, không tốn call Meta), lấy `<img>` fbcdn `t15.5256-10` đầu tiên (`reelPosterFromPluginHtml`; ảnh `t39.30808-1` là avatar page), cache RAM 24h, 302 sang ảnh; không thấy → 404.
- **Thumbnail preview:** hover hiện ảnh HD (position:fixed)
  - Ảnh 500×500 của Triple Whale (`files.triplewhale.com`, không hết hạn); trong trình xem ghi "(Triple Whale)"
  - Ảnh lỗi (vd link Meta hết hạn trong kết quả lưu localStorage trước 2026-11-03): `onerror` đổi sang thumb Drive `drive.google.com/thumbnail?id=<drive_thumb_id>&sz=w480` (vĩnh viễn, không tốn call); không có Drive thì hiện ô xám
  - Catalog/DPA ads: không có hover preview (Meta không cung cấp ảnh lớn)
- **Bấm vào bất kỳ đâu trên dòng (có video) = trình xem video kiểu Shopify Content → Files** (`openVideo(i)`, i = vị trí trong `state.rendered`; đo bằng getComputedStyle trên admin 2026-10-14, số đo ghi trong comment `style.css`): thanh trên 56px (Exit / tên / Download), video `<video>` gốc giữa nền chấm, thẻ Information 320px (Name, Details "MP4 • size" + Added, Submitted by, Thumbnail = ảnh Triple Whale (không có thì ảnh Drive), nhãn ghi nguồn, Used in "1 ad" / "2 ads"). Hover dòng = `#f7f7f7` bo 12px. Esc hoặc nút Exit để đóng.
  - **Dòng có `reel_url` (từ BigQuery) phát reel** trong iframe plugin Facebook `facebook.com/plugins/video.php?href=<reel_url>&show_text=false&width=W&height=H` (từ 2026-10-15, user chốt; không cần đăng nhập Facebook, không tốn call Meta). Plugin vẽ đúng cỡ trong URL nên `openVideo` tính khung 9:16 vừa vùng giữa rồi mới gán `src`; đóng viewer thì gỡ `src`. Details chỉ ghi ngày tạo; Drive chỉ là backup: mục **Backup** (cuối thẻ, chữ xám, hover trắng) "Google Drive • dung lượng" (HEAD qua proxy) link mở `drive.google.com/file/d/<id>/view` (user chốt 2026-10-15). Download vẫn là file Drive.
  - Không có reel thì video Drive phát qua **proxy của server** `GET|HEAD /api/drive-video/:id` (chuyển Range để tua): trình duyệt gọi thẳng `drive.usercontent.google.com` bị từ chối (đo 2026-10-14), server thì được. Không tốn call Meta; HEAD cho dung lượng. Không có Drive → mp4 của Triple Whale (`mp4_url`, bản xem trước 360×640, link không hết hạn; Details ghi "Triple Whale preview"). Từ 2026-11-03 thay cho webhook n8n `/webhook/mp4` (workflow `WsyDx1JIhZj5mVrf` "Video mp4 redirect", gọi Meta v23.0 lấy `source`, đã xoá).
  - Thumb Drive dùng `drive.google.com/thumbnail?id=…&sz=w480`; `lh3.googleusercontent.com` trả 429 khi trang gửi Referer. Trang có `<meta name="referrer" content="no-referrer">`.
- Mobile responsive: breakpoint riêng ở `public/responsive.css`
- Global error boundary (window.onerror + unhandledrejection → toast)
- Tooltip kiểu Shopify (`data-tip-title` + `data-tip`, vẽ bởi shared.js) cho Load Data, ô người gửi, header 3s/Impr, ThruPlay (tên cũ ThruPlay%, đổi 2026-11-20 cho cột số hẹp lại); chữ trên giao diện không dùng em dash
- **Mở trang không tự tải** (user chốt 2026-10-14, tránh tự gọi Meta): có kết quả lưu localStorage của kỳ đang chọn thì hiện, không có thì bảng trống + câu nhắc, chỉ nút Load Data mới gọi `/api/dashboard`.
- **Debug line:** hàng cuối card (trước khi có thì hiện câu nhắc Load Data), hiển thị telemetry pipeline (insights cache hit / API, ads cached/fetched, format breakdown, thumbnail Triple Whale / Meta). Persisted localStorage để survive F5.

## Key Metrics
- Raw (fetched): impressions, clicks, spend
- Derived (server-computed): CTR, CPC, CPM, ROAS (purchase_value/spend), CPR (spend/purchases), AOV (value/purchases)
- Derived (client-computed, `enrichRow` + `totals` trong app.js, nên kết quả lưu localStorage cũng có ngay): CR (purchases/clicks, clicks là mọi lượt click của Triple Whale)
- Video: 3s/Impr (3-sec plays / impressions), ThruPlay (ThruPlays / video plays, tên cũ ThruPlay%)

## Environment Variables (Render; local nạp từ D:/keys)
- `META_AD_ACCOUNT_ID` - Ad account ID
- `TRIPLE_WHALE_API_KEY` - Triple Whale API key (số liệu ad)
- `PORT` - Server port (default 3000)
- `BQ_SA_KEY` - nội dung JSON key service account BigQuery (local đọc file, xem mục Backend)
- `SUBMITTER_PASSWORDS`, `ADMIN_PASSWORD` - đăng nhập theo người gửi (xem mục Backend)

## Commands
- `npm start` - chạy production
- `npm run dev` - chạy với nodemon (auto-reload)
- `npm test` - chạy Jest tests cho utility functions

## Conventions
- Ngôn ngữ giao diện: tiếng Anh
- Không có TypeScript, ESLint, hay formatter config
