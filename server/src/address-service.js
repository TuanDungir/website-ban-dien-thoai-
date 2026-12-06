/* SỔ ĐỊA CHỈ NHẬN HÀNG — lưu hẳn vào CSDL theo từng tài khoản.
   Tách khỏi services.js để không đụng vào luồng sản phẩm / đơn hàng.

   Quy tắc:
   - Mỗi khách lưu được nhiều địa chỉ.
   - Đúng MỘT địa chỉ mặc định (is_default = 1); index UNIQUE một phần ở
     schema.sql bảo đảm điều này ngay ở tầng CSDL.
   - Khi xoá địa chỉ mặc định, địa chỉ còn lại đầu tiên tự thành mặc định.
   - Cột users.address giữ bản text của địa chỉ mặc định để trang Quản lý
     khách hàng của Admin hiển thị nhanh (đồng bộ mỗi lần ghi). */

const { all, get, run, nowIso } = require('./db');
const { ApiError } = require('./middleware');
const bus = require('./events');

const MAX_ADDRESSES = 20;

/* ------------------------------ Chuyển đổi ------------------------------ */

function toAddress(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    province: row.province,
    ward: row.ward,
    street: row.street,
    note: row.note,
    lat: row.lat,
    lon: row.lon,
    default: !!row.is_default,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/* ------------------------------ Tiện ích ------------------------------ */

function str(value, field, { max = 200, required = false } = {}) {
  const v = value == null ? '' : String(value).trim();
  if (required && !v) throw new ApiError(400, 'Thiếu thông tin: ' + field + '.', 'validation');
  if (v.length > max) throw new ApiError(400, field + ' quá dài (tối đa ' + max + ' ký tự).', 'validation');
  return v;
}

/* Địa chỉ text đầy đủ: "số nhà, phường, tỉnh" */
function fullText(a) {
  return [a.street, a.ward, a.province].filter(Boolean).join(', ');
}

function listAddresses(userId) {
  return all(
    'SELECT * FROM user_addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC',
    userId
  ).map(toAddress);
}

function getAddress(userId, id) {
  const row = get('SELECT * FROM user_addresses WHERE id = ? AND user_id = ?', id, userId);
  if (!row) throw new ApiError(404, 'Không tìm thấy địa chỉ này trong sổ địa chỉ của bạn.', 'not_found');
  return row;
}

/* Đồng bộ cột users.address = địa chỉ mặc định (Admin đọc cột này) */
function syncDefaultToUser(userId) {
  const def = get('SELECT * FROM user_addresses WHERE user_id = ? AND is_default = 1', userId);
  const text = def ? fullText(def) : '';
  run('UPDATE users SET address = ?, updated_at = ? WHERE id = ?', text, nowIso(), userId);
  return text;
}

/* Bỏ cờ mặc định của các địa chỉ khác TRƯỚC khi ghi, để không vướng
   unique index uq_user_addresses_default. */
function clearDefault(userId, exceptId) {
  if (exceptId == null) run('UPDATE user_addresses SET is_default = 0 WHERE user_id = ?', userId);
  else run('UPDATE user_addresses SET is_default = 0 WHERE user_id = ? AND id <> ?', userId, exceptId);
}

function validate(body) {
  const name = str(body.name, 'Họ tên người nhận', { max: 120, required: true });
  const phone = str(body.phone, 'Số điện thoại', { max: 20, required: true }).replace(/\s/g, '');
  if (!/^0\d{9}$/.test(phone)) {
    throw new ApiError(400, 'Số điện thoại phải gồm 10 số và bắt đầu bằng 0.', 'validation');
  }
  const province = str(body.province, 'Tỉnh/Thành phố', { max: 120, required: true });
  const ward = str(body.ward, 'Phường/Xã', { max: 120, required: true });
  const street = str(body.street, 'Số nhà, tên đường', { max: 240, required: true });
  if (street.length < 3) {
    throw new ApiError(400, 'Vui lòng ghi rõ số nhà và tên đường.', 'validation');
  }
  const note = str(body.note, 'Ghi chú', { max: 240 });

  /* Toạ độ ghim bản đồ là tuỳ chọn; bỏ trống -> null */
  const num = (v, min, max) => {
    if (v == null || v === '') return null;
    const n = Number(v);
    return (Number.isFinite(n) && n >= min && n <= max) ? n : null;
  };
  return {
    name, phone, province, ward, street, note,
    lat: num(body.lat, -90, 90),
    lon: num(body.lon, -180, 180),
    isDefault: !!body.default
  };
}

/* ------------------------------ Ghi dữ liệu ------------------------------ */

function createAddress(userId, body) {
  const a = validate(body || {});

  const count = get('SELECT COUNT(*) AS c FROM user_addresses WHERE user_id = ?', userId).c;
  if (count >= MAX_ADDRESSES) {
    throw new ApiError(400, 'Sổ địa chỉ đã đủ ' + MAX_ADDRESSES + ' địa chỉ. Vui lòng xoá bớt.', 'limit');
  }

  /* Địa chỉ đầu tiên luôn là mặc định */
  const makeDefault = a.isDefault || count === 0;
  if (makeDefault) clearDefault(userId, null);

  const now = nowIso();
  const res = run(
    `INSERT INTO user_addresses
       (user_id, name, phone, province, ward, street, note, lat, lon, is_default, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId, a.name, a.phone, a.province, a.ward, a.street, a.note, a.lat, a.lon,
    makeDefault ? 1 : 0, now, now
  );
  const id = Number(res.lastInsertRowid);

  syncDefaultToUser(userId);
  bus.emitToRoom(bus.userRoom(userId), 'address:changed', { action: 'created', id });
  return toAddress(get('SELECT * FROM user_addresses WHERE id = ?', id));
}

function updateAddress(userId, id, body) {
  getAddress(userId, id); // 404 nếu không thuộc khách này
  const a = validate(body || {});

  const current = get('SELECT * FROM user_addresses WHERE id = ?', id);
  /* Không cho bỏ cờ mặc định của địa chỉ đang là mặc định duy nhất */
  const keepDefault = a.isDefault || !!current.is_default;

  if (a.isDefault) clearDefault(userId, id);

  run(
    `UPDATE user_addresses
        SET name = ?, phone = ?, province = ?, ward = ?, street = ?, note = ?,
            lat = ?, lon = ?, is_default = ?, updated_at = ?
      WHERE id = ? AND user_id = ?`,
    a.name, a.phone, a.province, a.ward, a.street, a.note, a.lat, a.lon,
    keepDefault ? 1 : 0, nowIso(), id, userId
  );

  syncDefaultToUser(userId);
  bus.emitToRoom(bus.userRoom(userId), 'address:changed', { action: 'updated', id });
  return toAddress(get('SELECT * FROM user_addresses WHERE id = ?', id));
}

function deleteAddress(userId, id) {
  const row = getAddress(userId, id);
  run('DELETE FROM user_addresses WHERE id = ? AND user_id = ?', id, userId);

  /* Vừa xoá địa chỉ mặc định -> đưa địa chỉ còn lại đầu tiên lên làm mặc định */
  if (row.is_default) {
    const next = get(
      'SELECT id FROM user_addresses WHERE user_id = ? ORDER BY id ASC LIMIT 1', userId
    );
    if (next) run('UPDATE user_addresses SET is_default = 1, updated_at = ? WHERE id = ?', nowIso(), next.id);
  }

  syncDefaultToUser(userId);
  bus.emitToRoom(bus.userRoom(userId), 'address:changed', { action: 'deleted', id });
  return { id, deleted: true };
}

function setDefaultAddress(userId, id) {
  getAddress(userId, id);
  clearDefault(userId, id);
  run('UPDATE user_addresses SET is_default = 1, updated_at = ? WHERE id = ? AND user_id = ?', nowIso(), id, userId);
  syncDefaultToUser(userId);
  bus.emitToRoom(bus.userRoom(userId), 'address:changed', { action: 'default', id });
  return listAddresses(userId);
}

module.exports = {
  MAX_ADDRESSES,
  fullText,
  listAddresses,
  createAddress,
  updateAddress,
  deleteAddress,
  setDefaultAddress,
  toAddress
};
