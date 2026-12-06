/* REST API dùng chung cho Client và Admin.
   Cùng một endpoint phục vụ cả hai — chỉ khác middleware phân quyền. */

const express = require('express');
const svc = require('./services');
const { ApiError, requireUser, requireAdmin } = require('./middleware');
const { verifyToken, signToken } = require('./auth-server');

const router = express.Router();

/* Mọi thao tác ghi đều bọc try/catch qua express 4 sync handler:
   lỗi ApiError sẽ được error middleware ở index.js xử lý. */

/* ------------------------------ Metadata ------------------------------ */
router.get('/meta/statuses', (_req, res) => {
  res.json({
    statuses: svc.ORDER_STATUSES.map((key) => ({ key, label: svc.STATUS_LABELS[key] })),
    transitions: svc.TRANSITIONS
  });
});

/* ------------------------------ Sản phẩm (public) ------------------------------ */
/* GET /api/products?q=&brand=  — website khách đọc danh sách đang bán */
router.get('/products', (req, res) => {
  res.json({
    data: svc.listProducts({
      q: req.query.q || '',
      brand: req.query.brand || ''
    })
  });
});

router.get('/products/:id', (req, res) => {
  res.json({ data: svc.getProduct(req.params.id) });
});

/* ------------------------------ Sổ địa chỉ nhận hàng ------------------------------ */
/* Lưu hẳn vào CSDL theo tài khoản. Nghiệp vụ ở address-service.js
   để không đụng vào services.js (sản phẩm / đơn hàng). */
const addrSvc = require('./address-service');

/* GET /api/addresses — sổ địa chỉ của khách đang đăng nhập */
router.get('/addresses', requireUser, (req, res) => {
  res.json({ data: addrSvc.listAddresses(req.user.id) });
});

/* POST /api/addresses — thêm địa chỉ mới (địa chỉ đầu tiên tự thành mặc định) */
router.post('/addresses', requireUser, (req, res) => {
  res.status(201).json({ data: addrSvc.createAddress(req.user.id, req.body || {}) });
});

/* PUT /api/addresses/:id — sửa địa chỉ có sẵn */
router.put('/addresses/:id', requireUser, (req, res) => {
  res.json({ data: addrSvc.updateAddress(req.user.id, req.params.id, req.body || {}) });
});

/* DELETE /api/addresses/:id — xoá địa chỉ khỏi sổ */
router.delete('/addresses/:id', requireUser, (req, res) => {
  res.json({ data: addrSvc.deleteAddress(req.user.id, req.params.id) });
});

/* PUT /api/addresses/:id/default — đặt làm địa chỉ mặc định */
router.put('/addresses/:id/default', requireUser, (req, res) => {
  res.json({ data: addrSvc.setDefaultAddress(req.user.id, req.params.id) });
});

/* ------------------------------ Tài khoản khách ------------------------------ */
router.post('/auth/register', (req, res) => {
  const user = svc.registerUser(req.body || {});
  const token = require('./auth-server').signToken({ sub: user.id, kind: 'user' });
  res.status(201).json({ data: { user, token } });
});

router.post('/auth/login', (req, res) => {
  const { user } = svc.loginUser(req.body || {});
  const token = require('./auth-server').signToken({ sub: user.id, kind: 'user' });
  res.json({ data: { user, token } });
});

/* GET /api/me — thông tin tài khoản đang đăng nhập (khôi phục phiên) */
router.get('/me', requireUser, (req, res) => {
  res.json({ data: svc.getUser(req.user.id) });
});

/* PUT /api/me — khách cập nhật họ tên / địa chỉ giao hàng mặc định.
   Địa chỉ này hiển thị trong trang Quản lý khách hàng của Admin. */
router.put('/me', requireUser, (req, res) => {
  res.json({ data: svc.updateProfile(req.user.id, req.body || {}) });
});

/* ------------------------------ Đăng nhập quản trị ------------------------------ */
router.post('/admin/login', (req, res) => {
  const { admin } = svc.loginAdmin(req.body || {});
  const token = require('./auth-server').signToken({ sub: admin.id, kind: 'admin', role: admin.role });
  res.json({ data: { admin, token } });
});

/* ------------------------------ Khách hàng (admin) ------------------------------ */
router.get('/admin/customers', requireAdmin(['superadmin', 'orders']), (req, res) => {
  res.json({
    data: svc.listUsers({ q: req.query.q || '', status: req.query.status || '' })
  });
});

router.get('/admin/customers/:id', requireAdmin(['superadmin', 'orders']), (req, res) => {
  res.json({ data: svc.getUser(req.params.id) });
});

/* PUT /api/admin/customers/:id/status  body: { status: 'active' | 'locked' } */
router.put('/admin/customers/:id/status', requireAdmin(['superadmin']), (req, res) => {
  res.json({ data: svc.setUserStatus(req.params.id, (req.body || {}).status) });
});

/* ------------------------------ Sản phẩm (admin CRUD) ------------------------------ */
router.get('/admin/products', requireAdmin(['superadmin', 'catalog']), (req, res) => {
  res.json({
    data: svc.listProducts({
      q: req.query.q || '',
      brand: req.query.brand || '',
      status: req.query.status || '',
      includeHidden: true
    })
  });
});

router.post('/admin/products', requireAdmin(['superadmin', 'catalog']), (req, res) => {
  res.status(201).json({ data: svc.createProduct(req.body || {}) });
});

router.put('/admin/products/:id', requireAdmin(['superadmin', 'catalog']), (req, res) => {
  res.json({ data: svc.updateProduct(req.params.id, req.body || {}) });
});

/* Sửa nhanh giá / tồn kho của MỘT biến thể (dung lượng + màu) */
router.put('/admin/variants/:id', requireAdmin(['superadmin', 'catalog']), (req, res) => {
  res.json({ data: svc.updateVariant(req.params.id, req.body || {}) });
});

router.delete('/admin/products/:id', requireAdmin(['superadmin', 'catalog']), (req, res) => {
  res.json({ data: svc.deleteProduct(req.params.id) });
});

/* ------------------------------ Danh mục ------------------------------ */
router.get('/categories', (_req, res) => {
  res.json({ data: require('./db').all('SELECT id, name, slug FROM categories ORDER BY name') });
});

/* ------------------------------ Đơn hàng ------------------------------ */
/* POST /api/orders — khách đặt hàng; trừ kho + tạo đơn trong 1 transaction */
router.post('/orders', requireUser, (req, res) => {
  const body = req.body || {};
  const order = svc.createOrder(req.user.id, {
    items: body.items,
    note: body.note,
    /* Thông tin giao hàng do khách chọn ở bước thanh toán */
    receiver: body.receiver,
    shipping: body.shipping,
    payment: body.payment
  });
  res.status(201).json({ data: order });
});

/* GET /api/orders — lịch sử đơn của chính khách đang đăng nhập */
router.get('/orders', requireUser, (req, res) => {
  res.json({ data: svc.listOrders({ userId: req.user.id }) });
});

router.get('/orders/:id', requireUser, (req, res) => {
  const order = svc.getOrder(req.params.id);
  if (order.userId !== req.user.id) throw new ApiError(403, 'Bạn không có quyền xem đơn này.', 'forbidden');
  res.json({ data: order });
});

/* PUT /api/orders/:code/cancel  body: { reason }
   Khách tự huỷ đơn của mình khi đơn còn "Chờ duyệt".
   Nhận MÃ đơn (khách chỉ thấy mã) chứ không phải id số; backend tự kiểm tra
   đơn có thuộc khách này không và hoàn kho đúng một lần. */
router.put('/orders/:code/cancel', requireUser, (req, res) => {
  const body = req.body || {};
  res.json({ data: svc.cancelOrderByUser(req.user.id, req.params.code, body.reason) });
});

/* GET /api/orders/code/:code — tra đơn theo mã (dùng cho trang chi tiết) */
router.get('/orders/code/:code', requireUser, (req, res) => {
  res.json({ data: svc.getOrderByCode(req.params.code, req.user.id) });
});

/* GET /api/admin/orders?status=pending — hàng đợi của Admin */
router.get('/admin/orders', requireAdmin(['superadmin', 'orders']), (req, res) => {
  res.json({
    data: svc.listOrders({
      status: req.query.status || '',
      q: req.query.q || '',
      limit: Math.min(Number(req.query.limit) || 200, 500)
    })
  });
});

router.get('/admin/orders/:id', requireAdmin(['superadmin', 'orders']), (req, res) => {
  res.json({ data: svc.getOrder(req.params.id) });
});

/* PUT /api/admin/orders/:id/status  body: { status, note }
   Duyệt: approved | Từ chối: rejected (tự hoàn kho) */
router.put('/admin/orders/:id/status', requireAdmin(['superadmin', 'orders']), (req, res) => {
  const body = req.body || {};
  const order = svc.updateOrderStatus(req.params.id, body.status, {
    changedBy: `admin:${req.admin.id}`,
    note: body.note
  });
  res.json({ data: order });
});

/* ------------------------------ Hỗ trợ trực tuyến ------------------------------ */
/* Chat khách <-> admin. Nghiệp vụ nằm ở support-service.js để không đụng
   vào services.js (sản phẩm / đơn hàng) đang chạy ổn định. */
const support = require('./support-service');

/* --- Phía khách (cần đăng nhập) --- */
router.get('/support/me', requireUser, (req, res) => {
  res.json({ data: support.getMyConversation(req.user.id) });
});

/* Chỉ đọc badge — KHÔNG tạo hội thoại (xem support-widget.js) */
router.get('/support/me/unread', requireUser, (req, res) => {
  res.json({ data: support.getMyUnread(req.user.id) });
});

router.post('/support/me/messages', requireUser, (req, res) => {
  res.status(201).json({ data: support.sendUserMessage(req.user.id, (req.body || {}).body) });
});

router.post('/support/me/read', requireUser, (req, res) => {
  res.json({ data: support.markReadByUser(req.user.id) });
});

/* --- Phía admin --- */
router.get('/admin/support/conversations', requireAdmin(['superadmin', 'orders', 'catalog']), (req, res) => {
  res.json({
    data: support.listConversationsForAdmin({
      status: req.query.status || '',
      q: req.query.q || ''
    }),
    summary: support.supportUnreadSummary()
  });
});

router.get('/admin/support/unread', requireAdmin(['superadmin', 'orders', 'catalog']), (_req, res) => {
  res.json({ data: support.supportUnreadSummary() });
});

router.get('/admin/support/conversations/:id', requireAdmin(['superadmin', 'orders', 'catalog']), (req, res) => {
  res.json({ data: support.getConversationForAdmin(req.params.id) });
});

router.post('/admin/support/conversations/:id/messages', requireAdmin(['superadmin', 'orders', 'catalog']), (req, res) => {
  res.status(201).json({
    data: support.sendAdminMessage(req.admin.id, req.params.id, (req.body || {}).body)
  });
});

router.post('/admin/support/conversations/:id/read', requireAdmin(['superadmin', 'orders', 'catalog']), (req, res) => {
  res.json({ data: support.markReadByAdmin(req.params.id) });
});

router.put('/admin/support/conversations/:id/status', requireAdmin(['superadmin', 'orders', 'catalog']), (req, res) => {
  res.json({ data: support.setConversationStatus(req.params.id, (req.body || {}).status) });
});

module.exports = router;
