# Phòng Thí Nghiệm Trực Quan: SVPWM vs. SPWM (Động cơ PMSM 3 pha)

Ứng dụng web tĩnh minh họa trực giác nguyên lý **Điều chế Vector Không gian (SVPWM)** so với **SPWM**, thiết kế với hai chế độ:

- **🎓 Học sinh (Dễ hiểu):** Nam châm 3 góc, quy tắc hình bình hành, cuộc đua nguồn pin 311 V và thí nghiệm 3 bể nước trên bàn nâng thủy lực (`v_offset`).
- **🔬 Hội đồng (Kỹ thuật):** Hiển thị đầy đủ tọa độ `(v_α, v_β)`, biến trung gian `X, Y, Z`, thời gian tác động `T_1, T_2, T_0`, độ rộng xung `T_a, T_b, T_c`, phổ hài FFT và bảng tổn hao/nhiệt độ 6 van theo datasheet `IKW25N120H3` và `C3M0065090D`.

## Chạy cục bộ

Không cần cài đặt thư viện hay bước build. Mở trực tiếp `index.html` trên trình duyệt hoặc chạy server tĩnh:

```bash
python -m http.server 8765
# Mở http://localhost:8765
```

## Kiểm thử lõi toán học SVPWM

```bash
node -e "const c=require('./sim-core.js'); let e=0; for(let d=0;d<360;d+=0.5){const r=d*Math.PI/180,va=160*Math.cos(r),vb=160*Math.sin(r),o=c.computeSVPWM(va,vb,311,1e-4); e=Math.max(e,Math.hypot(o.vaRec-va,o.vbRec-vb));} console.log('max_err=',e);"
```

## Đưa lên GitHub & chạy trên GitHub Pages

1. Tạo một repository trống trên GitHub (ví dụ `svpwm-visual-demo`).
2. Đẩy mã nguồn lên nhánh `main`:
   ```bash
   git remote add origin https://github.com/<username>/svpwm-visual-demo.git
   git push -u origin main
   ```
3. Vào **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `(root)` → Save**. Sau vài giây trang web chạy trực tiếp tại `https://<username>.github.io/svpwm-visual-demo/`.
