---
description: Quy tắc bắt buộc cho mọi tác nhân AI làm việc trên dự án Keyword Planner SEO — đọc và luôn đồng bộ docs/TECHNICAL_CONTEXT.md.
---

# Quy tắc Dự án — Keyword Planner SEO

1. **Đọc Ngữ cảnh Kỹ thuật Đầu tiên**:
   - Trước khi chỉnh sửa mã nguồn, cấu hình hoặc tư vấn kiến trúc, luôn đọc [`docs/TECHNICAL_CONTEXT.md`](./docs/TECHNICAL_CONTEXT.md) để nắm đầy đủ triết lý Zero-dependency (`0 node_modules`), nguyên tắc toàn vẹn dữ liệu gốc Google Ads (`100% Raw Data Integrity` — tuyệt đối không cộng gộp Volume có dấu/không dấu), chuẩn giao diện UX/UI, Mini App Launcher và kiến trúc bảo mật Cloudflare Tunnel.

2. **BẮT BUỘC Luôn Đồng bộ Bản Lưu trữ Kỹ thuật (`docs/TECHNICAL_CONTEXT.md`)**:
   - Bất kỳ khi nào hoàn tất một nâng cấp, thêm/sửa tính năng, thay đổi cấu trúc thư mục, endpoint REST API, biến môi trường `.env`, cơ chế bảo mật hay quy chuẩn giao diện (Web UI & `Keyword-Planner-Launcher.exe`), **bắt buộc phải cập nhật đồng bộ ngay vào `docs/TECHNICAL_CONTEXT.md`** trong cùng lượt xử lý.
   - Mục tiêu: Đảm bảo `docs/TECHNICAL_CONTEXT.md` luôn là "Single Source of Truth" mới nhất 100%, sẵn sàng tái sử dụng tức thì trong mọi phiên hội thoại mới, công cụ AI khác hoặc thiết bị phát triển khác.

3. **Bảo mật Tài liệu**:
   - Tuyệt đối không ghi khóa API thật, OAuth Token hay mật khẩu thực tế từ `.env` / `.tokens.json` vào `docs/TECHNICAL_CONTEXT.md`, `AGENTS.md` hoặc bất kỳ file tài liệu nào.
