/* Trang quản trị TRỰC TUYẾN — nói chuyện với backend qua REST + Socket.IO.
   Khác với admin.html cũ (localStorage), mọi thao tác ở đây ghi vào CSDL thật
   nên website khách nhìn thấy thay đổi ngay. */

const API = '/api';
const TOKEN_KEY = 'tgdd_pro_token';
const ADMIN_KEY = 'tgdd_pro_admin';

const state = {
  tab: 'dashboard',
  products: [],
  customers: [],
  orders: [],
  categories: [],
  /* Hỗ trợ trực tuyến */
  support: {
    conversations: [],
    activeId: null,
    messages: [],
    unread: 0,
    q: ''
  },
  socket: null,
  pollTimer: null,
  connected: false,
  orderFilter: '',
  orderFrom: '',
  orderTo: '',
  search: { products: '', customers: '', orders: '' }
};

const STATUS_LABEL = {
  pending: 'Chờ duyệt',
  approved: 'Đã xác nhận',
  shipping: 'Đang giao',
  delivered: 'Đã giao',
  rejected: 'Đã huỷ'
};

/* ------------------------------ Tiện ích ------------------------------ */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const money = (n) => Number(n || 0).toLocaleString('vi-VN') + '₫';
const fmtDate = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return d.toLocaleDateString('vi-VN') + ' ' +
    d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
};

let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

/* ------------------------------ Gọi API ------------------------------ */
function token() { return localStorage.getItem(TOKEN_KEY) || ''; }
function currentAdmin() {
  try { return JSON.parse(localStorage.getItem(ADMIN_KEY) || 'null'); }
  catch (_) { return null; }
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token() ? { Authorization: 'Bearer ' + token() } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  let json = {};
  try { json = await res.json(); } catch (_) { json = {}; }

  if (res.status === 401) {
    logout(true);
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }
  if (!res.ok) {
    throw new Error((json.error && json.error.message) || `Lỗi ${res.status}`);
  }
  return json.data;
}
/* ------------------------------ Đăng nhập ------------------------------ */
async function doLogin(e) {
  e.preventDefault();
  const btn = $('lgBtn');
  const err = $('lgErr');
  err.textContent = '';
  btn.disabled = true;
  btn.textContent = 'Đang đăng nhập…';
  try {
    const data = await api('/admin/login', {
      method: 'POST',
      body: { email: $('lgEmail').value.trim(), password: $('lgPw').value }
    });
    localStorage.setItem(TOKEN_KEY, data.token);
    localStorage.setItem(ADMIN_KEY, JSON.stringify(data.admin));
    bootApp();
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Đăng nhập';
  }
}

function logout(silent) {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(ADMIN_KEY);
  if (state.socket) { state.socket.disconnect(); state.socket = null; }
  clearInterval(state.pollTimer);
  $('app').style.display = 'none';
  $('loginScreen').style.display = 'grid';
  if (!silent) toast('Đã đăng xuất.');
}

/* ------------------------------ Khởi động ------------------------------ */
function bootApp() {
  const admin = currentAdmin();
  if (!admin || !token()) return logout(true);

  $('loginScreen').style.display = 'none';
  $('app').style.display = 'grid';
  $('whoBox').innerHTML =
    `<b>${esc(admin.fullName)}</b>${esc(admin.staffId)} · ${esc(admin.role)}` +
    `<div style="margin-top:8px"><button class="btn sm ghost" onclick="logout()">Đăng xuất</button></div>`;

  const perms = {
    superadmin: ['dashboard', 'orders', 'products', 'customers', 'support'],
    orders: ['dashboard', 'orders', 'customers', 'support'],
    catalog: ['dashboard', 'products', 'support']
  }[admin.role] || ['dashboard'];

  document.querySelectorAll('.side a[data-tab]').forEach((a) => {
    const allowed = perms.includes(a.dataset.tab);
    a.style.display = allowed ? '' : 'none';
    a.onclick = () => go(a.dataset.tab);
  });

  state.tab = perms[0];
  connectSocket();
  refresh();
}

function go(tab) {
  state.tab = tab;
  document.querySelectorAll('.side a[data-tab]').forEach((a) =>
    a.classList.toggle('active', a.dataset.tab === tab));
  refresh();
}

/* ------------------------------ Realtime ------------------------------ */
function connectSocket() {
  if (state.socket) state.socket.disconnect();

  const socket = io({ auth: { token: token() } });
  state.socket = socket;

  socket.on('connect', () => {
    state.connected = true;
    clearInterval(state.pollTimer);
    renderLive();
  });

  socket.on('disconnect', () => {
    state.connected = false;
    renderLive();
    /* Mất WebSocket -> chuyển sang POLLING để không bỏ lỡ đơn mới */
    startPolling();
  });

  socket.on('connect_error', () => {
    state.connected = false;
    renderLive();
    startPolling();
  });

  /* ---- Sự kiện đồng bộ ---- */
  socket.on('order:created', (order) => {
    if (!state.orders.some((o) => o.id === order.id)) state.orders.unshift(order);
    toast('🔔 Đơn mới ' + order.code + ' từ ' + order.customerName);
    renderNavBadge();
    if (state.tab === 'orders' || state.tab === 'dashboard') render();
  });

  socket.on('order:updated', (order) => {
    const i = state.orders.findIndex((o) => o.id === order.id);
    if (i >= 0) state.orders[i] = order; else state.orders.unshift(order);
    renderNavBadge();
    if (state.tab === 'orders' || state.tab === 'dashboard') render();
  });

  socket.on('product:stock', ({ id, stock }) => {
    const p = state.products.find((x) => x.id === id);
    if (p) p.stock = stock;
    if (state.tab === 'products' || state.tab === 'dashboard') render();
  });

  socket.on('product:created', (p) => {
    if (!state.products.some((x) => x.id === p.id)) state.products.unshift(p);
    if (state.tab === 'products') render();
  });

  socket.on('product:updated', (p) => {
    const i = state.products.findIndex((x) => x.id === p.id);
    if (i >= 0) state.products[i] = p; else state.products.push(p);
    if (state.tab === 'products') render();
  });

  socket.on('product:deleted', ({ id }) => {
    state.products = state.products.filter((x) => x.id !== id);
    if (state.tab === 'products') render();
  });

  socket.on('user:created', (u) => {
    if (!state.customers.some((x) => x.id === u.id)) state.customers.unshift(u);
    if (state.tab === 'customers') render();
  });

  socket.on('user:updated', (u) => {
    const i = state.customers.findIndex((x) => x.id === u.id);
    if (i >= 0) state.customers[i] = u;
    if (state.tab === 'customers') render();
  });

  /* ---- Hỗ trợ trực tuyến ---- */
  socket.on('support:message', ({ conversation, message }) => {
    if (conversation) upsertConversation(conversation);
    if (message && state.support.activeId === message.conversationId) {
      if (!state.support.messages.some((m) => m.id === message.id)) {
        state.support.messages.push(message);
        if (state.tab === 'support') renderSupportMessages();
      }
      /* Đang mở đúng hội thoại -> đánh dấu đã đọc */
      if (message.senderKind === 'user' && state.tab === 'support') markSupportRead(message.conversationId);
    }
    if (message && message.senderKind === 'user') {
      toast('💬 Tin nhắn mới từ ' + ((conversation && conversation.customerName) || 'khách hàng'));
    }
    renderSupportBadge();
    if (state.tab === 'support') renderSupportList();
  });

  socket.on('support:unread', (summary) => {
    state.support.unread = (summary && summary.unread) || 0;
    renderSupportBadge();
  });

  socket.on('support:conversation', (conversation) => {
    upsertConversation(conversation);
    if (state.tab === 'support') renderSupportList();
  });

  socket.on('support:read', ({ conversationId, by }) => {
    if (by !== 'admin') return;
    const c = state.support.conversations.find((x) => x.id === conversationId);
    if (c) c.unreadForAdmin = 0;
    state.support.unread = state.support.conversations.reduce((s, x) => s + (x.unreadForAdmin || 0), 0);
    renderSupportBadge();
    if (state.tab === 'support') renderSupportList();
  });
}

/* Polling dự phòng: chỉ chạy khi WebSocket không kết nối được */
function startPolling() {
  if (state.pollTimer) return;
  state.pollTimer = setInterval(async () => {
    if (state.connected) { clearInterval(state.pollTimer); state.pollTimer = null; return; }
    try { await refresh(true); } catch (_) { /* im lặng */ }
  }, 5000);
}

function renderLive() {
  const el = $('liveBadge');
  if (!el) return;
  el.className = 'live' + (state.connected ? '' : ' off');
  el.innerHTML = '<i></i>' + (state.connected ? 'Đồng bộ trực tiếp' : 'Đang kết nối lại…');
}
/* ------------------------------ Nạp dữ liệu ------------------------------ */
async function refresh(quiet) {
  try {
    const admin = currentAdmin();
    const perms = {
      superadmin: ['orders', 'products', 'customers'],
      orders: ['orders', 'customers'],
      catalog: ['products']
    }[admin.role] || [];

    const jobs = [];
    if (perms.includes('orders')) {
      jobs.push(api('/admin/orders?status=' + encodeURIComponent(state.orderFilter || '') +
        '&from=' + encodeURIComponent(state.orderFrom || '') +
        '&to=' + encodeURIComponent(state.orderTo || '')).then((d) => { state.orders = d; }));
    }
    if (perms.includes('products')) {
      jobs.push(api('/admin/products').then((d) => { state.products = d; }));
    }
    if (perms.includes('customers')) {
      jobs.push(api('/admin/customers').then((d) => { state.customers = d; }));
    }
    /* Hỗ trợ: nạp danh sách hội thoại cho badge trên menu */
    jobs.push(api('/admin/support/conversations?q=' + encodeURIComponent(state.support.q || ''))
      .then((d) => {
        state.support.conversations = d;
        state.support.unread = d.reduce((s, c) => s + (c.unreadForAdmin || 0), 0);
      })
      .catch(() => { /* role không có quyền -> bỏ qua */ }));
    if (!state.categories.length) {
      jobs.push(api('/categories').then((d) => { state.categories = d; }));
    }
    await Promise.all(jobs);
    renderNavBadge();
    render();
  } catch (ex) {
    if (!quiet) toast(ex.message);
  }
}

function renderNavBadge() {
  const n = state.orders.filter((o) => o.status === 'pending').length;
  const el = $('navOrders');
  if (!el) return;
  el.style.display = n ? '' : 'none';
  el.textContent = n;
}

/* Badge tin nhắn hỗ trợ chưa đọc (hiện trên menu "Hỗ trợ") */
function renderSupportBadge() {
  const el = $('navSupport');
  if (!el) return;
  const n = state.support.unread || 0;
  el.style.display = n ? '' : 'none';
  el.textContent = n > 99 ? '99+' : n;
}

/* ------------------------------ Điều phối khung nhìn ------------------------------ */
function render() {
  const box = $('main');
  if (state.tab === 'dashboard') box.innerHTML = viewDashboard();
  else if (state.tab === 'orders') box.innerHTML = viewOrders();
  else if (state.tab === 'products') box.innerHTML = viewProducts();
  else if (state.tab === 'support') {
    box.innerHTML = viewSupport();
    /* Dựng lại khung chat -> phải gắn lại phím Enter cho ô nhập */
    bindSupportInput();
    const spBody = $('spBody');
    if (spBody) spBody.scrollTop = spBody.scrollHeight;
  }
  else box.innerHTML = viewCustomers();
  renderLive();
  renderSupportBadge();
}

const head = (title, sub) =>
  `<div class="head"><div><h1>${title}</h1><p>${sub}</p></div>
     <span class="live" id="liveBadge"><i></i>Đang kết nối…</span></div>`;

const pill = (status) =>
  `<span class="pill ${status}">${esc(STATUS_LABEL[status] || status)}</span>`;

/* ------------------------------ Tổng quan ------------------------------ */
function viewDashboard() {
  const now = new Date();
  const today = now.toDateString();
  const afterNoon = now.getHours() >= 12;

  const isTodayOrder = (o) => new Date(o.createdAt).toDateString() === today;
  const isFinished = (o) => o.status === 'delivered' || o.status === 'rejected';

  /* Chỉ hiển thị đơn của hôm nay, PLUS đơn chưa kết thúc từ các ngày trước */
  const todayOrders = state.orders.filter((o) => isTodayOrder(o) || !isFinished(o));

  const valid = todayOrders.filter((o) => o.status !== 'rejected');
  const revenue = (list) => list.reduce((s, o) => s + Number(o.totalAmount || 0), 0);
  const revToday = revenue(valid);
  const pending = todayOrders.filter((o) => o.status === 'pending');
  const lowStock = state.products.filter((p) => p.stock <= 5 && p.status === 'active');

  /* Sau 12h PM chỉ hiện đơn chưa kết thúc; qua ngày chỉ hiện đơn chưa kết thúc */
  const displayPending = todayOrders.filter((o) =>
    afterNoon || isFinished(o) ? !isFinished(o) : true
  );

  const stat = (k, v, s, cls) =>
    `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div>
       <div class="s ${cls || ''}">${s}</div></div>`;

  return head('Tổng quan', 'Số liệu đọc trực tiếp từ CSDL, cập nhật theo thời gian thực.') +
    `<div class="stats">
      ${stat('Doanh thu hôm nay', money(revToday), 'Không tính đơn đã huỷ')}
      ${stat('Đơn chờ duyệt', pending.length + ' đơn', pending.length ? 'Cần xử lý' : 'Đã xử lý hết', pending.length ? 'down' : 'up')}
      ${stat('Tổng đơn hàng', state.orders.length, 'Toàn bộ hệ thống')}
      ${stat('Khách hàng', state.customers.length, 'Tài khoản đã đăng ký')}
    </div>
    <div class="panel">
      <h2>Đơn mới cần duyệt</h2>
      ${displayPending.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Mã đơn</th><th>Khách</th><th>Sản phẩm</th><th>Tổng</th><th></th></tr></thead>
        <tbody>${displayPending.slice(0, 6).map((o) => `<tr>
          <td class="mono">${esc(o.code)}</td>
          <td>${esc(o.customerName)}<br><span class="muted">${esc(o.customerPhone)}</span></td>
          <td>${o.items.map((i) => esc(i.productName) + ' ×' + i.quantity).join('<br>')}</td>
          <td><b>${money(o.totalAmount)}</b></td>
          <td class="actions">
            <button class="btn sm ok" onclick="changeStatus(${o.id},'approved')">Duyệt</button>
            <button class="btn sm danger" onclick="rejectOrder(${o.id})">Từ chối</button>
          </td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">Không có đơn nào chờ duyệt.</div>'}
    </div>
    <div class="panel">
      <h2>Cảnh báo tồn kho</h2>
      ${lowStock.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Sản phẩm</th><th>Tồn kho</th><th>Trạng thái</th></tr></thead>
        <tbody>${lowStock.map((p) => `<tr>
          <td>${esc(p.name)}</td>
          <td class="${p.stock === 0 ? 'stock-out' : 'stock-low'}">${p.stock} máy</td>
          <td>${p.stock === 0 ? 'Hết hàng' : 'Sắp hết'}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">Tất cả sản phẩm còn đủ tồn kho.</div>'}
    </div>`;
}
/* ------------------------------ Đơn hàng ------------------------------ */
function viewOrders() {
  const now = new Date();
  const today = now.toDateString();
  const afterNoon = now.getHours() >= 12;

  const isTodayOrder = (o) => new Date(o.createdAt).toDateString() === today;
  const isFinished = (o) => o.status === 'delivered' || o.status === 'rejected';

  /* Chỉ lấy đơn của hôm nay, PLUS đơn chưa kết thúc từ các ngày trước */
  const todayOrders = state.orders.filter((o) => isTodayOrder(o) || !isFinished(o));

  const tabs = [['', 'Tất cả']].concat(Object.keys(STATUS_LABEL).map((k) => [k, STATUS_LABEL[k]]));
  const list = todayOrders.filter((o) => {
    if (state.orderFilter && o.status !== state.orderFilter) return false;
    if (state.orderFrom && new Date(o.createdAt).toISOString().slice(0, 10) < state.orderFrom) return false;
    if (state.orderTo && new Date(o.createdAt).toISOString().slice(0, 10) > state.orderTo) return false;
    /* Sau 12h PM: ẩn đơn đã hoàn thành/hủy */
    if (afterNoon && isFinished(o)) return false;
    return true;
  });
  const hasDateFilter = state.orderFrom || state.orderTo;

  return head('Đơn hàng', 'Đơn khách vừa đặt xuất hiện ngay tại đây — không cần tải lại trang.') +
    `<div class="panel">
      <div class="toolbar">
        ${tabs.map(([k, label]) => {
          const n = k ? state.orders.filter((o) => o.status === k).length : state.orders.length;
          return `<button class="btn sm ${state.orderFilter === k ? '' : 'ghost'}"
            onclick="setOrderFilter('${k}')">${label} (${n})</button>`;
        }).join('')}
        <div class="daterange">
          <label style="font-size:12px;color:var(--muted);white-space:nowrap">Từ ngày</label>
          <input type="date" value="${esc(state.orderFrom)}" onchange="setOrderDate('from', this.value)">
          <label style="font-size:12px;color:var(--muted);white-space:nowrap;margin-left:8px">đến ngày</label>
          <input type="date" value="${esc(state.orderTo)}" onchange="setOrderDate('to', this.value)">
          ${hasDateFilter ? `<button class="btn sm ghost" onclick="clearOrderDate()">Xoá lọc ngày</button>` : ''}
        </div>
      </div>
      ${list.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Mã đơn</th><th>Khách hàng</th><th>Sản phẩm</th><th>Tổng tiền</th>
          <th>Ngày đặt</th><th>Trạng thái</th><th>Xử lý</th></tr></thead>
        <tbody>${list.map((o) => `<tr>
          <td class="mono">${esc(o.code)}</td>
          <td>${esc(o.customerName)}<br><span class="muted">${esc(o.customerPhone)}</span></td>
          <td>${o.items.map((i) => esc(i.productName) + ' ×' + i.quantity).join('<br>')}</td>
          <td><b>${money(o.totalAmount)}</b></td>
          <td>${fmtDate(o.createdAt)}</td>
          <td>${pill(o.status)}</td>
          <td class="actions">${orderActions(o)} <button class="btn sm ghost" onclick="viewOrderDetail(${o.id})">Chi tiết</button></td>
        </tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">Không có đơn hàng nào phù hợp.</div>'}
    </div>`;
}

async function viewOrderDetail(id) {
  const order = state.orders.find((o) => o.id === id);
  if (!order) {
    try {
      const o = await api('/admin/orders/' + id);
      showOrderDetail(o);
    } catch (ex) { toast(ex.message); }
    return;
  }
  showOrderDetail(order);
}

function showOrderDetail(o) {
  const items = (o.items || []).map((i) => `
    <tr>
      <td>${esc(i.productName)}</td>
      <td class="muted">${esc(i.memory)}${i.color ? ' · ' + esc(i.color) : ''}</td>
      <td style="text-align:right">${money(i.unitPrice)}</td>
      <td style="text-align:right">${i.quantity}</td>
      <td style="text-align:right"><b>${money(i.unitPrice * i.quantity)}</b></td>
    </tr>`).join('');

  const paymentLabel = {
    cod: 'Thanh toán khi nhận hàng (COD)',
    deposit: 'Đặt cọc 50% chuyển khoản',
    bank: 'Chuyển khoản ngân hàng',
    momo: 'Ví MoMo',
    vnpay: 'VNPAY QR',
    zalopay: 'ZaloPay',
    card: 'Thẻ ATM / tín dụng Napas',
    store: 'Nhận tại siêu thị'
  }[o.paymentMethod] || o.paymentMethod;

  $('dlgTitle').firstChild.textContent = 'Chi tiết đơn #' + esc(o.code);
  $('dlgBody').innerHTML = `
    <div class="field" style="margin-bottom:14px">
      <div class="kv">
        <div><span>Mã đơn</span><span class="mono"><b>#${esc(o.code)}</b></span></div>
        <div><span>Ngày đặt</span><span>${fmtDate(o.createdAt)}</span></div>
        <div><span>Khách hàng</span><span>${esc(o.customerName)}</span></div>
        <div><span>Số điện thoại</span><span>${esc(o.customerPhone)}</span></div>
        <div><span>Email</span><span>${esc(o.customerEmail || '—')}</span></div>
        <div><span>Giao đến</span><span>${esc(o.shippingAddress || '—')}</span></div>
        <div><span>Phương thức</span><span>${esc(paymentLabel)}</span></div>
        <div><span>Trạng thái</span><span>${pill(o.status)}</span></div>
        <div><span>Tổng thanh toán</span><span style="color:var(--red);font-weight:800">${money(o.totalAmount)}</span></div>
      </div>
    </div>
    <div class="field" style="margin-bottom:10px">
      <label style="display:block;font-size:12px;font-weight:700;color:var(--muted);margin-bottom:6px">Sản phẩm trong đơn</label>
      <table style="width:100;border-collapse:collapse">
        <thead>
          <tr><th style="text-align:left">Tên sản phẩm</th><th style="text-align:left">Biến thể</th>
              <th style="text-align:right">Giá</th><th style="text-align:right">SL</th>
              <th style="text-align:right">Thành tiền</th></tr>
        </thead>
        <tbody>${items}</tbody>
      </table>
    </div>
    ${o.note ? `<div class="field" style="margin-bottom:10px"><label style="display:block;font-size:12px;font-weight:700;color:var(--muted);margin-bottom:6px">Ghi chú</label><div style="font-size:13px;color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:10px">${esc(o.note)}</div></div>` : ''}
  `;
  $('dlgFoot').innerHTML = `<button class="btn ghost" onclick="closeDialog()">Đóng</button>`;
  $('overlay').classList.add('open');
}

function orderActions(o) {
  const btn = (status, label, cls) =>
    `<button class="btn sm ${cls}" onclick="changeStatus(${o.id},'${status}')">${label}</button>`;
  if (o.status === 'pending') {
    return btn('approved', 'Duyệt', 'ok') + btn('rejected', 'Từ chối', 'danger');
  }
  if (o.status === 'approved') return btn('shipping', 'Giao hàng', '') + btn('rejected', 'Huỷ', 'danger');
  if (o.status === 'shipping') return btn('delivered', 'Đã giao', 'ok');
  return '<span class="muted" style="font-size:12px">Đã kết thúc</span>';
}

function setOrderFilter(k) {
  state.orderFilter = k;
  render();
}

function setOrderDate(field, value) {
  state[field] = value;
  render();
}

function clearOrderDate() {
  state.orderFrom = '';
  state.orderTo = '';
  render();
}


async function changeStatus(id, status) {
  const order = state.orders.find((o) => o.id === id);
  const label = STATUS_LABEL[status] || status;
  if (status === 'rejected') return rejectOrder(id);
  if (!confirm(`Chuyển đơn ${order ? order.code : id} sang "${label}"?`)) return;
  try {
    const updated = await api(`/admin/orders/${id}/status`, { method: 'PUT', body: { status } });
    const i = state.orders.findIndex((o) => o.id === id);
    if (i >= 0) state.orders[i] = updated;
    toast(`Đơn ${updated.code} → ${label}`);
    render();
  } catch (ex) { toast(ex.message); }
}

async function rejectOrder(id) {
  const order = state.orders.find((o) => o.id === id);
  const reason = prompt(`Lý do từ chối đơn ${order ? order.code : id} (không bắt buộc):`);
  if (reason === null) return;
  try {
    const updated = await api(`/admin/orders/${id}/status`, {
      method: 'PUT', body: { status: 'rejected', note: reason }
    });
    const i = state.orders.findIndex((o) => o.id === id);
    if (i >= 0) state.orders[i] = updated;
    toast(`Đã huỷ đơn ${updated.code} — tồn kho đã được cộng trả.`);
    render();
    /* Tồn kho đổi -> nạp lại để dashboard hiển thị đúng */
    if (state.products.length) {
      api('/admin/products').then((d) => { state.products = d; });
    }
  } catch (ex) { toast(ex.message); }
}
/* ------------------------------ Sản phẩm ------------------------------ */
function viewProducts() {
  const list = state.products;
  const totalVariants = list.reduce((s, p) => s + (p.variants || []).length, 0);

  return head('Sản phẩm & kho', 'Mỗi dòng máy có nhiều biến thể (dung lượng × màu), mỗi biến thể có giá và tồn kho riêng.') +
    `<div class="panel">
      <div class="toolbar">
        <button class="btn" onclick="openProductForm()">+ Thêm sản phẩm</button>
        <span class="count">${list.length} dòng máy · ${totalVariants} biến thể</span>
      </div>
      ${list.length ? list.map((p) => productCard(p)).join('')
        : '<div class="empty">Chưa có sản phẩm nào.</div>'}
    </div>`;
}

function productCard(p) {
  const variants = p.variants || [];
  const active = variants.filter((v) => v.status === 'active');
  const stock = active.reduce((s, v) => s + v.stock, 0);

  const rows = variants.map((v) => `<tr>
    <td>${esc(v.memory)}</td>
    <td>${esc(v.color) || '<span class="muted">—</span>'}</td>
    <td><input class="cell-num" type="number" min="0" step="10000" value="${v.salePrice}"
         onchange="saveVariant(${v.id}, this.value, null)"></td>
    <td class="muted">${money(v.price)}</td>
    <td><input class="cell-num" type="number" min="0" value="${v.stock}"
         onchange="saveVariant(${v.id}, null, this.value)"
         class="${v.stock === 0 ? 'stock-out' : v.stock <= 5 ? 'stock-low' : ''}"></td>
    <td>${v.stock === 0 ? '<span class="pill rejected">Hết hàng</span>'
        : v.stock <= 5 ? '<span class="pill pending">Sắp hết</span>'
        : '<span class="pill delivered">Còn hàng</span>'}</td>
  </tr>`).join('');

  return `<div class="prod-block">
    <div class="prod-head">
      <div>
        <b>${esc(p.name)}</b>
        <span class="muted"> · ${esc(p.brand)} · #${p.id}</span>
        <div class="muted" style="font-size:12px;margin-top:3px">
          ${variants.length} biến thể · tổng ${stock} máy ·
          ${money(p.salePrice)}–${money(p.price)}
        </div>
      </div>
      <div class="actions">
        <span class="pill ${p.status === 'active' ? 'active' : 'hidden'}">
          ${p.status === 'active' ? 'Đang bán' : 'Đã ẩn'}</span>
        <button class="btn sm ghost" onclick="openProductForm(${p.id})">Sửa</button>
        <button class="btn sm danger" onclick="removeProduct(${p.id})">Xoá</button>
      </div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Dung lượng</th><th>Màu</th><th>Giá bán (₫)</th><th>Giá gốc</th>
        <th>Tồn kho</th><th>Trạng thái</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </div>`;
}

/* Sửa nhanh một biến thể — giá hoặc tồn kho */
async function saveVariant(variantId, price, stock) {
  const body = {};
  if (price !== null && price !== undefined) body.salePrice = Number(price);
  if (stock !== null && stock !== undefined) body.stock = Number(stock);

  try {
    const updated = await api('/admin/variants/' + variantId, { method: 'PUT', body });
    const i = state.products.findIndex((p) => p.id === updated.id);
    if (i >= 0) state.products[i] = updated;
    toast('Đã cập nhật. Website khách đã nhận thay đổi.');
    render();
  } catch (ex) {
    toast(ex.message);
    refresh();
  }
}

function openProductForm(id) {
  const p = id ? state.products.find((x) => x.id === id) : null;
  const opts = state.categories.map((c) =>
    `<option value="${c.id}" ${p && p.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  let specsObj = {};
  if (p && p.specs != null) {
    try { specsObj = typeof p.specs === 'string' ? JSON.parse(p.specs) : p.specs; }
    catch (_) { specsObj = {}; }
  }
  const specs = JSON.stringify(specsObj, null, 2) || '{\n  "screen": "",\n  "chip": "",\n  "battery": ""\n}';

  $('dlgTitle').firstChild.textContent = p ? 'Sửa sản phẩm' : 'Thêm sản phẩm';
  $('dlgBody').innerHTML = `
    <div class="field"><label>Tên máy *</label>
      <input id="fName" value="${esc(p ? p.name : '')}" placeholder="iPhone 17 Pro Max"></div>
    <div class="grid2">
      <div class="field"><label>Thương hiệu *</label>
        <input id="fBrand" value="${esc(p ? p.brand : 'Apple')}"></div>
      <div class="field"><label>Danh mục *</label>
        <select id="fCat">${opts}</select></div>
    </div>
    <div class="field"><label>Hình ảnh đại diện</label>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <input id="fImage" value="${esc(p ? p.image : 'images/ip17-den-1.jpg')}" style="flex:1;min-width:200px">
        <label class="btn sm ghost img-file-btn" onclick="document.getElementById('fImageFile').click()" title="Chọn file ảnh từ máy">📁 Chọn file</label>
        <input type="file" id="fImageFile" accept="image/*" style="display:none" onchange="handleFileSelectMain(event)">
      </div>
      <img id="fImagePreview" src="${esc(p ? p.image : 'images/ip17-den-1.jpg')}" style="margin-top:8px;max-width:170px;max-height:130px;border:1px solid var(--line);border-radius:6px;display:${(p && p.image) ? 'block' : 'none'}">
    </div>
    <div class="field">
      <label>Biến thể (dung lượng × màu) *</label>
      <div id="variantRows"></div>
      <button type="button" class="btn sm ghost" style="margin-top:8px" onclick="addVariantRow()">
        + Thêm biến thể</button>
    </div>
    <div class="field"><label>Thông số kỹ thuật</label>
      <textarea id="fSpecs">${esc(specs)}</textarea></div>`;

  /* Nạp sẵn các biến thể hiện */
  variantDraft = p && p.variants && p.variants.length
    ? p.variants.map((v) => {
        let imgs = [];
        try {
          if (v.image) {
            const parsed = JSON.parse(v.image);
            imgs = Array.isArray(parsed) ? parsed.map(String) : [String(v.image)];
          }
        } catch (_) { imgs = v.image ? [String(v.image)] : []; }
        return { ...v, images: imgs };
      })
    : [{ memory: '128GB', color: '', price: 0, salePrice: 0, stock: 0, images: [] }];
  renderVariantRows();

  $('dlgFoot').innerHTML =
    `<button class="btn ghost" onclick="closeDialog()">Huỷ</button>
     <button class="btn" onclick="saveProduct(${p ? p.id : 'null'})">Lưu</button>`;
  $('overlay').classList.add('open');
}

/* Bản nháp biến thể đang sửa trong form */
let variantDraft = [];

function renderVariantRows() {
  const box = $('variantRows');
  if (!box) return;
  box.innerHTML = variantDraft.map((v, i) => `
    <div class="variant-row">
      <!-- Hàng 1: Dung lượng, Màu, Ảnh -->
      <div class="variant-row-top">
        <input placeholder="Dung lượng" value="${esc(v.memory)}" oninput="variantDraft[${i}].memory=this.value">
        <input placeholder="Màu" value="${esc(v.color)}" oninput="variantDraft[${i}].color=this.value">
        <div class="variant-images">
          <div class="image-list" id="imgList-${i}" data-i="${i}">
            ${renderImageInputs(i, v.images || [])}
          </div>
          <button type="button" class="btn sm ghost img-add" onclick="addImage(${i})">+ Thêm ảnh</button>
        </div>
      </div>
      <!-- Hàng 2: Giá bán, Giá gốc, Tồn, Xoá -->
      <div class="variant-row-bottom">
        <input type="number" min="0" placeholder="Giá bán" value="${v.salePrice || ''}"
          oninput="variantDraft[${i}].salePrice=Number(this.value)">
        <input type="number" min="0" placeholder="Giá gốc" value="${v.price || ''}"
          oninput="variantDraft[${i}].price=Number(this.value)">
        <input type="number" min="0" placeholder="Tồn" value="${v.stock || 0}"
          oninput="variantDraft[${i}].stock=Number(this.value)">
        <button type="button" class="btn sm danger" onclick="removeVariantRow(${i})">×</button>
      </div>
    </div>`).join('');
}

/* Vẽ các ô input ảnh của một biến thể (chỉ dùng khi khởi tạo form) */
function renderImageInputs(variantIdx, imgs) {
  return imgs.map((img, j) => `
    <div class="image-item">
      <input data-i="${variantIdx}" data-j="${j}" placeholder="URL ảnh" value="${esc(img)}" oninput="variantDraft[${variantIdx}].images[${j}]=this.value">
      <label class="btn sm ghost img-file-btn" onclick="document.getElementById('fileImg-${variantIdx}-${j}').click()" title="Chọn file ảnh từ máy">📁</label>
      <input type="file" id="fileImg-${variantIdx}-${j}" accept="image/*" style="display:none" onchange="handleFileSelect(event, ${variantIdx}, ${j})">
      <button type="button" class="btn sm danger" onclick="removeImage(${variantIdx},${j})" title="Xoá ảnh">×</button>
    </div>`).join('');
}

/* Thêm một ô ảnh vào cuối danh sách của biến thể, focus ngay vào ô mới */
function addImage(variantIdx) {
  if (!variantDraft[variantIdx].images) variantDraft[variantIdx].images = [];
  variantDraft[variantIdx].images.push('');
  const list = document.getElementById(`imgList-${variantIdx}`);
  if (!list) return;
  const j = variantDraft[variantIdx].images.length - 1;
  const div = document.createElement('div');
  div.className = 'image-item';
  div.innerHTML = `
    <input data-i="${variantIdx}" data-j="${j}" placeholder="URL ảnh" value="" oninput="variantDraft[${variantIdx}].images[${j}]=this.value">
    <label class="btn sm ghost img-file-btn" onclick="document.getElementById('fileImg-${variantIdx}-${j}').click()" title="Chọn file ảnh từ máy">📁</label>
    <input type="file" id="fileImg-${variantIdx}-${j}" accept="image/*" style="display:none" onchange="handleFileSelect(event, ${variantIdx}, ${j})">
    <button type="button" class="btn sm danger" onclick="removeImage(${variantIdx},${j})" title="Xoá ảnh">×</button>`;
  list.appendChild(div);
  const input = div.querySelector('input');
  if (input) input.focus();
}

/* Xoá một ô ảnh và vẽ lại toàn bộ danh sách ảnh của biến thể */
function removeImage(variantIdx, imgIdx) {
  variantDraft[variantIdx].images.splice(imgIdx, 1);
  renderVariantRows();
}

/* Chọn file ảnh từ máy (biến thể): đọc bằng FileReader, điền base64 vào ô ảnh tương ứng và hiển thị preview */
function handleFileSelect(event, variantIdx, imgIdx) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    if (!variantDraft[variantIdx].images) variantDraft[variantIdx].images = [];
    variantDraft[variantIdx].images[imgIdx] = e.target.result;
    renderVariantRows();
    showToast('Đã chọn ảnh từ máy.');
  };
  reader.onerror = () => showToast('Đọc file ảnh thất bại.');
  reader.readAsDataURL(file);
}

/* Chọn file ảnh đại diện: đọc bằng FileReader, điền base64 vào ô fImage và hiển thị preview */
function handleFileSelectMain(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const inp = document.getElementById('fImage');
    if (inp) inp.value = e.target.result;
    const prev = document.getElementById('fImagePreview');
    if (prev) { prev.src = e.target.result; prev.style.display = 'block'; }
    showToast('Đã chọn ảnh đại diện từ máy.');
  };
  reader.onerror = () => showToast('Đọc file ảnh thất bại.');
  reader.readAsDataURL(file);
}

function makeImageOnInput(variantIdx, idx) {
  return function (e) {
    variantDraft[variantIdx].images[idx] = e.target.value;
  };
}

function addVariantRow() {
  variantDraft.push({ memory: '', color: '', price: 0, salePrice: 0, stock: 0 });
  renderVariantRows();
}

function removeVariantRow(i) {
  variantDraft.splice(i, 1);
  renderVariantRows();
}

async function saveProduct(id) {
  let specs;
  try { specs = JSON.parse($('fSpecs').value || '{}'); }
  catch (_) { return toast('Thông số kỹ thuật phải là JSON hợp lệ.'); }

  const variants = variantDraft.filter((v) => v.memory && v.memory.trim());
  if (!variants.length) return toast('Cần ít nhất một biến thể có dung lượng.');

  const body = {
    name: $('fName').value.trim(),
    brand: $('fBrand').value.trim(),
    categoryId: Number($('fCat').value),
    image: $('fImage').value.trim(),
    specs,
    variants: variants.map((v) => ({
      id: v.id,
      memory: v.memory.trim(),
      color: (v.color || '').trim(),
      price: Number(v.price) || Number(v.salePrice) || 0,
      salePrice: Number(v.salePrice) || Number(v.price) || 0,
      stock: Number(v.stock) || 0,
      image: (v.images || []).filter(Boolean).length
        ? JSON.stringify(v.images.filter(Boolean))
        : null
    }))
  };
  if (!body.name || !body.brand) return toast('Vui lòng nhập tên và thương hiệu.');

  try {
    if (id) {
      const updated = await api('/admin/products/' + id, { method: 'PUT', body });
      const i = state.products.findIndex((x) => x.id === id);
      if (i >= 0) state.products[i] = updated;
      toast('Đã cập nhật ' + updated.name);
    } else {
      const created = await api('/admin/products', { method: 'POST', body });
      state.products.unshift(created);
      toast('Đã thêm ' + created.name);
    }
    closeDialog();
    render();
  } catch (ex) { toast(ex.message); }
}

async function removeProduct(id) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  if (!confirm(`Xoá sản phẩm "${p.name}"?`)) return;
  try {
    const r = await api('/admin/products/' + id, { method: 'DELETE' });
    state.products = state.products.filter((x) => x.id !== id);
    toast(r.softDeleted
      ? 'Sản phẩm đã có trong đơn hàng nên chỉ bị ẩn khỏi website.'
      : 'Đã xoá ' + p.name);
    render();
  } catch (ex) { toast(ex.message); }
}
/* ------------------------------ Khách hàng ------------------------------ */
function viewCustomers() {
  const list = state.customers;
  return head('Khách hàng', 'Tài khoản đăng ký từ website hiện tại đây ngay khi khách hoàn tất đăng ký.') +
    `<div class="panel">
      <div class="toolbar">
        <input type="search" placeholder="Tìm theo tên / email / số điện thoại"
               value="${esc(state.search.customers)}"
               oninput="state.search.customers=this.value;renderCustomersTable()">
        <span class="count">${list.length} khách hàng</span>
      </div>
      <div id="custTable">${customersTable()}</div>
    </div>`;
}

function customersTable() {
  const q = state.search.customers.trim().toLowerCase();
  const list = state.customers.filter((u) => !q ||
    u.fullName.toLowerCase().includes(q) ||
    u.email.toLowerCase().includes(q) ||
    u.phone.includes(q));

  if (!list.length) return '<div class="empty">Không tìm thấy khách hàng phù hợp.</div>';

  return `<div class="table-wrap"><table>
    <thead><tr><th>Họ tên</th><th>Email</th><th>Số điện thoại</th><th>Địa chỉ</th>
      <th>Đơn</th><th>Chi tiêu</th><th>Ngày tạo</th><th>Trạng thái</th><th></th></tr></thead>
    <tbody>${list.map((u) => `<tr>
      <td><b>${esc(u.fullName)}</b></td>
      <td>${esc(u.email)}</td>
      <td>${esc(u.phone)}</td>
      <td style="max-width:220px">${esc(u.address) || '<span class="muted">—</span>'}</td>
      <td>${u.orderCount}</td>
      <td>${money(u.totalSpent)}</td>
      <td>${fmtDate(u.createdAt)}</td>
      <td><span class="pill ${u.status}">${u.status === 'active' ? 'Hoạt động' : 'Đã khóa'}</span></td>
      <td class="actions">
        <button class="btn sm ${u.status === 'active' ? 'danger' : 'ok'}"
          onclick="toggleCustomer(${u.id},'${u.status}')">
          ${u.status === 'active' ? 'Khóa' : 'Mở khóa'}</button>
      </td></tr>`).join('')}</tbody></table></div>`;
}

function renderCustomersTable() {
  const box = $('custTable');
  if (box) box.innerHTML = customersTable();
}

async function toggleCustomer(id, current) {
  const next = current === 'active' ? 'locked' : 'active';
  const user = state.customers.find((u) => u.id === id);
  const verb = next === 'locked' ? 'khóa' : 'mở khóa';
  if (!confirm(`${verb[0].toUpperCase() + verb.slice(1)} tài khoản của ${user ? user.fullName : id}?`)) return;
  try {
    const updated = await api(`/admin/customers/${id}/status`, { method: 'PUT', body: { status: next } });
    const i = state.customers.findIndex((u) => u.id === id);
    if (i >= 0) state.customers[i] = updated;
    toast(`Đã ${verb} tài khoản ${updated.fullName}.`);
    render();
  } catch (ex) { toast(ex.message); }
}

/* ------------------------------ Hỗ trợ trực tuyến ------------------------------ */
function viewSupport() {
  return head('Hỗ trợ trực tuyến', 'Nhắn tin trực tiếp với khách hàng. Tin nhắn được lưu lại trong CSDL.') +
    `<div class="sp-layout">
      <div class="sp-list">
        <div class="sp-search">
          <input type="search" placeholder="Tìm theo tên / email / số điện thoại"
                 value="${esc(state.support.q)}"
                 oninput="state.support.q=this.value;refreshSupportList()">
        </div>
        <div class="sp-convs" id="spConvs">${supportConvList()}</div>
      </div>
      <div class="sp-chat" id="spChat">${supportChatPane()}</div>
    </div>`;
}

function supportConvList() {
  const q = (state.support.q || '').trim().toLowerCase();
  const list = state.support.conversations.filter((c) => !q ||
    String(c.customerName || '').toLowerCase().includes(q) ||
    String(c.customerEmail || '').toLowerCase().includes(q) ||
    String(c.customerPhone || '').includes(q));

  if (!list.length) return '<div class="sp-empty">Chưa có hội thoại nào.</div>';

  return list.map((c) => {
    const unread = c.unreadForAdmin > 0;
    const initial = String(c.customerName || '?').trim().charAt(0).toUpperCase();
    const preview = c.lastMessage
      ? (c.lastSender === 'admin' ? 'Bạn: ' : '') + c.lastMessage
      : 'Chưa có tin nhắn';
    return `<div class="sp-conv ${unread ? 'unread' : ''} ${c.id === state.support.activeId ? 'active' : ''}"
                 onclick="openSupportConv(${c.id})">
      <div class="av">${esc(initial)}</div>
      <div class="meta">
        <b>${esc(c.customerName || 'Khách #' + c.userId)}</b>
        <small>${esc(preview)}</small>
      </div>
      <div class="rt">
        ${c.lastMessageAt ? esc(fmtDate(c.lastMessageAt)) : ''}
        ${unread ? `<div class="dot">${c.unreadForAdmin}</div>` : ''}
      </div>
    </div>`;
  }).join('');
}

function renderSupportList() {
  const el = $('spConvs');
  if (el) el.innerHTML = supportConvList();
}

function supportChatPane() {
  const conv = state.support.conversations.find((c) => c.id === state.support.activeId);
  if (!conv) {
    return `<div class="sp-empty" style="margin:auto"><b>Chọn một hội thoại</b>
      Tin nhắn của khách từ website sẽ xuất hiện ở cột bên trái.</div>`;
  }

  const statusPill = conv.status === 'open'
    ? '<span class="pill approved">Đang mở</span>'
    : '<span class="pill rejected">Đã đóng</span>';

  return `<div class="sp-chat-head">
      <div class="who">
        <b>${esc(conv.customerName || 'Khách #' + conv.userId)}</b>
        <small>${esc(conv.customerPhone || '')}${conv.customerEmail ? ' · ' + esc(conv.customerEmail) : ''}</small>
      </div>
      ${statusPill}
      <div class="sp-actions">
        <button class="btn sm ghost" onclick="toggleSupportStatus(${conv.id},'${conv.status}')">
          ${conv.status === 'open' ? 'Đóng hội thoại' : 'Mở lại'}
        </button>
      </div>
    </div>
    <div class="sp-body" id="spBody">${supportMessages()}</div>
    <div class="sp-foot">
      <textarea id="spInput" rows="1" placeholder="Nhập trả lời cho khách… (Enter để gửi)"></textarea>
      <button class="btn" type="button" onclick="sendSupportReply()">Gửi</button>
    </div>`;
}

function supportMessages() {
  const msgs = state.support.messages || [];
  if (!msgs.length) {
    return '<div class="sp-empty" style="margin:auto">Chưa có tin nhắn. Hãy gửi lời chào để bắt đầu.</div>';
  }
  return msgs.map((m) => {
    const mine = m.senderKind === 'admin';
    return `<div class="sp-msg ${mine ? 'admin' : 'user'}">
      ${mine ? '' : `<span class="w">${esc(m.senderName || 'Khách hàng')}</span>`}
      ${esc(m.body)}
      <span class="m">${fmtDate(m.createdAt)}</span>
    </div>`;
  }).join('');
}

function renderSupportMessages() {
  const body = $('spBody');
  if (!body) return;
  body.innerHTML = supportMessages();
  body.scrollTop = body.scrollHeight;
}

async function refreshSupportList() {
  try {
    const list = await api('/admin/support/conversations?q=' + encodeURIComponent(state.support.q || ''));
    state.support.conversations = list;
    state.support.unread = list.reduce((s, c) => s + (c.unreadForAdmin || 0), 0);
    renderSupportBadge();
    renderSupportList();
  } catch (_) { /* im lặng */ }
}

async function openSupportConv(id) {
  state.support.activeId = id;
  renderSupportList();
  /* Vẽ khung chat trước, sau đó nạp tin nhắn */
  const chat = $('spChat');
  if (chat) chat.innerHTML = supportChatPane();
  bindSupportInput();
  try {
    const conv = await api('/admin/support/conversations/' + id);
    if (state.support.activeId !== id) return; // người dùng đã chuyển hội thoại khác
    state.support.messages = conv.messages || [];
    upsertConversation(conv);
    renderSupportList();
    renderSupportMessages();
    if (conv.unreadForAdmin > 0) await markSupportRead(id);
  } catch (ex) {
    toast(ex.message);
  }
}

async function markSupportRead(id) {
  try {
    const conv = await api('/admin/support/conversations/' + id + '/read', { method: 'POST' });
    const i = state.support.conversations.findIndex((c) => c.id === id);
    if (i >= 0) state.support.conversations[i] = conv;
    state.support.unread = state.support.conversations.reduce((s, c) => s + (c.unreadForAdmin || 0), 0);
    renderSupportBadge();
    renderSupportList();
  } catch (_) { /* im lặng */ }
}

function upsertConversation(conv) {
  const i = state.support.conversations.findIndex((c) => c.id === conv.id);
  if (i >= 0) state.support.conversations[i] = Object.assign({}, state.support.conversations[i], conv);
  else state.support.conversations.unshift(conv);
  state.support.unread = state.support.conversations.reduce((s, c) => s + (c.unreadForAdmin || 0), 0);
}

function bindSupportInput() {
  const input = $('spInput');
  if (!input || input.dataset.bound) return;
  input.dataset.bound = '1';
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendSupportReply(); }
  });
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 110) + 'px';
  });
  setTimeout(() => input.focus(), 30);
}

async function sendSupportReply() {
  const input = $('spInput');
  const id = state.support.activeId;
  if (!input || !id) return;
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  input.style.height = 'auto';
  try {
    const msg = await api('/admin/support/conversations/' + id + '/messages', {
      method: 'POST', body: { body: text }
    });
    if (!state.support.messages.some((m) => m.id === msg.id)) {
      state.support.messages.push(msg);
      renderSupportMessages();
    }
    refreshSupportList();
  } catch (ex) {
    toast(ex.message);
    input.value = text;
  }
}

async function toggleSupportStatus(id, current) {
  const next = current === 'open' ? 'closed' : 'open';
  try {
    const conv = await api('/admin/support/conversations/' + id + '/status', {
      method: 'PUT', body: { status: next }
    });
    upsertConversation(conv);
    renderSupportList();
    const chat = $('spChat');
    if (chat) { chat.innerHTML = supportChatPane(); bindSupportInput(); }
    toast(next === 'closed' ? 'Đã đóng hội thoại.' : 'Đã mở lại hội thoại.');
  } catch (ex) { toast(ex.message); }
}

/* ------------------------------ Modal ------------------------------ */
function closeDialog() {
  $('overlay').classList.remove('open');
}

/* ------------------------------ Khởi động ------------------------------ */
$('loginForm').addEventListener('submit', doLogin);
$('overlay').addEventListener('click', (e) => { if (e.target === $('overlay')) closeDialog(); });

if (token() && currentAdmin()) bootApp();
