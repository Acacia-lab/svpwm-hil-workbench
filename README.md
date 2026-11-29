# Bàn Thí Nghiệm Mô Phỏng PMSM-FOC & Điều Chế Nghịch Lưu 3 Pha (HIL Workbench)

Ứng dụng mô phỏng kỹ thuật điện tử công suất trên trình duyệt, đồng bộ 100% với bộ tham số và mô hình toán học của luận văn (`Bảng 2.1–2.3`, `Bảng 3.1`, `Mục 3.2`, `Chương 4`, `Phụ lục B`).

## 4 Không gian phân tích

1. **01 · Vector Không Gian & 7 Đoạn:** Quỹ đạo lục giác `(v_α, v_β)` kéo thả tương tác, thuật toán xác định sector không lượng giác (`N = A + 2B + 4C`), giản đồ xung kích 7 đoạn đối xứng (`S_a, S_b, S_c`, `V_ab`) và kiểm chứng sai số điện áp tái tạo.
2. **02 · Sóng Mang & Thứ Tự Không:** Đối chứng **SPWM**, **SVPWM** (`-0,5·(max+min)`), **THIPWM** (`(m_a/6)·sin(3θ)`) và **DPWM1** (Hava 1998 kẹp pha 60°), kèm quỹ đạo `α–β` và đo con trỏ điện áp dây `v_ab`.
3. **03 · Dòng Điện Đóng Cắt & FFT:** Tích phân phương trình vi phân mạch lực nghịch lưu 3 pha ở bước thời gian `1 µs` có trễ dead-time cực tính kết hợp biến đổi **Cooley-Tukey Radix-2 FFT 2048 điểm** (`H2–H40`), cửa sổ phóng đại gợn dòng `2 ms` và bảng đo `THD_i`, `I_ripple,rms`.
4. **04 · FOC Vòng Kín & Tổn Hao Nhiệt:** Tích phân hệ `d–q` PMSM vòng kín (PI triệt tiêu điểm cực `K_p,dq`, `K_i,dq`, chống bão hòa) khi tải nhảy bậc `2 → 8 N·m`, kèm đồ thị quét `5–50 kHz` tổn hao và nhiệt độ tiếp giáp `T_j` của **Si-IGBT `IKW25N120H3`** so với **SiC-MOSFET `C3M0065090D`**.

## Chạy cục bộ

```bash
python -m http.server 8765
# Mở http://localhost:8765
```

Kiểm thử nhanh lõi toán học bằng Node:

```bash
node -e "const c=require('./sim-core.js'); console.log('Sut toc SPWM:', c.runClosedLoopFOC({rpmRef:3850}).spwm.droopPct.toFixed(2), '%');"
```

## Triển khai GitHub Pages

Đẩy nhánh `main` lên GitHub và bật **Settings → Pages → Source: Deploy from a branch (`main` / `(root)`)**.
