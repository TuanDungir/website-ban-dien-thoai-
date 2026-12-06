/* =====================================================================
   WIDGET HỖ TRỢ TRỰC TUYẾN — nút nổi + khung chat ở góc phải dưới
   Nạp SAU api-client.js trên mọi trang phía khách.
   Khách CHƯA đăng nhập vẫn thấy nút; bấm vào sẽ được mời đăng nhập.
   Toàn bộ class dùng tiền tố .tgsp- để không đụng giao diện sẵn có.
   ===================================================================== */
(function () {
  'use strict';

  if (window.__tgspBooted) return;
  window.__tgspBooted = true;

  let isOpen = false;
  let panel, bubble, bodyEl, footEl, badgeEl, inputEl, sendBtn;
  let lastUserId = null;

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())} ${p(d.getDate())}/${p(d.getMonth() + 1)}`;
  }

  /* Trang đang chạy có api-client.js (TG) không? Nếu không thì ẩn nút để
     không tạo điểm chết trên giao diện. */
  function ready() {
    return window.TG && typeof TG.supportOpen === 'function';
  }

  function build() {
    bubble = document.createElement('button');
    bubble.className = 'tgsp-bubble';
    bubble.type = 'button';
    bubble.setAttribute('aria-label', 'Hỗ trợ trực tuyến');
    bubble.innerHTML = '<span>💬</span><span>Hỗ trợ trực tuyến</span>' +
      '<i class="tgsp-badge" id="tgspBadge">0</i>';
    bubble.addEventListener('click', toggle);
    document.body.appendChild(bubble);

    panel = document.createElement('div');
    panel.className = 'tgsp-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Hộp chat hỗ trợ');
    panel.innerHTML =
      `<div class="tgsp-head">
        <div class="tgsp-av">T</div>
        <div>
          <h4>Hỗ trợ thegioidienthoai</h4>
          <small>Đội ngũ tư vấn trả lời trực tiếp</small>
        </div>
        <button class="tgsp-x" type="button" aria-label="Đóng" id="tgspClose">×</button>
      </div>
      <div class="tgsp-body" id="tgspBody"></div>
      <div class="tgsp-foot" id="tgspFoot">
        <textarea id="tgspInput" rows="1" maxlength="2000"
          placeholder="Nhập tin nhắn… (Enter để gửi)"></textarea>
        <button type="button" id="tgspSend">Gửi</button>
      </div>`;
    document.body.appendChild(panel);

    bodyEl = panel.querySelector('#tgspBody');
    footEl = panel.querySelector('#tgspFoot');
    inputEl = panel.querySelector('#tgspInput');
    sendBtn = panel.querySelector('#tgspSend');
    badgeEl = bubble.querySelector('#tgspBadge');

    panel.querySelector('#tgspClose').addEventListener('click', () => setOpen(false));

    sendBtn.addEventListener('click', send);
    inputEl.addEventListener('keydown', (e) => {
      /* Enter gửi, Shift+Enter xuống dòng */
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    });
    inputEl.addEventListener('input', autoGrow);
  }

  function autoGrow() {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight, 96) + 'px';
  }

  function setOpen(open) {
    isOpen = open;
    panel.classList.toggle('open', open);
    bubble.style.display = open ? 'none' : '';
    if (!open) return;

    if (!TG.user) { renderGuest(); return; }

    /* Mở khung của khách đã đăng nhập -> nạp hội thoại mới nhất */
    TG.supportMarkRead();
    TG.supportOpen().catch((err) => {
      bodyEl.innerHTML = `<div class="tgsp-empty"><b>Không tải được hội thoại</b>
        ${esc(err.message || 'Vui lòng thử lại.')}</div>`;
    }).finally(() => {
      renderMessages();
      setTimeout(() => inputEl && inputEl.focus(), 30);
    });
  }

  function toggle() { setOpen(!isOpen); }

  /* Trạng thái "chưa đăng nhập": chỉ hiện lời mời */
  function renderGuest() {
    footEl.style.display = 'none';
    /* Trang có hộp đăng nhập (index/account) -> mở hộp; trang khác -> chuyển
       về trang tài khoản để đăng nhập rồi quay lại. */
    const hasModal = !!document.getElementById('authModal');
    bodyEl.innerHTML =
      `<div class="tgsp-empty" style="display:flex">
        <div><b>Xin chào 👋</b>
        Đăng nhập tài khoản để nhắn tin trực tiếp với nhân viên tư vấn.
        Lịch sử chat được lưu lại để bạn xem lại sau.</div>
      </div>
      <div class="tgsp-foot" style="border-top:0;display:flex;justify-content:center;padding:0 12px 16px">
        <a style="background:#1685ff;color:#fff;font-weight:700;padding:11px 22px;border-radius:22px;cursor:pointer"
           onclick="${hasModal ? "openModal('authModal')" : "location.href='account.html'"}">Đăng nhập để chat</a>
      </div>`;
  }

  function renderMessages() {
    if (!TG.user) { renderGuest(); return; }
    footEl.style.display = '';
    const box = TG.support;
    const msgs = box.messages || [];

    if (!msgs.length) {
      const lastName = String((TG.user.fullName || 'bạn').trim().split(' ').pop() || 'bạn');
      bodyEl.innerHTML =
        `<div class="tgsp-empty"><b>Chào ${esc(lastName)}</b>
        Gửi câu hỏi về sản phẩm, đơn hàng hoặc bảo hành — nhân viên sẽ phản hồi ngay tại đây.</div>`;
      return;
    }

    const nearBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 60;
    bodyEl.innerHTML = msgs.map((m) => {
      const mine = m.senderKind === 'user';
      return `<div class="tgsp-msg ${mine ? 'mine' : 'theirs'}">
        ${mine ? '' : `<span class="tgsp-who">${esc(m.senderName || 'Hỗ trợ viên')}</span>`}
        ${esc(m.body)}
        <span class="tgsp-meta">${fmtTime(m.createdAt)}</span>
      </div>`;
    }).join('');
    if (nearBottom || !isOpen) bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  async function send() {
    const text = (inputEl.value || '').trim();
    if (!text) return;
    if (!TG.user) { renderGuest(); return; }

    sendBtn.disabled = true;
    try {
      await TG.supportSend(text);
      inputEl.value = '';
      autoGrow();
      renderMessages();
      bodyEl.scrollTop = bodyEl.scrollHeight;
    } catch (err) {
      if (window.showToast) showToast(err.message || 'Không gửi được tin nhắn.');
    } finally {
      sendBtn.disabled = false;
      inputEl.focus();
    }
  }

  function updateBadge(snap) {
    if (!badgeEl) return;
    const n = (snap && snap.unread) || 0;
    badgeEl.textContent = n > 99 ? '99+' : String(n);
    badgeEl.classList.toggle('show', n > 0);
  }

  /* =====================================================================
     Ghi chú: dữ liệu chat realtime nằm trong api-client.js (socket dùng chung).
     Widget chỉ lo giao diện; muốn thêm hiệu ứng thì đăng ký TG.onSupport.
     ===================================================================== */

  function boot() {
    if (!document.body) return;
    build();

    /* Nạp badge từ server khi biết có phiên đăng nhập (chỉ ĐỌC, không tạo
       hội thoại rỗng). */
    function loadBadge() {
      if (!window.TG || !TG.user || typeof TG.supportUnread !== 'function') return;
      TG.supportUnread().then((r) => {
        if (!isOpen) { TG.support.unread = r.unread || 0; updateBadge(TG.support); }
      }).catch(() => { /* chưa có hội thoại / lỗi mạng -> bỏ qua */ });
    }

    if (ready()) {
      TG.onSupport((snap) => {
        updateBadge(snap);
        if (isOpen && TG.user) renderMessages();

        /* api-client phát snapshot khi đăng nhập/xuất. Theo dõi TG.user để
           biết vừa đổi phiên -> vẽ lại khung đang mở + nạp badge thật. */
        const id = (TG.user && TG.user.id) || null;
        if (id !== lastUserId) {
          lastUserId = id;
          if (id) loadBadge();
          else if (badgeEl) { badgeEl.classList.remove('show'); badgeEl.textContent = '0'; }
        }

        /* Có tin mới khi khung đang đóng -> nhấp nháy nhẹ cho khách để ý */
        if (snap && snap.unread > 0 && !isOpen && window.showToast && snap.messages) {
          const last = snap.messages[snap.messages.length - 1];
          if (last && last.senderKind === 'admin') {
            showToast('Tin nhắn mới từ hỗ trợ viên: ' + last.body.slice(0, 60));
          }
        }
      });
    }

    /* Cho phép các trang khác mở khung chat bằng tgSupportOpen() */
    window.tgSupportOpen = () => setOpen(true);
    window.tgSupportToggle = toggle;
    if (window.TG) TG.supportIsOpen = () => isOpen;

    /* Đồng bộ trạng thái khi đăng xuất ở tab khác */
    window.addEventListener('storage', (e) => {
      if (!e || e.key !== 'tgdd_api_token') return;
      if (isOpen) renderMessages();
    });

    /* Đã có phiên (khôi phục từ bộ nhớ) -> hỏi badge ngay */
    if (window.TG && TG.user) {
      lastUserId = TG.user.id;
      loadBadge();
    } else if (window.TG && typeof TG.restoreSession === 'function') {
      /* api-client đang khôi phục phiên bất đồng bộ -> hỏi lại vài nhịp */
      let tries = 0;
      const timer = setInterval(() => {
        tries += 1;
        if (TG.user) {
          lastUserId = TG.user.id;
          loadBadge();
          clearInterval(timer);
        } else if (tries >= 12) {
          clearInterval(timer);
        }
      }, 1000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
