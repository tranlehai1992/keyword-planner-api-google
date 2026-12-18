# Bản Thiết Kế & Cẩm Nang Triển Khai Web Phân Tích Từ Khóa Công Cộng 24/7 Trên Cloudflare (Free Plan)

> **Mục đích tài liệu**: Đóng gói đầy đủ kiến trúc kỹ thuật, bảng giới hạn thực tế của gói **Cloudflare Free**, 4 giải pháp hóa giải giới hạn phần cứng Edge, 4 lớp khiên bảo vệ hạn mức Google Ads API của chủ tài khoản và lộ trình triển khai từ A → Z (kèm phụ lục Google Trends & Google Business Profile API). Khi cần đẩy bản công cộng lên Online 24/7, chỉ cần mở file này là có thể triển khai ngay mà không phải nghiên cứu lại từ đầu.

---

## 1. Mục tiêu & Nguyên tắc Tách biệt Tuyệt đối

- **Bài toán**: Tạo một trang Web Phân tích Từ khóa SEO trực tuyến **24/7 miễn phí (`$0/tháng`, không cần VPS hay thẻ tín dụng, không phụ thuộc máy tính cá nhân bật/tắt)** cho phép cộng đồng / đồng nghiệp / khách truy cập tra cứu Volume & Xu hướng từ khóa Google Ads Việt Nam thông qua hạn mức API của chủ dự án.
- **Nguyên tắc cô lập an toàn 100%**:
  - Đặt trong thư mục độc lập (VD: `cloudflare-public-kw/`) và gắn Subdomain riêng (VD: `tukhoa.<ten-mien>` hoặc `kw.<ten-mien>`), **tách rời 100%** khỏi ứng dụng quản trị đầy đủ đang chạy nội bộ (`localhost:3000` / Subdomain riêng của chủ máy).
  - **Chỉ mở các tính năng Volume từ khóa công cộng**:
    1. *Khám phá Từ khóa & URL (`GenerateKeywordIdeas`)*
    2. *Mở rộng Từ khóa Ngách (`Google Suggest VN × Historical Metrics`)*
    3. *Đo Volume theo Danh sách (khóa trần `≤ 50 từ/lượt` cho khách)*
    4. *Biểu đồ Xu hướng 12 tháng + Tỷ trọng Thiết bị (`MOBILE` / `DESKTOP` / `TABLET`) + Xuất dữ liệu (`Copy Google Sheets`, `.xlsx` thô, `.csv`)*
  - **Loại bỏ hoàn toàn khỏi mã nguồn bản Public**: `GSC`, `GA4`, `Toàn Phễu`, `Báo cáo Tùy chỉnh`, `Dự án đã lưu`, `Lịch sử riêng của chủ máy`, `Check Rank Serper.dev/DataForSEO`, `Gemini AI` và `⚙ Cài đặt API`.

---

## 2. Bốn Giới hạn Kỹ thuật Cứng của Gói Cloudflare Free & Kiến trúc Hóa giải

Bảng dưới đây tổng hợp các thông số giới hạn chính thức của **Cloudflare Workers Free + D1 Free + Durable Objects Free** (đã xác thực từ tài liệu chính chủ Cloudflare) và thiết kế bắt buộc khi viết code:

| Thành phần | Giới hạn cứng Gói Free | Lỗi sẽ gặp nếu bê nguyên code Node.js PC lên | Thiết kế bắt buộc trên bản Cloudflare Worker |
| :--- | :--- | :--- | :--- |
| **1. Workers CPU Time** | **`10 ms` CPU thực / request** *(Không tính thời gian chờ mạng `await fetch` đợi Google Ads trả về 2–3s)* | Nén nhị phân `Brotli` hoặc nén ZIP tạo file `.xlsx` 350–1.000 dòng phía Server tốn `20–45ms` CPU → Bị cắt ngang lỗi **`Error 1102: Exceeded CPU Limit`**. | **Zero Server Compression**: Không chạy Brotli/ZIP trên Worker. Đẩy toàn bộ việc tạo file `.xlsx` / `.csv`, gom cụm Heuristic, lọc và sắp xếp bảng sang **Client-side JS trên trình duyệt người dùng**. Worker chỉ làm proxy JSON + đọc/ghi D1 → CPU thực chỉ tốn **`~1.5 – 3ms`**. |
| **2. Cloudflare D1 Writes (`rows_written`)** | **`100.000` dòng ghi / ngày** *(Đọc: `5.000.000` dòng/ngày; Dung lượng: `500 MB`/DB, tổng `5 GB`/tài khoản)* | Nếu 1 lượt *Khám phá* trả về `350` từ mà `INSERT` rời thành `350` dòng (cộng thêm Index phụ thành `700` dòng ghi) → Chỉ **`~140–250` lượt tìm/ngày** là chạm trần D1! | **Gộp 1 Truy vấn = 1 Dòng Ghi Duy Nhất**: Dùng bảng `query_cache (cache_key TEXT PRIMARY KEY, payload_json TEXT, cached_at INTEGER)` không tạo Index phụ dư thừa → Mỗi lượt Khám phá 350 từ chỉ tốn **đúng `1` `row_written`**, chịu tải hàng chục nghìn lượt tìm mới/ngày. Kết hợp bảng `kw_seed_cache` bơm sẵn kho 52.500+ từ khóa từ PC (chia 2 lô < 100k dòng/ngày khi khởi tạo). |
| **3. Outgoing Subrequests** | Tối đa **`50` lệnh `fetch` / request** (tối đa `6` kết nối mở đồng thời) | Tab 2 (*Mở rộng Ngách chế độ Quét sâu A–Z*) bắn `40–100` lệnh `fetch` lên Google Autocomplete trong 1 API call → Chạm trần `50 subrequests`. | Thực hiện bước thu thập gợi ý **Google Autocomplete trực tiếp trên trình duyệt khách** (hoặc chia thành 2–3 batch nhỏ `≤ 20` subrequests từ Frontend), sau đó gửi mảng từ khóa thu được xuống Worker trong **1 lệnh gọi duy nhất** tới `generateKeywordHistoricalMetrics`. |
| **4. IP Data Center với Google Suggest** | IP dùng chung của Cloudflare Edge | `Google Ads API v26` dùng OAuth chính chủ nên chạy ổn định 100%, nhưng cổng công khai `suggestqueries.google.com` đôi khi trả `429/CAPTCHA` nếu IP Data Center gọi dồn dập. | Trình duyệt người dùng gọi **JSONP `suggestqueries.google.com/complete/search?client=chrome&hl=vi&gl=vn`** trực tiếp qua **IP mạng nhà tại Việt Nam của chính người dùng** (có fallback về Worker nếu mạng khách chặn), rồi gửi danh sách từ xuống Worker đo Volume Ads. |

> **Thông số miễn phí khác rất dư dả**:
> - **Static Assets (HTML / CSS / JS)**: Phục vụ miễn phí **không giới hạn** request (chỉ khi bấm tra cứu gọi `/api/*` mới tính vào `100.000 requests/ngày`, reset lúc `07:00` sáng giờ VN / `00:00 UTC`).
> - **Cloudflare Turnstile (Chống Bot)**: Miễn phí tới `1.000.000` lượt xác thực/tháng.
> - **Không phát sinh cước ngoài ý muốn**: Tài khoản Free không gắn gói Paid khi chạm trần ngày sẽ tự nghỉ trả thông báo thân thiện, không bao giờ tự trừ tiền.

---

## 3. Bốn Lớp Khiên Bảo vệ Hạn mức & Tài khoản Google Ads của Chủ Máy

Tài khoản Google Ads `Basic Access` có **`15.000` operations/ngày**, nhưng riêng dịch vụ **`KeywordPlanIdeaService` bị Google giới hạn tốc độ thực thi rất chặt (~`1 – 1.5` request/giây)**. Bản Public bắt buộc phải có đủ 4 chốt chặn sau:

1. **Lớp 1 — Kho Đệm Chung 30 Ngày trên Cloudflare D1 (`Shared Cache` → Đỡ 80%–90% Quota)**:
   - Mọi truy vấn *Khám phá* hoặc *Đo Volume* đều kiểm tra bảng D1 `query_cache` / `kw_seed_cache` (`TTL = 30 ngày`) trước tiên.
   - Nếu đã có người tra trước đó (hoặc nằm trong `52.500+` từ khóa tiếng Việt bơm sẵn từ máy chủ gốc): Trả kết quả ngay trong **`15–30ms`**, **tốn `0` lượt Google Ads API** và **không trừ lượt ngày của khách**.
2. **Lớp 2 — Hàng Đợi Điều Tốc Toàn Cục bằng `Durable Object` (`AdsRatePacerDO` — `1.15s / request`)**:
   - Mọi lệnh thực sự cần gọi lên Google Ads API đều đi qua 1 thực thể `Durable Object` duy nhất đóng vai trò cổng điều tốc:
     - Gộp các truy vấn trùng nhau đang bay cùng lúc (*In-flight Coalescing*).
     - Xếp hàng tuần tự cách nhau tối thiểu **`1.150ms`** giữa 2 lần gọi Google Ads API (kèm lưu `access_token` OAuth trong RAM của Durable Object `55 phút` để không phải gọi `oauth2.googleapis.com/token` lặp lại).
     - Giới hạn hàng đợi tối đa `15` yêu cầu chờ (nếu đông hơn báo khách thử lại sau vài giây), đảm bảo tài khoản Google Ads không bao giờ bị bắn lỗi `429 RESOURCE_EXHAUSTED (RATE_EXCEEDED)`.
3. **Lớp 3 — Hạn mức Công bằng theo IP + Cầu dao Trần Ngày Toàn Trang (`Circuit Breaker`)**:
   - **Cloudflare Turnstile**: Xác thực token Turnstile ở phía Server trước khi cho phép gọi mới Google Ads API (chặn 100% tool/script cạo tự động).
   - **Quota theo IP khách (`CF-Connecting-IP`)**: Mặc định **`20` lượt gọi API mới / IP / ngày** (lưu trong D1 hoặc Durable Object SQLite, tự reset mỗi ngày).
   - **Trần bảo vệ tổng toàn trang Public**: Khóa cứng tối đa **`5.000` lượt gọi Google Ads mới / ngày** cho toàn bộ trang công cộng — luôn giữ an toàn **`10.000` lượt/ngày** còn lại cho công việc riêng trên máy của chủ tài khoản.
4. **Lớp 4 — Bảo mật Khóa Tuyệt đối (`Worker Encrypted Secrets`) & Tuân thủ Chính sách**:
   - Toàn bộ 6 biến nhạy cảm (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CUSTOMER_ID`, `GOOGLE_ADS_LOGIN_CUSTOMER_ID` + `TURNSTILE_SECRET_KEY`) chỉ lưu trong **Cloudflare Worker Secrets** (mã hóa phía máy chủ Cloudflare, không bao giờ nằm trong file code, Git hay trình duyệt).
   - Quy mô chia sẻ khuyến nghị: Cộng đồng SEO, học viên, đồng nghiệp, khách mời (tránh quảng cáo thương mại đại trà bán dữ liệu thô để tuân thủ chính sách *Internal / Partner Tool* của Google Ads Developer Token).

---

## 4. Cấu trúc Dự án Con & Quy trình Triển khai Nhanh (Khi Bắt Đầu Làm)

Khi chủ dự án chốt **Tên Subdomain** (VD: `keywords.example.com`) và **Hạn mức lượt/IP/ngày**, thực hiện tuần tự 5 bước sau:

1. **Khởi tạo thư mục tách biệt `cloudflare-public-kw/`**:
   - `wrangler.jsonc` (hoặc `cloudflare.config.ts` với `cf` CLI): Đặt `compatibility_date` ngày hiện tại, bật `observability.enabled = true` & `observability.traces.enabled = true`, cấu hình `assets` trỏ vào `public/`, gắn binding `DB` (Cloudflare D1) và `ADS_PACER` (SQLite-backed Durable Object).
2. **Tạo D1 Database & Khởi tạo Bảng tối ưu ít dòng ghi**:
   ```sql
   CREATE TABLE IF NOT EXISTS query_cache (
     cache_key TEXT PRIMARY KEY,
     payload_json TEXT NOT NULL,
     cached_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS kw_metrics (
     kw_key TEXT PRIMARY KEY,
     metrics_json TEXT NOT NULL,
     cached_at INTEGER NOT NULL
   );
   ```
   - Chạy script xuất các từ khóa có `avgMonthlySearches > 0` từ `data/keyword-planner.sqlite` thành file `.sql` batch và nạp lên D1 (chia lô dưới 90.000 dòng/ngày nếu vượt 100k).
3. **Tạo Widget Cloudflare Turnstile & Nạp Encrypted Secrets**:
   - Tạo Turnstile widget cho Subdomain trên tài khoản Cloudflare → nạp `TURNSTILE_SITE_KEY` vào Frontend và 7 biến Secret vào Worker.
4. **Deploy Worker & Trỏ Custom Domain**:
   - Gắn Custom Domain (VD: `keywords.example.com`) trực tiếp vào Worker trên Cloudflare Zone `example.com` (Cloudflare tự cấp SSL HTTPS tức thì).
5. **Kiểm thử nghiệm thu 4 bài test**:
   - Test trúng Cache D1 (`< 30ms`, `0` gọi Google Ads, `0` trừ lượt ngày của khách).
   - Test gọi mới Google Ads qua Durable Object Pacer (bắn 4 request đồng thời → tự xếp hàng cách nhau `1.15s`, cả 4 thành công `HTTP 200`).
   - Test xuất `.xlsx` / `.csv` / `Copy Google Sheets` thuần Client-side (`CPU Worker < 3ms`).
   - Test chặn khi thiếu Turnstile token hoặc vượt quá `20` lượt mới/IP/ngày.

---

## 5. Phụ lục: Ghi nhớ Kết quả Kiểm chứng Google Trends & Google Maps (GBP API)

1. **Google Trends Chính chủ**:
   - `Google Trends Official RSS VN` (`https://trends.google.com/trending/rss?geo=VN`): Miễn phí 100%, không cần Key, phản hồi ~`660ms`, trả về ~20–25 chủ đề nóng đại chúng theo giờ tại VN.
   - `BigQuery Public Dataset` (`bigquery-public-data.google_trends.international_top_rising_terms` & `international_top_terms`, `country_code = 'VN'`): Đã bật sẵn `BigQuery API` trên Cloud Project của Gmail Keyword và dựng sẵn cổng kiểm chứng `GET /api/trends/verify` (`/api/auth/google/start?service=trends_bq`). Chỉ chứa Top 25 chủ đề đại chúng theo ngày/vùng, không tra được mã SKU ngách tùy ý.
   - `Google Trends API (Alpha)`: Vẫn đang đóng cổng xét duyệt Alpha của Google.
2. **Google Maps Chính chủ cho Hệ thống Showroom (`Google Business Profile Performance API`)**:
   - Khi mới bấm `Enable` trên Google Cloud Console, Google để mặc định `Requests per minute = 0`.
   - **Cách mở khóa từ `0` → `300` QPM (Miễn phí 100%)**: Không bấm *Edit quota* trên Cloud Console; nộp đơn **`Application for Basic API Access`** tại `https://support.google.com/business/contact/api_default` bằng tài khoản Owner/Manager của địa điểm Maps (đã xác minh `≥ 60 ngày`), kèm `Project Number` (dãy số) và email tên miền doanh nghiệp. Sau khi nhận email `Approved` (2–5 ngày làm việc), bật đủ 3 API (`Business Profile Performance API`, `My Business Account Management API`, `My Business Business Information API`) để tích hợp lên App.
   - Trường hợp cần **Check Rank vị trí Showroom ngoài đời thực trên hộp Google Maps đối chiếu với đối thủ**: Sử dụng cổng `POST https://google.serper.dev/maps` từ quỹ khóa `Serper.dev` sẵn có.
