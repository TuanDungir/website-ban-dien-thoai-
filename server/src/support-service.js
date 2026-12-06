/* Nghiệp vụ HỖ TRỢ TRỰC TUYẾN (chat khách <-> admin).
   Tách riêng khỏi services.js để không đụng vào các luồng sản phẩm / đơn hàng
   đang chạy ổn định. Chỉ dùng các helper của db.js và bus sự kiện của events.js.

   Mô hình:
     support_conversations : mỗi khách có một hội thoại đang mở (status='open')
     support_messages      : từng tin nhắn, gửi xen kẽ hai chiều
   Đếm tin chưa đọc lưu sẵn trên hội thoại để badge hiển thị nhanh,
   không phải COUNT mỗi lần render. */

const { all, get, run, nowIso } = require('./db');
const { ApiError } = require('./middleware');
const bus = require('./events');

const MAX_BODY = 2000;

/* ------------------------------ Chuyển đổi ------------------------------ */

function toMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderKind: row.sender_kind,          // 'user' | 'admin'
    senderId: row.sender_id,
    senderName: row.sender_name,
    body: row.body,
    createdAt: row.created_at
  };
}

function toConversation(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    status: row.status,
    lastMessage: row.last_message,
    lastSender: row.last_sender,
    lastMessageAt: row.last_message_at,
    unreadForAdmin: row.unread_for_admin,
    unreadForUser: row.unread_for_user,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    /* Thông tin khách (chỉ có ở truy vấn của admin) */
    customerName: row.customer_name || null,
    customerEmail: row.customer_email || null,
    customerPhone: row.customer_phone || null,
    customerStatus: row.customer_status || null
  };
}

/* ------------------------------ Tiện ích ------------------------------ */

function cleanBody(value) {
  const body = value == null ? '' : String(value).replace(/\r\n/g, '\n').trim();
  if (!body) throw new ApiError(400, 'Nội dung tin nhắn không được để trống.', 'validation');
  if (body.length > MAX_BODY) {
    throw new ApiError(400, 'Tin nhắn quá dài (tối đa ' + MAX_BODY + ' ký tự).', 'validation');
  }
  return body;
}

/* Lấy hội thoại đang mở của khách, tạo mới nếu chưa có. */
function ensureOpenConversation(userId) {
  const found = get(
    "SELECT * FROM support_conversations WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1",
    userId
  );
  if (found) return found;

  const now = nowIso();
  const res = run(
    `INSERT INTO support_conversations (user_id, status, last_message, last_sender, last_message_at, created_at, updated_at)
     VALUES (?, 'open', '', '', ?, ?, ?)`,
    userId, now, now, now
  );
  return get('SELECT * FROM support_conversations WHERE id = ?', Number(res.lastInsertRowid));
}

function listMessages(conversationId) {
  return all(
    'SELECT * FROM support_messages WHERE conversation_id = ? ORDER BY id ASC',
    conversationId
  ).map(toMessage);
}

/* Gắn thông tin khách vào một dòng hội thoại (dùng cho admin). */
const CONV_WITH_USER = `
  SELECT c.*, u.full_name AS customer_name, u.email AS customer_email,
         u.phone AS customer_phone, u.status AS customer_status
    FROM support_conversations c
    JOIN users u ON u.id = c.user_id`;

function getConversationForAdmin(id) {
  const row = get(CONV_WITH_USER + ' WHERE c.id = ?', id);
  if (!row) throw new ApiError(404, 'Không tìm thấy hội thoại hỗ trợ.', 'not_found');
  const conv = toConversation(row);
  conv.messages = listMessages(conv.id);
  return conv;
}

/* ------------------------------ Phía KHÁCH ------------------------------ */

/** Khách mở khung chat: trả hội thoại + toàn bộ tin nhắn. */
function getMyConversation(userId) {
  const row = ensureOpenConversation(userId);
  const conv = toConversation(row);
  conv.messages = listMessages(conv.id);
  return conv;
}

/** Chỉ ĐỌC số tin chưa đọc — không tạo hội thoại mới.
    Dùng khi trang khách vừa tải xong: hiện badge mà không làm rác danh sách admin. */
function getMyUnread(userId) {
  const row = get(
    "SELECT COALESCE(unread_for_user, 0) AS unread FROM support_conversations WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1",
    userId
  );
  return { unread: (row && row.unread) || 0 };
}

function sendUserMessage(userId, body) {
  const text = cleanBody(body);
  const conv = ensureOpenConversation(userId);
  const user = get('SELECT full_name FROM users WHERE id = ?', userId);
  if (!user) throw new ApiError(404, 'Không tìm thấy khách hàng.', 'not_found');

  const now = nowIso();
  const res = run(
    `INSERT INTO support_messages (conversation_id, sender_kind, sender_id, sender_name, body, created_at)
     VALUES (?, 'user', ?, ?, ?, ?)`,
    conv.id, userId, user.full_name, text, now
  );
  run(
    `UPDATE support_conversations
        SET last_message = ?, last_sender = 'user', last_message_at = ?,
            unread_for_admin = unread_for_admin + 1, updated_at = ?
      WHERE id = ?`,
    text, now, now, conv.id
  );

  const message = toMessage(get('SELECT * FROM support_messages WHERE id = ?', Number(res.lastInsertRowid)));
  const fresh = toConversation(get(CONV_WITH_USER + ' WHERE c.id = ?', conv.id));
  const mine = toConversation(get('SELECT * FROM support_conversations WHERE id = ?', conv.id));

  /* Admin đang mở trang hỗ trợ sẽ thấy tin mới ngay */
  bus.emitToRole('support', 'support:message', { conversation: fresh, message });
  bus.emitToRole('support', 'support:unread', supportUnreadSummary());
  /* Khách mở nhiều tab cũng đồng bộ */
  bus.emitToRoom(bus.userRoom(userId), 'support:message', { conversation: mine, message, echo: true });
  return message;
}

/** Khách đọc tin -> xoá badge chưa đọc phía khách. */
function markReadByUser(userId) {
  const conv = ensureOpenConversation(userId);
  run('UPDATE support_conversations SET unread_for_user = 0 WHERE id = ?', conv.id);
  bus.emitToRole('support', 'support:read', { conversationId: conv.id, by: 'user' });
  return toConversation(get('SELECT * FROM support_conversations WHERE id = ?', conv.id));
}

/* ------------------------------ Phía ADMIN ------------------------------ */

/** Danh sách hội thoại cho Admin, kèm số tin chưa đọc và thông tin khách. */
function listConversationsForAdmin({ status = '', q = '' } = {}) {
  const params = [];
  let where = '1=1';
  if (status) { where += ' AND c.status = ?'; params.push(status); }
  if (q) {
    where += ' AND (u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)';
    const like = '%' + q + '%';
    params.push(like, like, like);
  }
  return all(
    CONV_WITH_USER + ' WHERE ' + where +
    ` ORDER BY (c.unread_for_admin > 0) DESC, COALESCE(c.last_message_at, c.created_at) DESC LIMIT 300`,
    ...params
  ).map(toConversation);
}

/** Badge tổng số tin khách chưa được admin đọc. */
function supportUnreadSummary() {
  const row = get(
    `SELECT COALESCE(SUM(unread_for_admin), 0) AS unread,
            COALESCE(SUM(CASE WHEN unread_for_admin > 0 THEN 1 ELSE 0 END), 0) AS conversations
       FROM support_conversations WHERE status = 'open'`
  );
  return { unread: row.unread || 0, conversations: row.conversations || 0 };
}

function sendAdminMessage(adminId, conversationId, body) {
  const text = cleanBody(body);
  const conv = get('SELECT * FROM support_conversations WHERE id = ?', conversationId);
  if (!conv) throw new ApiError(404, 'Không tìm thấy hội thoại hỗ trợ.', 'not_found');
  /* Admin trả lời một hội thoại đã đóng -> tự mở lại để khách nhắn tiếp */
  if (conv.status === 'closed') {
    run("UPDATE support_conversations SET status = 'open', updated_at = ? WHERE id = ?", nowIso(), conv.id);
  }

  const admin = get('SELECT full_name, staff_id FROM admins WHERE id = ?', adminId);
  if (!admin) throw new ApiError(404, 'Không tìm thấy tài khoản quản trị.', 'not_found');

  const now = nowIso();
  const res = run(
    `INSERT INTO support_messages (conversation_id, sender_kind, sender_id, sender_name, body, created_at)
     VALUES (?, 'admin', ?, ?, ?, ?)`,
    conv.id, adminId, admin.full_name, text, now
  );
  run(
    `UPDATE support_conversations
        SET last_message = ?, last_sender = 'admin', last_message_at = ?,
            unread_for_user = unread_for_user + 1, unread_for_admin = 0, updated_at = ?
      WHERE id = ?`,
    text, now, now, conv.id
  );

  const message = toMessage(get('SELECT * FROM support_messages WHERE id = ?', Number(res.lastInsertRowid)));
  const fresh = toConversation(get(CONV_WITH_USER + ' WHERE c.id = ?', conv.id));
  const mine = toConversation(get('SELECT * FROM support_conversations WHERE id = ?', conv.id));

  /* Gửi cho khách (mọi tab) và cho các admin khác đang mở trang hỗ trợ */
  bus.emitToRoom(bus.userRoom(conv.user_id), 'support:message', { conversation: mine, message });
  bus.emitToRole('support', 'support:message', { conversation: fresh, message, echo: true });
  bus.emitToRole('support', 'support:unread', supportUnreadSummary());
  return message;
}

/** Admin mở hội thoại -> xoá badge chưa đọc phía admin. */
function markReadByAdmin(conversationId) {
  const conv = get('SELECT * FROM support_conversations WHERE id = ?', conversationId);
  if (!conv) throw new ApiError(404, 'Không tìm thấy hội thoại hỗ trợ.', 'not_found');
  run('UPDATE support_conversations SET unread_for_admin = 0 WHERE id = ?', conv.id);
  bus.emitToRole('support', 'support:read', { conversationId: conv.id, by: 'admin' });
  bus.emitToRole('support', 'support:unread', supportUnreadSummary());
  return toConversation(get(CONV_WITH_USER + ' WHERE c.id = ?', conv.id));
}

function setConversationStatus(conversationId, status) {
  if (['open', 'closed'].indexOf(status) < 0) {
    throw new ApiError(400, "Trạng thái phải là 'open' hoặc 'closed'.", 'validation');
  }
  const conv = get('SELECT * FROM support_conversations WHERE id = ?', conversationId);
  if (!conv) throw new ApiError(404, 'Không tìm thấy hội thoại hỗ trợ.', 'not_found');
  try {
    run('UPDATE support_conversations SET status = ?, updated_at = ? WHERE id = ?', status, nowIso(), conversationId);
  } catch (err) {
    /* Mỗi khách chỉ có 1 hội thoại open -> chặn unique ở tầng CSDL. */
    if (String(err.message || '').indexOf('UNIQUE') >= 0) {
      throw new ApiError(409, 'Khách đang có hội thoại khác đang mở.', 'conflict');
    }
    throw err;
  }
  const updated = toConversation(get(CONV_WITH_USER + ' WHERE c.id = ?', conversationId));
  bus.emitToRole('support', 'support:conversation', updated);
  bus.emitToRole('support', 'support:unread', supportUnreadSummary());
  return updated;
}

module.exports = {
  MAX_BODY,
  getMyConversation,
  getMyUnread,
  sendUserMessage,
  markReadByUser,
  listConversationsForAdmin,
  getConversationForAdmin,
  sendAdminMessage,
  markReadByAdmin,
  setConversationStatus,
  supportUnreadSummary
};
