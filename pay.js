/* Trang thanh toán QR: mã có hiệu lực 5 phút, hết hạn thì làm mới được. */

const PAY_TTL_MS = 5 * 60 * 1000;
let payOrder = null;
let payTimer = null;
let payExpiresAt = 0;

function payInit() {
  const code = new URLSearchParams(location.search).get('code');
  payOrder = code ? tgddGetOrder(code) : null;
  if (!payOrder) {
    document.getElementById('payBody').innerHTML = '<div class="sheet" style="text-align:center;padding:40px 20px">' +
      '<h2 style="font-size:18px;margin:0 0 8px">Không tìm thấy đơn hàng</h2>' +
      '<p style="color:var(--muted);font-size:14px;margin:0 0 18px">Đơn có thể đã bị xoá hoặc bạn chưa đăng nhập.</p>' +
      '<a class="btn-block" style="display:inline-block;max-width:240px;text-align:center" href="index.html">Về trang chủ</a></div>';
    return;
  }
  if (payOrder.status !== 'Chờ thanh toán' && payOrder.status !== 'pending') {
    /* Nếu đơn đã được đánh dấu thanh toán (khách nhấn "Tôi đã chuyển khoản" trước đó)
       thì xem lại chi tiết đơn thay vì bắt tạo lại QR. */
    if (payOrder.status === 'Đang tiếp nhận' && payOrder.paid) {
      location.replace('order.html?code=' + encodeURIComponent(payOrder.id));
      return;
    }
    /* Các trạng thái khác (Đã giao, Đã huỷ…) cũng không cần hiện QR */
    if (['Đã giao','Đã huỷ','Hoàn tất'].indexOf(payOrder.status) >= 0) {
      location.replace('order.html?code=' + encodeURIComponent(payOrder.id));
      return;
    }
    /* Mặc định: vẫn hiển thị trang QR để khách thanh toán */
  }
  startCountdown();
  renderPay();
}

function startCountdown() {
  payExpiresAt = Date.now() + PAY_TTL_MS;
  clearInterval(payTimer);
  payTimer = setInterval(tickCountdown, 250);
}

function payRemaining() {
  return Math.max(0, payExpiresAt - Date.now());
}

function tickCountdown() {
  const ms = payRemaining();
  const expired = ms <= 0;
  const box = document.getElementById('qrExp');
  const timeBox = document.getElementById('qrTime');
  if (box) {
    const m = Math.floor(ms / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    if (timeBox) timeBox.innerHTML = String(m).padStart(2, '0') + ' : ' + String(s).padStart(2, '0');
    box.classList.toggle('warn', ms < 60000);
  }
  if (expired && !document.getElementById('qrExpired')) {
    clearInterval(payTimer);
    renderExpired();
  }
}

function payAmount() {
  if (payOrder.payMethod === 'deposit') return payOrder.payAmount || Math.round(payOrder.total / 2);
  return payOrder.total;
}

function renderPay() {
  const amount = payAmount();
  const isDeposit = payOrder.payMethod === 'deposit';
  const addr = payOrder.address;

  const qrUrl = 'images/qr-transfer.svg';

  document.getElementById('payBody').innerHTML =
    '<div class="pay-container">' +

    '<div class="pay-title">' +
    '<h1>Đơn hàng chờ thanh toán</h1>' +
    '<p>Mã QR minh họa; hãy cấu hình thông tin thanh toán trước khi sử dụng</p>' +
    '</div>' +

    '<div class="qr-box">' +
    '<div class="qr-frame" id="qrFrame"><img id="qrImg" src="' + qrUrl + '" alt="Ma QR thanh toan" width="260" height="260" loading="lazy"></div>' +
    '<div class="qr-timer" id="qrExp">Hết hạn sau: <b id="qrTime">05:00</b></div>' +
    '<p class="qr-once">⚠ Chỉ có giá trị thanh toán 1 lần</p>' +
    '<div class="qr-amount">' + tgddMoney(amount) + '</div>' +
    (isDeposit ? '<p class="qr-deposit">Cọc 50% · còn lại ' +
      tgddMoney(payOrder.total - amount) + ' trả khi nhận hàng</p>' : '') +
    '<div class="qr-actions">' +
    '<button class="btn-qr-refresh" onclick="payRefresh()">↻ Làm mới mã QR</button>' +
    '<button class="btn-qr-confirm" onclick="payConfirm()">Tôi đã chuyển khoản</button>' +
    '</div>' +
    '</div>' +

    '<button class="btn-notice" onclick="toggleNotice()">⚠ Lưu ý</button>' +

    '<div class="notice-box" id="payNotice" style="display:none">' +
    '<strong>⚠ Lưu ý</strong><br>' +
    'Để tránh mất tiền vào tay kẻ mạo danh Shipper, bạn TUYỆT ĐỐI:<br>' +
    '<ul style="margin:8px 0 0;padding-left:18px">' +
    '<li><b>KHÔNG</b> chuyển khoản cho người lạ khi chưa nhận hàng;</li>' +
    '<li><b>KHÔNG</b> nhấn bất kỳ đường dẫn (link) lạ Shipper gửi.</li>' +
    '</ul>' +
    '</div>' +

    '<div class="order-info">' +
    '<div class="info-row"><span>Mã đơn hàng:</span><span>' + tgddEsc(payOrder.id) + '</span></div>' +
    '<div class="info-row"><span>Khách hàng:</span><span>' + tgddEsc((addr && addr.name) || payOrder.customerName || '—') +
    ' · ' + tgddEsc((addr && addr.phone) || payOrder.customerPhone || '—') + '</span></div>' +
    (addr ? '<div class="info-row"><span>Giao đến:</span><span>' + tgddEsc(tgddAddrFull(addr)) + '</span></div>' : '') +
    '<div class="info-row total"><span>Tổng thanh toán:</span><span><b>' + tgddMoney(payOrder.total) + '</b></span></div>' +
    '</div>' +

    '<div class="qr-info" style="margin-top:12px;font-size:12px;color:var(--muted);text-align:left">' +
    '<strong>Thông tin thanh toán:</strong><br>' +
    'Mã QR này chỉ dùng minh họa; không sử dụng để chuyển khoản.' +
    '</div>' +

    '<div class="pay-footer">' +
    '<button class="btn-home" onclick="location.href=\'index.html\'">Trang chủ</button>' +
    '<button class="btn-pay" onclick="payConfirm()">Thanh toán</button>' +
    '</div>' +

    '</div>';

  startCountdownTick();
}

/* Hết 5 phút thì huỷ interval để không đếm tiếp; renderPay() tạo lại mã mới */
function startCountdownTick() {
  payExpiresAt = Date.now() + PAY_TTL_MS;
  clearInterval(payTimer);
  payTimer = setInterval(tickCountdown, 250);
  tickCountdown();
}

function renderExpired() {
  const frame = document.querySelector('.qr-frame');
  const timer = document.getElementById('qrExp');
  if (!frame) return;
  frame.innerHTML = '<div class="qr-expired" id="qrExpired">' +
    '<div style="font-size:34px;line-height:1">⏱</div>' +
    '<p style="margin:10px 0 6px"><b>Mã QR đã hết hiệu lực</b></p>' +
    '<p style="margin:0;font-size:13px">Mã chỉ có giá trị 5 phút. Nhấn "Làm mới mã QR" để tạo mã mới và tiếp tục thanh toán.</p>' +
    '</div>';
  if (timer) timer.innerHTML = 'Mã đã hết hạn';
  const btn = document.querySelector('.btn-qr-refresh');
  if (btn) btn.classList.add('btn-qr-glow');
}

function toggleNotice() {
  const box = document.getElementById('payNotice');
  if (!box) return;
  box.style.display = (box.style.display === 'none') ? 'block' : 'none';
}

function payRefresh() {
  renderPay();
  showToast('Đã tạo mã QR mới, có hiệu lực trong 5 phút.');
}

/* Xác nhận đã chuyển khoản → ghi nhận thanh toán và sang trang đơn hàng */
function payConfirm() {
  if (payRemaining() <= 0) {
    showToast('Mã QR đã hết hạn. Vui lòng làm mới mã rồi thanh toán lại.');
    return;
  }
  tgddUpdateOrder(payOrder.id, {
    status: 'Đang tiếp nhận',
    paid: true,
    paidAt: new Date().toISOString()
  });
  /* Đẩy đơn sang hàng chờ duyệt của admin */
  try {
    if (typeof adSyncOrderFromCustomer === 'function') adSyncOrderFromCustomer(payOrder.id);
  } catch (e) { /* không chặn việc xác nhận thanh toán */ }
  showToast('Đã ghi nhận thanh toán. Cửa hàng sẽ kiểm tra và xử lý đơn.');
  setTimeout(() => { location.href = 'order.html?code=' + encodeURIComponent(payOrder.id); }, 900);
}

function paySwitchMethod() {
  location.href = 'checkout.html?step=pay';
}

document.addEventListener('DOMContentLoaded', () => {
  tgddRenderHeader();
  tgddRenderCartCount();
  payInit();
  const form = document.getElementById('searchForm');
  if (form) form.addEventListener('submit', (e) => {
    e.preventDefault();
    location.href = 'index.html?q=' + encodeURIComponent(document.getElementById('searchInput').value);
  });
});
