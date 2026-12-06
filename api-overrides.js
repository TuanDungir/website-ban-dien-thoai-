/* =====================================================================
   Ghi đè lớp lưu trữ demo bằng REST API thật.
   Nạp SAU auth.js và shop.js, TRƯỚC các script nghiệp vụ của từng trang.

   Cùng tên hàm với bản localStorage cũ nên toàn bộ giao diện hiện có
   (checkout.js, account.js, order.js, pay.js…) không phải sửa.
   Nếu backend không chạy -> rơi về hành vi demo cũ.
   ===================================================================== */
(function () {
  'use strict';

  /* Giữ tham chiếu hàm cũ để dự phòng khi offline */
  const fallback = {
    login: window.tgddLoginSubmit,
    register: window.tgddRegister,
    currentUser: window.tgddCurrentUser,
    logout: window.tgddLogout,
    createOrder: window.tgddCreateOrder,
    getOrder: window.tgddGetOrder,
    userUpdate: window.tgddUserUpdate,
    addressSave: window.tgddAddressSave
  };

  const ready = () => window.TG && TG.online;

  /* ------------------------------ Đăng ký ------------------------------ */
  window.tgddRegister = async function () {
    const n = document.getElementById('regName').value.trim();
    const ph = document.getElementById('regPhone').value.trim().replace(/\s/g, '');
    const em = document.getElementById('regEmail').value.trim();
    const pw = document.getElementById('regPw').value;
    const pw2 = document.getElementById('regPw2').value;
    const ok = document.getElementById('regTerms').checked;

    if (!n || !ph || !em || !pw) return showToast('Vui lòng nhập đầy đủ thông tin đăng ký.');
    if (!/^0\d{9}$/.test(ph)) return showToast('Số điện thoại phải gồm 10 số và bắt đầu bằng 0.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return showToast('Email không hợp lệ.');
    if (pw.length < 6) return showToast('Mật khẩu phải có ít nhất 6 ký tự.');
    if (pw !== pw2) return showToast('Mật khẩu nhập lại không khớp.');
    if (!ok) return showToast('Vui lòng đồng ý với điều khoản sử dụng.');

    if (!ready()) {
      return fallback.register ? fallback.register() : showToast('Máy chủ chưa sẵn sàng.');
    }

    try {
      const user = await TG.register({ fullName: n, email: em, phone: ph, password: pw });
      closeModal('authModal');
      showToast('Tạo tài khoản thành công. Vui lòng đăng nhập để tiếp tục.');
      /* Chuyển sang tab đăng nhập trong modal để khách đăng nhập ngay */
      if (typeof switchAuth === 'function') switchAuth('login');
      openModal('authModal');
      return user;
    } catch (e) {
      showToast(e.message);
    }
  };

  /* ------------------------------ Đăng nhập ------------------------------ */
  window.tgddLoginSubmit = async function () {
    const id = document.getElementById('loginId').value.trim();
    const pw = document.getElementById('loginPw').value;
    if (!id || !pw) return showToast('Vui lòng nhập đầy đủ email/số điện thoại và mật khẩu.');

    if (!ready()) {
      return fallback.login ? fallback.login() : showToast('Máy chủ chưa sẵn sàng.');
    }

    try {
      await TG.login(id, pw);
      closeModal('authModal');
      showToast('Đăng nhập thành công.');
      /* Vào trang chủ và hiển thị thông tin tài khoản */
      location.href = 'index.html';
    } catch (e) {
      showToast(e.message);
    }
  };

  /* ------------------------------ Phiên đăng nhập ------------------------------ */
  window.tgddCurrentUser = function () {
    if (window.TG && TG.user) return TG.user;
    return fallback.currentUser ? fallback.currentUser() : null;
  };

  window.tgddLogout = function () {
    const online = ready();
    if (window.TG) TG.logout();
    if (!online && fallback.logout) return fallback.logout();
    tgddRenderHeader();
  };

  /* ------------------------------ Đặt hàng ------------------------------ */
  /* checkout.js gọi tgddCreateOrder(...) với object cũ; ta chuyển sang API
     và trả về mã đơn để trang điều hướng như trước. */
  window.tgddCreateOrder = async function (legacyOrder) {
    if (!ready()) {
      return fallback.createOrder ? fallback.createOrder(legacyOrder) : null;
    }
    if (!TG.user) return null;

    /* Mỗi dòng giỏ hàng ứng với một biến thể (dung lượng + màu) cụ thể.
       Ưu tiên variantId đã lưu; nếu chưa có thì tra theo tên máy + dung lượng. */
    const lines = legacyOrder.itemLines || [];
    const items = [];
    for (const l of lines) {
      const qty = Number(l.qty) || 1;
      let variantId = Number(l.variantId) || 0;

      if (!variantId && window.TG && TG.findVariant) {
        /* line.name có dạng "iPhone 17 Pro Max", l.mem là dung lượng */
        const list = TG.productList ? TG.productList() : [];
        const p = list.find((x) => x.name === l.name || x.id === Number(l.productId));
        if (p) {
          const v = TG.findVariant(p.id, l.memory || l.mem, l.color);
          if (v) variantId = v.id;
        }
      }
      if (variantId) items.push({ variantId, quantity: qty });
    }

    if (!items.length) {
      showToast('Giỏ hàng không hợp lệ.');
      return null;
    }

    /* Thông tin giao hàng chốt lúc đặt: hiển thị lại được trên trang đơn và
       trong trang quản lý đơn hàng của Admin. */
    const addr = legacyOrder.address || {};
    const addressText = addr.full
      || [addr.street, addr.ward, addr.district, addr.province].filter(Boolean).join(', ');

    try {
      const order = await TG.createOrder(items, {
        receiver: { name: addr.name || '', phone: addr.phone || '', address: addressText },
        shipping: legacyOrder.ship || 'standard',
        payment: legacyOrder.payMethod || 'cod',
        note: legacyOrder.note || ''
      });

      /* Cập nhật danh sách đơn hàng ở client để pay.html có thể tìm thấy đơn vừa tạo */
      const legacy = {
        id: order.code,
        code: order.code,
        apiId: order.id,
        date: order.createdAt,
        status: order.statusLabel || order.status,
        statusKey: order.status,
        total: order.totalAmount,
        subtotal: order.totalAmount,
        discount: 0,
        shippingFee: 0,
        qty: (order.items || []).reduce((s, i) => s + i.quantity, 0),
        items: (order.items || []).map((i) => i.productName + ' ×' + i.quantity).join('; '),
        itemLines: (order.items || []).map((i) => ({
          productId: i.productId,
          variantId: i.variantId,
          name: i.productName,
          mem: i.memory || '',
          color: i.color || '',
          price: i.unitPrice,
          qty: i.quantity
        })),
        payMethod: order.paymentMethod || 'cod',
        address: (order.shippingAddress || order.receiverName)
          ? {
              name: order.receiverName,
              phone: order.receiverPhone,
              full: order.shippingAddress,
              street: order.shippingAddress,
              province: ''
            }
          : null
      };

      TG.orders = TG.orders || [];
      TG.orders.unshift(legacy);

      /* Lưu đơn vào localStorage để pay.html (trang mới load lại) có thể tìm thấy */
      try {
        const users = JSON.parse(localStorage.getItem('tgdd_api_user') || 'null');
        if (users) {
          const u = users;
          u.orders = u.orders || [];
          u.orders.unshift(Object.assign({}, legacy, { adminOrderId: 'AO' + legacy.id }));
          localStorage.setItem('tgdd_api_user', JSON.stringify(u));
        }
      } catch (_) {}

      return order.code;
    } catch (e) {
      showToast(e.message);
      return null;
    }
  };

  /* ------------------------------ Sổ địa chỉ ------------------------------ */
  /* Khi đăng nhập qua API, danh sách user nằm trên máy chủ chứ không còn trong
     localStorage. Ghi đè lớp địa chỉ để lưu vào phiên hiện tại, đồng thời đẩy
     địa chỉ mặc định lên CSDL (Admin nhìn thấy trong trang Khách hàng). */
  window.tgddUserUpdate = function (fn) {
    if (!ready()) {
      return fallback.userUpdate ? fallback.userUpdate(fn) : false;
    }
    const user = window.tgddCurrentUser();
    if (!user) return false;
    fn(user);
    return true;
  };

  /* Sổ địa chỉ: khi có backend, địa chỉ nằm trong CSDL (bảng user_addresses).
     TG.addresses là bản đệm trong bộ nhớ của phiên hiện tại, được nạp từ
     server mỗi lần đăng nhập / tải trang và cập nhật lại sau mỗi thao tác.
     Nếu backend không chạy, rơi về lưu localStorage như bản demo cũ. */
  window.tgddAddresses = function () {
    if (ready() && TG.user) return TG.addresses || [];
    if (window.TG && TG.user) return TG.addresses && TG.addresses.length
      ? TG.addresses : (TG.user.addresses || []);
    const user = fallback.currentUser ? fallback.currentUser() : null;
    return (user && user.addresses) ? user.addresses : [];
  };

  /* Luôn có ít nhất một Promise để người gọi .then() không lỗi */
  window.tgddAddressesLastSaved = Promise.resolve(null);

  /* Nạp sổ địa chỉ từ server (gọi sau đăng nhập / khôi phục phiên) */
  window.tgddAddressesLoad = function () {
    if (!ready() || !TG.user) return Promise.resolve([]);
    return TG.api('/addresses')
      .then((list) => {
        TG.addresses = list || [];
        /* Trang đang hiển thị (tài khoản / thanh toán) vẽ lại sau khi có dữ liệu.
           Sự kiện tách riêng để không phụ thuộc thứ tự nạp script. */
        try {
          window.dispatchEvent(new CustomEvent('tgdd:addresses-loaded', { detail: TG.addresses }));
        } catch (_) { /* trình duyệt cũ: bỏ qua */ }
        return TG.addresses;
      })
      .catch(() => TG.addresses || []);
  };

  /* Lưu địa chỉ: có id -> sửa, không có -> thêm mới.
     Trả về id sau khi server xác nhận (đồng bộ, để address.js dùng ngay). */
  window.tgddAddressSave = function (addr) {
    if (!ready() || !TG.user) {
      return fallback.addressSave ? fallback.addressSave(addr) : null;
    }

    /* Ghi lạc quan vào bộ đệm để giao diện cập nhật ngay, rồi đồng bộ server */
    /* addr.id do giao diện truyền có thể là chuỗi -> giữ nguyên id gốc khi so khớp */
    const addrId = addr.id;
    const payload = {
      name: addr.name, phone: addr.phone,
      province: addr.province, ward: addr.ward, street: addr.street,
      note: addr.note || '', lat: addr.lat, lon: addr.lon,
      default: !!addr.default
    };
    const editing = !!addrId;
    const tempId = addrId || ('tmp' + Date.now());

    if (editing) {
      const i = (TG.addresses || []).findIndex((a) => String(a.id) === String(addrId));
      if (i >= 0) TG.addresses[i] = Object.assign({}, TG.addresses[i], payload, { default: !!(addr.default || TG.addresses[i].default) });
    } else {
      TG.addresses.unshift(Object.assign({ id: tempId, default: TG.addresses.length === 0 }, payload));
    }
    if (payload.default && editing) {
      TG.addresses.forEach((a) => { a.default = String(a.id) === String(addrId); });
    }

    /* tgddAddressesLastSaved: Promise<record> — cho người gọi biết id THẬT
       do server cấp (id tạm 'tmp…' chỉ để giao diện hiện ngay). */
    window.tgddAddressesLastSaved = (editing
      ? TG.api('/addresses/' + encodeURIComponent(addrId), { method: 'PUT', body: payload })
      : TG.api('/addresses', { method: 'POST', body: payload })
    ).then(() => tgddAddressesLoad())
      .then((list) => {
        if (editing) return (list || []).find((a) => String(a.id) === String(addrId)) || null;
        /* Vừa thêm: tìm bản ghi khớp nội dung để lấy id thật */
        return (list || []).find((a) =>
          a.street === payload.street && a.ward === payload.ward && a.province === payload.province
        ) || null;
      })
      .catch((e) => {
        showToast(e.message || 'Không lưu được địa chỉ.');
        return tgddAddressesLoad().then(() => null);
      });

    return tempId;
  };

  window.tgddAddressDelete = function (id) {
    if (!ready() || !TG.user) {
      const user = window.tgddCurrentUser();
      if (!user) return;
      const wasDefault = (user.addresses || []).some((a) => a.id === id && a.default);
      user.addresses = (user.addresses || []).filter((a) => a.id !== id);
      if (wasDefault && user.addresses.length) user.addresses[0].default = true;
      window.tgddAddressesLastSaved = Promise.resolve(null);
      return;
    }
    TG.addresses = (TG.addresses || []).filter((a) => String(a.id) !== String(id));
    window.tgddAddressesLastSaved = TG.api('/addresses/' + id, { method: 'DELETE' })
      .then(() => tgddAddressesLoad())
      .catch((e) => {
        showToast(e.message || 'Không xoá được địa chỉ.');
        return tgddAddressesLoad().then(() => null);
      });
  };

  /* Đặt làm mặc định */
  window.tgddAddressSetDefault = function (id) {
    if (!ready() || !TG.user) return Promise.resolve(tgddAddresses());
    return TG.api('/addresses/' + id + '/default', { method: 'PUT' })
      .then((list) => { TG.addresses = list || []; return TG.addresses; })
      .catch((e) => { showToast(e.message || 'Không đổi được địa chỉ mặc định.'); return TG.addresses || []; });
  };

  /* ------------------------------ Lịch sử đơn ------------------------------ */
  /* Trang order.html?code=... đọc một đơn cụ thể */
  window.tgddGetOrder = function (code) {
    if (!code) return null;
    if (!ready() && fallback.getOrder) return fallback.getOrder(code);
    const list = (window.TG && TG.orders) || [];
    const hit = list.find((o) => o.code === code || o.id === code);
    if (hit) return hit;
    /* Đọc từ localStorage (trang pay.html load lại mất biến TG.orders) */
    try {
      const users = JSON.parse(localStorage.getItem('tgdd_api_user') || 'null');
      if (users && Array.isArray(users.orders)) {
        const h = users.orders.find((o) => o.code === code || o.id === code);
        if (h) return h;
      }
    } catch (_) {}
    return null;
  };

  window.tgddUpdateOrder = function (code, patch) {
    const list = (window.TG && TG.orders) || [];
    const o = list.find((x) => x.code === code);
    if (o) Object.assign(o, patch);
    /* Cập nhật trong localStorage để pay.html / order.html đọc được */
    try {
      const users = JSON.parse(localStorage.getItem('tgdd_api_user') || 'null');
      if (users && Array.isArray(users.orders)) {
        const ho = users.orders.find((x) => x.code === code);
        if (ho) Object.assign(ho, patch);
        localStorage.setItem('tgdd_api_user', JSON.stringify(users));
      }
    } catch (_) {}
  };

  /* Khách hàng hủy đơn của mình (chỉ đơn đang chờ duyệt) */
  window.tgddCancelOrder = async function (code, reason) {
    if (!ready() || !TG.user) return false;
    try {
      const updated = await TG.api('/orders/' + encodeURIComponent(code) + '/cancel', { method: 'PUT', body: { reason: reason || '' } });
      /* Cập nhật trạng thái trong TG.orders và localStorage */
      const list = TG.orders || [];
      const o = list.find((x) => x.code === code);
      if (o) Object.assign(o, updated, { status: 'Đã huỷ', statusKey: 'rejected' });
      try {
        const users = JSON.parse(localStorage.getItem('tgdd_api_user') || 'null');
        if (users && Array.isArray(users.orders)) {
          const ho = users.orders.find((x) => x.code === code);
          if (ho) Object.assign(ho, updated, { status: 'Đã huỷ', statusKey: 'rejected' });
          localStorage.setItem('tgdd_api_user', JSON.stringify(users));
        }
      } catch (_) {}
      return true;
    } catch (e) {
      showToast(e.message || 'Không thể hủy đơn hàng.');
      return false;
    }
  };
  window.tgddOrders = function () {
    return (window.TG && TG.orders) ? TG.orders : [];
  };

  /* Trang tài khoản / chi tiết đơn dùng danh sách này */
  if (window.TG) {
    TG.onOrders((payload) => {
      if (Array.isArray(payload)) {
        TG.orders = payload;
      } else if (payload && payload.code) {
        TG.orders = TG.orders || [];
        const i = TG.orders.findIndex((o) => o.code === payload.code);
        if (i >= 0) TG.orders[i] = payload; else TG.orders.unshift(payload);
      }
      /* Vẽ lại danh sách đơn của khách, giữ nguyên tab đang mở */
      const box = document.getElementById('acctMain');
      if (box && typeof window.renderOrders === 'function' && typeof window.activeUser === 'function') {
        const user = window.activeUser();
        if (user) {
          try {
            user.orders = TG.orders;
            box.innerHTML = window.renderOrders(user);
          } catch (_) { /* trang khác không có renderOrders */ }
        }
      }
    });
  }
})();
