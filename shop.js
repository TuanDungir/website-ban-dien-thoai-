/* Lưu trữ giỏ hàng, địa chỉ và đơn hàng cho luồng mua hàng (demo, localStorage).
   Dùng chung cho index.html, product.html, checkout.html và order.html. */

const TGDD_CART_KEY = 'tgdd_cart';

/* ---------- Giỏ hàng ---------- */
function tgddCart() {
  try {
    const list = JSON.parse(localStorage.getItem(TGDD_CART_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}

function tgddSaveCart(list) {
  try { localStorage.setItem(TGDD_CART_KEY, JSON.stringify(list)); } catch (e) {}
  tgddRenderCartCount();
}

/* Một dòng giỏ hàng được xác định bởi sản phẩm + dung lượng + màu */
function tgddCartLineId(p) {
  return p.productId + '|' + p.mem + '|' + (p.color || '');
}

function tgddCartAdd(item, qty) {
  if (window.TG && TG.productList && TG.variantStock) {
    const product = TG.productList().find((p) => String(p.id) === String(item.productId));
    if (product && TG.variantStock(product, item.mem, item.color) === 0) {
      if (typeof showToast === 'function') showToast('Sản phẩm này hiện đã hết hàng.');
      return null;
    }
  }

  const list = tgddCart();
  const id = tgddCartLineId(item);
  const amount = Number.isFinite(Number(qty))
    ? Math.max(1, Math.min(99, Math.trunc(Number(qty) || 1)))
    : 1;
  const found = list.find((x) => tgddCartLineId(x) === id);
  if (found) found.qty = Math.min(99, (Number(found.qty) || 0) + amount);
  else list.push(Object.assign({}, item, { qty: amount }));
  tgddSaveCart(list);
  return list;
}

function tgddCartSetQty(lineId, qty) {
  const list = tgddCart();
  const item = list.find((x) => tgddCartLineId(x) === lineId);
  if (!item) return;
  item.qty = Math.max(1, Math.min(99, qty));
  tgddSaveCart(list);
}

function tgddCartRemove(lineId) {
  tgddSaveCart(tgddCart().filter((x) => tgddCartLineId(x) !== lineId));
}

function tgddCartClear() {
  tgddSaveCart([]);
}

/* Số lượng sản phẩm (không phải số dòng) để hiện trên header */
function tgddCartCount() {
  return tgddCart().reduce((n, x) => n + x.qty, 0);
}

function tgddRenderCartCount() {
  document.querySelectorAll('[data-cart-count]').forEach((el) => {
    el.textContent = '(' + tgddCartCount() + ')';
  });
}

/* ---------- Modal giỏ hàng (popup khi thêm vào giỏ) ---------- */
function tgddCartOpen() {
  const m = document.getElementById('cartModal');
  if (m) m.classList.add('open');
  tgddCartRender();
}

function tgddCartClose() {
  const m = document.getElementById('cartModal');
  if (m) m.classList.remove('open');
}

function tgddCartRender() {
  const box = document.getElementById('cartList');
  const totalEl = document.getElementById('cartTotal');
  if (!box) return;
  const list = tgddCart();
  if (!list.length) {
    box.innerHTML = '<div class="cart-empty"><div>🛒</div><div>Giỏ hàng đang trống</div><p style="color:var(--muted);font-size:13px;margin:6px 0 0">Thêm sản phẩm để tiếp tục mua sắm.</p></div>';
    if (totalEl) totalEl.textContent = '0₫';
    return;
  }
  let total = 0;
  const allChecked = list.every((l) => co && co.selected && co.selected[tgddCartLineId(l)]);
  const rows = list.map((l) => {
    const lineId = tgddCartLineId(l);
    const checked = (co && co.selected && co.selected[lineId]) !== undefined ? co.selected[lineId] : true;
    const lineTotal = Number(l.price || 0) * Number(l.qty || 1);
    if (checked) total += lineTotal;
    const img = l.img || '';
    return '<div class="cart-row">' +
      '<input type="checkbox" ' + (checked ? 'checked' : '') + ' onchange="tgddCartToggleLine(\'' + tgddEsc(lineId) + '\')" aria-label="Chọn ' + tgddEsc(l.name || 'Sản phẩm') + '">' +
      (img ? '<div class="thumb"><img src="' + tgddEsc(img) + '" alt=""></div>' : '<div class="thumb">📦</div>') +
      '<div class="info">' +
      '<div class="name">' + tgddEsc(l.name || 'Sản phẩm') + '</div>' +
      '<div class="var">' + tgddEsc(l.mem || '') + (l.color ? ' · ' + tgddEsc(l.color) : '') + '</div>' +
      '</div>' +
      '<div class="price">' + tgddMoney(lineTotal) + '</div>' +
      '<div>' +
      '<div class="qty"><button type="button" onclick="tgddCartSetQtyLine(\'' + tgddEsc(lineId) + '\',-1)">−</button>' +
      '<span>' + (l.qty || 1) + '</span>' +
      '<button type="button" onclick="tgddCartSetQtyLine(\'' + tgddEsc(lineId) + '\',1)">+</button></div>' +
      '<button class="rm" onclick="tgddCartRemoveLine(\'' + tgddEsc(lineId) + '\')">Xoá</button>' +
      '</div>' +
      '</div>';
  }).join('');
  box.innerHTML = '<label class="consent-check" style="border:0;padding:0 0 10px"><input type="checkbox" ' + (allChecked ? 'checked' : '') + ' onchange="tgddCartToggleAll(this.checked)"><span><b>Chọn tất cả</b></span></label>' +
    '<div class="cart-list">' + rows + '</div>';
  if (totalEl) totalEl.textContent = tgddMoney(total);
}

function tgddCartToggleLine(lineId) {
  if (!co) co = {};
  if (!co.selected) co.selected = {};
  if (co.selected[lineId]) delete co.selected[lineId];
  else co.selected[lineId] = true;
  tgddCartRender();
  tgddRenderCartCount();
}

function tgddCartToggleAll(on) {
  if (!co) co = {};
  if (!co.selected) co.selected = {};
  tgddCart().forEach((l) => {
    const id = tgddCartLineId(l);
    if (on) co.selected[id] = true; else delete co.selected[id];
  });
  tgddCartRender();
  tgddRenderCartCount();
}

function tgddCartSetQtyLine(lineId, delta) {
  tgddCartSetQty(lineId, (tgddCart().find((x) => tgddCartLineId(x) === lineId) || {}).qty || 1 + delta);
  tgddCartRender();
  tgddRenderCartCount();
}

function tgddCartRemoveLine(lineId) {
  tgddCartRemove(lineId);
  if (co && co.selected) delete co.selected[lineId];
  tgddCartRender();
  tgddRenderCartCount();
}

/* ---------- Địa chỉ nhận hàng (lưu trong tài khoản) ---------- */
function tgddUserUpdate(fn) {
  const user = tgddCurrentUser();
  if (!user) return false;
  const list = tgddUsers();
  const target = list.find((u) => u.id === user.id);
  if (!target) return false;
  fn(target);
  tgddSaveUsers(list);
  return true;
}

function tgddAddresses() {
  const user = tgddCurrentUser();
  return (user && user.addresses) ? user.addresses : [];
}

function tgddDefaultAddress() {
  const list = tgddAddresses();
  return list.find((a) => a.default) || list[0] || null;
}

function tgddAddressText(a) {
  if (!a) return '';
  return [a.street, a.ward, a.province].filter(Boolean).join(', ');
}

/* Thêm hoặc cập nhật địa chỉ; trả về id địa chỉ sau khi lưu */
function tgddAddressSave(addr) {
  const id = addr.id || ('ad' + Date.now() + Math.floor(Math.random() * 1000));
  tgddUserUpdate((user) => {
    user.addresses = user.addresses || [];
    const idx = user.addresses.findIndex((a) => a.id === id);
    const record = Object.assign({}, addr, { id });
    if (idx >= 0) user.addresses[idx] = record;
    else user.addresses.push(record);
    /* Chỉ một địa chỉ mặc định tại một thời điểm */
    if (record.default || user.addresses.length === 1) {
      user.addresses.forEach((a) => { a.default = a.id === id; });
    }
  });
  return id;
}

function tgddAddressDelete(id) {
  tgddUserUpdate((user) => {
    const wasDefault = (user.addresses || []).some((a) => a.id === id && a.default);
    user.addresses = (user.addresses || []).filter((a) => a.id !== id);
    if (wasDefault && user.addresses.length) user.addresses[0].default = true;
  });
}

/* ---------- Đơn hàng ---------- */
/* Mã đơn dạng #001CD26101132865593 giống ảnh mẫu: tiền tố + ngày + số ngẫu nhiên */
function tgddNewOrderCode() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = pad(d.getDate()) + pad(d.getMonth() + 1) + String(d.getFullYear()).slice(2) +
    pad(d.getHours()) + pad(d.getMinutes());
  return '001CD' + stamp + Math.floor(10000 + Math.random() * 89999);
}

/* Tạo đơn từ giỏ hàng; trả về mã đơn hoặc null nếu lỗi */
function tgddCreateOrder(order) {
  const user = tgddCurrentUser();
  if (!user) return null;
  const code = tgddNewOrderCode();
  const record = Object.assign({
    id: code,
    date: new Date().toISOString(),
    status: 'Chờ thanh toán',
    qty: 1
  }, order, { id: code });
  const ok = tgddUserUpdate((u) => {
    u.orders = u.orders || [];
    u.orders.unshift(record);
  });
  return ok ? code : null;
}

function tgddGetOrder(code) {
  const user = tgddCurrentUser();
  if (!user) return null;
  return (user.orders || []).find((o) => o.id === code) || null;
}

function tgddUpdateOrder(code, patch) {
  tgddUserUpdate((u) => {
    const o = (u.orders || []).find((x) => x.id === code);
    if (o) Object.assign(o, patch);
  });
}

/* Tiện ích dùng chung */
function tgddMoney(n) {
  return Number(n || 0).toLocaleString('vi-VN') + '₫';
}
function tgddEsc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* Tự đồng bộ đơn khách sang trang quản trị, bất kể trang nào có nạp admin-data.js.
   Lỗi đồng bộ không bao giờ được làm hỏng trải nghiệm khách hàng. */
function tgddAutoSyncAdmin() {
  if (typeof adSyncCustomerOrders !== 'function') return 0;
  try {
    if (typeof adSeed === 'function') adSeed();
    return adSyncCustomerOrders();
  } catch (e) { return 0; }
}
document.addEventListener('DOMContentLoaded', tgddAutoSyncAdmin);
