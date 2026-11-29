# Bàn Thí Nghiệm Mô Phỏng PMSM-FOC & Điều Chế Nghịch Lưu 3 Pha (HIL Workbench)

Ứng dụng mô phỏng kỹ thuật điện tử công suất trên trình duyệt, đồng bộ 100% với bộ tham số và mô hình toán học của **báo cáo tiểu luận chuyên đề Thạc sĩ** (`Bảng 2.1–2.3`, `Bảng 3.1`, `Mục 3.2–3.3`, `Chương 4`, `Phụ lục B`).

## 4 Không gian phân tích

1. **01 · Vector Không Gian & 7 Đoạn:** Quỹ đạo lục giác `(v_α, v_β)` kéo thả tương tác kèm điều khiển bước góc `±15°` và tốc độ quay `5–120°/s`, thuật toán xác định sector không lượng giác (`N = A + 2B + 4C`), giản đồ xung kích 7 đoạn đối xứng kết hợp sơ đồ trạng thái ON/OFF 6 khóa bán dẫn (`S1–S6`) kiểm tra khoảng cách Hamming `ΔH = 1`, và bảng xác nhận sai số điện áp tái tạo `<V_ab>`.
2. **02 · Sóng Mang & Thứ Tự Không:** Đối chứng **SPWM**, **SVPWM** (`-0,5·(max+min)`), **THIPWM** (`(m_a/6)·sin(3θ)`) và **DPWM1** (Hava 1998 kẹp pha `60°`), hiển thị đồng thời hai vòng tròn giới hạn tuyến tính trên quỹ đạo `α–β` (`+15,47%`) và đo con trỏ điện áp dây `v_ab`.
3. **03 · Dòng Điện Đóng Cắt & FFT:** Tích phân phương trình vi phân mạch lực nghịch lưu 3 pha chính xác theo từng cạnh xung PWM có trễ thời gian chết `t_d` kết hợp biến đổi **Cooley-Tukey Radix-2 FFT 2048 điểm** (`H2–H40`), cửa sổ phóng đại gợn dòng `2 ms` và bảng đo `I_1,pk`, `THD_i`, `I_ripple,rms`.
4. **04 · FOC Vòng Kín & Tổn Hao Nhiệt:** Tích phân hệ `d–q` PMSM vòng kín (PI triệt tiêu điểm cực `K_p,dq`, `K_i,dq`, chu kỳ trích mẫu `T_s = 1/f_sw`, chống bão hòa) khi tải nhảy bậc `2 → 8 N·m`, đo độ sụt thoáng qua `Δn_max` và thời gian hồi phục `t_rec`, kèm đồ thị quét `5–50 kHz` tổn hao và nhiệt độ tiếp giáp `T_j` so với ngưỡng an toàn **`125 °C`** cho **Si-IGBT `IKW25N120H3`** và **SiC-MOSFET `C3M0065090D`**.

## Chạy cục bộ & Kiểm thử tự động

```bash
python -m http.server 8765
# Mở http://localhost:8765
```

Chạy bộ kiểm thử 5 bài chuẩn đối chiếu báo cáo tiểu luận chuyên đề Thạc sĩ bằng Node.js:

```bash
node verify-report.js
```

## Triển khai GitHub Pages

Mã nguồn được host trực tiếp tại: https://acacia-lab.github.io/svpwm-hil-workbench/
